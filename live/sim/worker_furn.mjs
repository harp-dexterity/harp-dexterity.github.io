// Four-leg furniture live demo: MuJoCo WASM physics + the HARP four-leg furniture teacher (furn4 antistall u2000).
// The closed loop (observation, task logic, control) is js/furn_sim.mjs; this worker paces it in real time and
// adds visitor pushes.
//
// Messages in:  {type: "reset", start, seed}, {type: "speed", value}, {type: "activity", active},
//               {type: "drag", body, local, target} | {type: "drag", target} | {type: "drag", stop: true}
// Messages out: {type: "ready"}, {type: "frame", ...}, {type: "episode", ...summary}, {type: "error", message}
import loadMujoco from "./vendor/mujoco/mujoco.js";
import { createSim } from "./js/furn_sim.mjs";
import { loadScenePack } from "./js/pack.js";
import { RizonSharpaFabric } from "./js/fabric.js";

const CONTROL_DT = 1 / 60, MAX_STEPS = 6000, DRAG_MAX_N = 150;
let mj, sim = null, speed = 1, started = false, reported = false, dragging = null, dragForce = null, dragPoint = null;

const qrotWxyz = (q, v) => {
  const [w, x, y, z] = q, t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
  return [v[0] + w * t[0] + y * t[2] - z * t[1], v[1] + w * t[1] + z * t[0] - x * t[2], v[2] + w * t[2] + x * t[1] - y * t[0]];
};
// Spring-damper from a point fixed on a body to the cursor target, applied at that point with mj_applyFT.
// Robot links: the PD/fabric controller resists it; legs and the tabletop: free-body push.
function applyDrag() {
  if (!dragging) return;
  const { model, data } = sim, { body, local, target } = dragging;
  const bq = Array.from(data.xquat.subarray(4 * body, 4 * body + 4)), bp = data.xpos.subarray(3 * body, 3 * body + 3);
  const r = qrotWxyz(bq, local), point = [bp[0] + r[0], bp[1] + r[1], bp[2] + r[2]];
  const vel = new Float64Array(6);
  mj.mj_objectVelocity(model, data, mj.mjtObj.mjOBJ_BODY.value, body, vel, 0);   // [ang, lin] at body origin, world
  const w = vel.subarray(0, 3), v0 = vel.subarray(3, 6);
  const v = [v0[0] + w[1] * r[2] - w[2] * r[1], v0[1] + w[2] * r[0] - w[0] * r[2], v0[2] + w[0] * r[1] - w[1] * r[0]];
  const free = body === sim.board.body || sim.legs.some(leg => leg.body === body);
  const mass = free ? model.body_mass[body] : 1.0;
  const k = free ? 400 * mass : 600, c = free ? 2 * Math.sqrt(k * mass) : 40;
  let f = [0, 1, 2].map(i => k * (target[i] - point[i]) - c * v[i]);
  const n = Math.hypot(...f);
  if (n > DRAG_MAX_N) f = f.map(x => x * DRAG_MAX_N / n);
  dragForce = f; dragPoint = point;
  mj.mj_applyFT(model, data, f, [0, 0, 0], point, body, data.qfrc_applied);
}

async function boot() {
  mj = await loadMujoco();
  const json = async f => (await fetch(f)).json();
  const pack = await loadScenePack("assets/scene_furn4.pack.gz");
  const ort = await import("./vendor/ort/ort.wasm.min.mjs");
  ort.env.wasm.wasmPaths = new URL("./vendor/ort/", import.meta.url).href;
  ort.env.wasm.numThreads = 1;
  const session = await ort.InferenceSession.create("assets/policies/furn4_antistall_u2000.onnx", { executionProviders: ["wasm"] });
  const T = (d, shape) => new ort.Tensor("float32", d, shape);
  const policy = async (obs, scene, mask, h, c) => {
    const o = await session.run({ obs: T(obs, [1, 723]), scene: T(scene, [1, 936]), mask: T(mask, [1, 12]), h: T(h, [1, 1024]), c: T(c, [1, 1024]) });
    return { action: Float32Array.from(o.action.data), h: o.h_out.data, c: o.c_out.data };
  };
  sim = await createSim({
    mj, sceneXml: pack.xml, meshFile: f => pack.files.get(f), jointInfo: await json("assets/joints.json"), robotConstants: await json("assets/obs_constants.json"),
    furnConstants: await json("assets/furn4_obs_constants.json"), goalTables: await json("assets/furn4_goal_tables.json"),
    fabric: await RizonSharpaFabric.load("assets/fabric.json"), policy, options: { onSubstep: applyDrag },
  });
  postMessage({ type: "ready" });
  loop();
}

let active = true, busy = false, wall = performance.now(), clock = 0;
async function loop() {
  if (!active) { setTimeout(loop, 150); return; }
  // Real-time pacing (x speed), at most 4 control steps per tick so a slow frame does not spiral.
  const now = performance.now();
  clock += Math.min((now - wall) / 1000, 0.1) * speed;
  wall = now;
  if (!busy && started) {
    busy = true;
    try {
      let n = 0;
      while (clock >= CONTROL_DT && n < 4 && !reported) {
        const end = await sim.step() ?? (sim.state().step >= MAX_STEPS ? "step cap" : null);
        clock -= CONTROL_DT; n++;
        if (end) { reported = true; postMessage({ type: "episode", ...sim.summary(), end }); }
      }
      const S = sim.state(), { data } = sim;
      postMessage({ type: "frame", xpos: Float64Array.from(data.geom_xpos), xmat: Float64Array.from(data.geom_xmat),
        bxpos: Float64Array.from(data.xpos), bxquat: Float64Array.from(data.xquat),
        drag: dragging && dragPoint ? { point: dragPoint, target: dragging.target, force: dragForce } : null,
        hud: { t: S.step * CONTROL_DT, ended: reported, legs: S.completed.filter(Boolean).length, active: S.active, goalIndex: S.goalIndex,
               releasing: S.releasing, flip: S.flip, landed: S.landed } });
    } catch (e) { postMessage({ type: "error", message: e.stack || String(e) }); }
    busy = false;
  }
  setTimeout(loop, started ? 0 : 4);
}

self.onmessage = ({ data: msg }) => {
  if (msg.type === "activity") {
    if (active !== msg.active) { active = msg.active; wall = performance.now(); clock = 0; }
    return;
  }
  if (!sim) return;
  try {
    if (msg.type === "reset") { dragging = null; dragForce = null; sim.reset(msg.start, msg.seed); reported = false; started = true; }
    else if (msg.type === "speed") speed = msg.value;
    else if (msg.type === "drag") {
      if (msg.stop) { dragging = null; dragForce = null; }
      else if (dragging && msg.body === undefined) dragging.target = msg.target;
      else dragging = { body: msg.body, local: msg.local, target: msg.target };
    }
  } catch (e) { postMessage({ type: "error", message: e.stack || String(e) }); }
};

boot().catch(e => postMessage({ type: "error", message: e.stack || String(e) }));
