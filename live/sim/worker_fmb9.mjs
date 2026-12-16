// Nine-peg FMB live demo: MuJoCo WASM physics + the HARP nine-peg teacher (fmb9 u4000, reader-A scene tokens).
// The control step, PD + kd*qd* term and contact-force
// read-out are unchanged. Differences: scene_fmb9.xml (nine dynamic pegs, dynamic 1 kg board), the 723-D observation
// plus scene tokens (js/obs_fmb9.js), and the task's own goal chain / release / hand-off logic (js/fmb9_task.js).
//
// Control step (60 Hz; physics 1/240 s x 4 here vs PhysX 1/120 s x 2):
//   obs, tokens = build(state); action, h, c = policy(obs, tokens, mask, h, c); targets = fabric.stepAction(action)
//   physics; task.advance(state')   (stage / insertion / release / hand-off / end, as the Isaac graph after its step)
//
// Messages in:  {type: "reset", seed?, state: {jointPos, jointVel, partPos[9], partQuat[9], boardPos, boardQuat,
//                order[9]}} (quats wxyz), {type: "physics", noise?, overrides?}, {type: "speed", value},
//               {type: "activity", active}, {type: "drag", body, local, target} | {type: "drag", target} | {type: "drag", stop: true}
// Messages out: {type: "ready", info}, {type: "frame", ...}, {type: "episode", ...}, {type: "error", message}

import loadMujoco from "./vendor/mujoco/mujoco.js";
import { loadModel, loadScenePack } from "./js/pack.js";
import { Fmb9Task } from "./js/fmb9_task.js";

const CONTROL_DT = 1 / 60;
const SUBSTEPS = 4;
const EPISODE_STEPS = 600;             // episode_length_s 10.0, renewed on progress
const ADR = 46;                        // ADR level of the checkpoint's frozen eval (goal tolerance, noise ranges)
const POLICY = "fmb9-u4000";
const OBS_DIM = 723, PARTS = 9, SLOTS = 12, SLOT_DIM = 78;

// Observation noise at ADR 50 ([bias, width], NoiseParameterNode), scaled by ADR / 50: per episode
// bias = b*U(0,1)*(U(0,1)-0.5), width = w*U(0,1); per step obs = x + bias + width*U(-1,1), per component.
const NOISE = { jointPos: [0.08, 0.08], objectPos: [0.02, 0.03], objectQuat: [0.08, 0.1] };
// overrides: handFriction (robot and hand-peg / peg-peg friction; peg geoms carry it through priority 1),
// boardFriction (peg-board, peg-table and board-table friction; priority 2), tableFriction (peg-table and
// board-table instead of boardFriction), torsion, mass (peg mass scale),
// boardMass (kg), gains, armature, jointFriction (scales).
let physics = { noise: false, overrides: {} };
let mj, model, data, info, joints, policy = null, fabric = null, obs = null, task = null;
let speed = 1, rng = Math.random;
const S = {};   // episode state

const qmul = (a, b) => [a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3], a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
  a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1], a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]];
const qrot = (q, v) => { const r = qmul(qmul(q, [0, ...v]), [q[0], -q[1], -q[2], -q[3]]); return [r[1], r[2], r[3]]; };
const xyzw = q => [q[1], q[2], q[3], q[0]], wxyz = q => [q[3], q[0], q[1], q[2]];
function mulberry32(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ---------- reset ----------
function applyPhysics() {
  const N = info.nominal, o = physics.overrides;
  const hand = o.handFriction ?? 0.75, board = o.boardFriction ?? 0.75;
  const prio = o.handFriction === undefined && o.boardFriction === undefined ? 0 : 1;
  for (const g of info.robotGeoms) model.geom_friction[3 * g] = hand;
  for (const g of info.pegGeoms) { model.geom_friction[3 * g] = hand; model.geom_priority[g] = prio; model.geom_friction[3 * g + 1] = o.torsion ?? 0.01; }
  for (const g of [info.tableGeom, ...info.boardGeoms]) { model.geom_friction[3 * g] = board; model.geom_priority[g] = 2 * prio; }
  if (o.tableFriction !== undefined) model.geom_friction[3 * info.tableGeom] = o.tableFriction;   // peg-table only (priority 2)
  const scaleBody = (b, mass, inertia, s) => { model.body_mass[b] = mass * s; model.body_inertia.set(inertia.map(v => v * s), 3 * b); };
  info.pegBodies.forEach((b, i) => scaleBody(b, N.pegMass[i], N.pegInertia[i], o.mass ?? 1));
  scaleBody(info.boardBody, N.boardMass, N.boardInertia, (o.boardMass ?? N.boardMass) / N.boardMass);
  S.kd = new Float64Array(29);
  for (let j = 0; j < 29; j++) {
    const a = info.actuatorOf[j], v = joints.vadr[j], ks = o.gains ?? 1;
    model.actuator_gainprm[10 * a] = N.kp[j] * ks;
    model.actuator_biasprm[10 * a + 1] = -N.kp[j] * ks;
    model.actuator_biasprm[10 * a + 2] = -info.kd[j] * ks;
    S.kd[j] = info.kd[j] * ks;
    model.dof_armature[v] = N.armature[j] * (o.armature ?? 1);
    model.dof_frictionloss[v] = N.frictionloss[j] * (o.jointFriction ?? 1);
  }
  mj.mj_setConst(model, data);
  S.noise = null;
  if (physics.noise) {
    S.noise = {};
    for (const [k, [bias, width]] of Object.entries(NOISE)) S.noise[k] = { bias: bias * (ADR / 50) * rng() * (rng() - 0.5), width: width * (ADR / 50) * rng() };
  }
}
const noisy = (x, k) => Array.from(x, v => v + S.noise[k].bias + S.noise[k].width * (2 * rng() - 1));
function reset(msg) {
  const st = msg.state;
  if (!st) throw new Error("FMB reset needs a start state (robot joints, peg poses, board pose, peg order)");
  if (msg.seed !== undefined) rng = mulberry32(msg.seed);
  mj.mj_resetData(model, data);
  applyPhysics();
  for (let j = 0; j < 29; j++) {
    data.qpos[joints.qadr[j]] = st.jointPos[j];
    data.qvel[joints.vadr[j]] = st.jointVel[j];
    data.ctrl[j] = st.jointPos[j];
  }
  for (let p = 0; p < PARTS; p++) data.qpos.set([...st.partPos[p], ...st.partQuat[p]], info.pegQadr[p]);
  data.qpos.set([...st.boardPos, ...st.boardQuat], info.boardQadr);
  S.h = new Float32Array(1024); S.c = new Float32Array(1024);
  S.lastAction = new Float32Array(29);
  S.targets = Float64Array.from(st.jointPos);
  S.velTargets = new Float64Array(29);
  // MultipartSceneTokenNode.reset: a fresh random slot permutation per episode
  S.permutation = Array.from({ length: SLOTS }, (_, i) => [rng(), i]).sort((a, b) => a[0] - b[0]).map(v => v[1]);
  S.step = 0; S.ended = false; S.dragging = null; S.dragForce = null; S.last = null; S.started = true; S.insertSteps = []; S.minGoalError = Infinity; S.maxBoardDrift = 0;
  S.boardStart = Array.from(st.boardPos);
  task.reset(st.order);
  mj.mj_forward(model, data);
  fabric.reset(Float64Array.from(st.jointPos));
  S.raw = readSim();
  S.state = policyState(S.raw);
}

// ---------- state ----------
function contactForces(active) {
  // As the Isaac sensors report it: NORMAL force only, from the ACTIVE peg only, world frame, the force on the
  // robot body; summed over DP + elastomer per finger, right_hand_C_MC for the palm (see worker_fmb.mjs).
  const out = Object.fromEntries(Object.keys(info.contactGroups).map(k => [k, [0, 0, 0]]));
  const contacts = data.contact, efc = data.efc_force;
  for (let i = 0; i < data.ncon; i++) {
    const c = contacts.get(i);
    const g1 = c.geom1, g2 = c.geom2, n = Array.from(c.frame).slice(0, 3), adr = c.efc_address;
    c.delete();
    let robotGeom, sign;
    if (info.geomPeg[g1] === active) { robotGeom = g2; sign = 1; }       // frame normal points geom1 -> geom2
    else if (info.geomPeg[g2] === active) { robotGeom = g1; sign = -1; }
    else continue;
    const group = info.geomGroupOf[robotGeom];
    if (!group || adr < 0) continue;
    for (let k = 0; k < 3; k++) out[group][k] += sign * efc[adr] * n[k];
  }
  contacts.delete();
  return out;
}
const bodyState = (qadr, vadr) => ({ pos: Array.from(data.qpos.subarray(qadr, qadr + 3)), quat: Array.from(data.qpos.subarray(qadr + 3, qadr + 7)),
  vel: Array.from(data.qvel.subarray(vadr, vadr + 3)) });
function readSim() {
  const jointPos = new Float64Array(29);
  for (let j = 0; j < 29; j++) jointPos[j] = data.qpos[joints.qadr[j]];
  const raw = { jointPos, parts: info.pegQadr.map((q, p) => bodyState(q, info.pegVadr[p])), board: bodyState(info.boardQadr, info.boardVadr) };
  if (S.noise) raw.jointPosObs = noisy(jointPos, "jointPos");
  return raw;
}
// ObsState of js/obs_fmb9.js for the task's CURRENT active peg and stage: env frame = robot base frame, quats wxyz.
function policyState(raw) {
  const active = task.active, peg = raw.parts[active];
  const goal = task.objectGoal({ pos: raw.board.pos, quat: xyzw(raw.board.quat) });
  const state = {
    jointPos: raw.jointPos, jointPosObs: raw.jointPosObs, objectPos: peg.pos, objectQuat: peg.quat, goalPos: goal.pos, goalQuat: wxyz(goal.quat),
    boardPos: raw.board.pos, boardQuat: raw.board.quat, lastAction: S.lastAction, fabricQ: S.targets, contactForces: contactForces(active),
    activePart: active, parts: raw.parts, board: raw.board, completed: task.completed, present: Array(PARTS).fill(true), permutation: S.permutation,
  };
  if (S.noise) {
    state.objectPosObs = noisy(state.objectPos, "objectPos");
    state.objectQuatObs = noisy(state.objectQuat, "objectQuat");
  }
  return state;
}

// ---------- one control step ----------
async function controlStep() {
  const forced = self.__actionAt && self.__actionAt(S.step);   // scripted actions (tools)
  if (forced) S.lastAction = Float32Array.from(forced);
  else {
    S.state.lastAction = S.lastAction; S.state.fabricQ = S.targets;
    const aux = {}, o = obs.buildObservation(S.state, obs.constants, aux), tokens = obs.buildSceneTokens(S.state, obs.constants, aux);
    self.__debug = { obs: o, scene: tokens.scene, mask: tokens.mask, step: S.step };
    const T = policy.Tensor;
    const out = await policy.run({ obs: new T("float32", o, [1, OBS_DIM]), scene: new T("float32", tokens.scene, [1, SLOTS * SLOT_DIM]),
      mask: new T("float32", tokens.mask, [1, SLOTS]), h: new T("float32", S.h, [1, 1024]), c: new T("float32", S.c, [1, 1024]) });
    S.h = out.h_out.data; S.c = out.c_out.data;
    S.lastAction = Float32Array.from(out.action.data);
  }
  const t = fabric.stepAction(S.lastAction);
  S.targets = t.jointPosTarget; S.velTargets = t.jointVelTarget;
  for (let j = 0; j < 29; j++) data.ctrl[j] = S.targets[j];
  for (let k = 0; k < SUBSTEPS; k++) {
    data.qfrc_applied.fill(0);
    for (let j = 0; j < 29; j++) data.qfrc_applied[joints.vadr[j]] = S.kd[j] * S.velTargets[j];
    if (S.dragging) applyDrag();
    mj.mj_step(model, data);
  }
  S.step++;
  S.raw = readSim();
  const board = { pos: S.raw.board.pos, quat: xyzw(S.raw.board.quat) };
  const palm = obs.palmPosition(obs.constants, S.raw.jointPosObs ?? S.raw.jointPos);
  const e = task.advance(S.raw.parts.map(p => ({ pos: p.pos, quat: xyzw(p.quat) })), board, palm);
  S.state = policyState(S.raw);
  if (e.inserted) S.insertSteps.push(S.step);
  if (e.stage === 2) S.minGoalError = Math.min(S.minGoalError, e.goalError);
  S.maxBoardDrift = Math.max(S.maxBoardDrift, Math.hypot(...board.pos.map((v, i) => v - S.boardStart[i])));
  S.last = e;
  if (self.__trace) self.__trace.push({ step: S.step, active: e.active, stage: e.stage, completed: e.completed, goalError: e.goalError, tipDepth: e.tipDepth,
    contained: e.contained, preInsertError: e.preInsertError, angle: e.angle, releasing: task.releasing, peg: [...S.raw.parts[e.active].pos, ...S.raw.parts[e.active].quat],
    board: [...S.raw.board.pos, ...S.raw.board.quat], palm, action: Array.from(S.lastAction), q: Array.from(S.raw.jointPos), contact: S.state.contactForces });
  if (e.done && !S.ended) {
    S.ended = true;
    postMessage({ type: "episode", end: e.done, fullSuccess: e.fullSuccess, completed: e.completed, seated: e.seated, steps: S.step, cleanReleases: task.cleanReleases,
      insertSteps: S.insertSteps, stage: e.stage, active: e.active, tipDepth: e.tipDepth, goalError: e.goalError, minGoalErrorStage2: S.minGoalError,
      maxBoardDrift: S.maxBoardDrift });
  }
}

// Mouse perturbation: a spring-damper from a point fixed on a body to the cursor target, applied at that point
// with mj_applyFT. Robot links: the PD/fabric controller resists it; pegs and the board: free-body push.
const DRAG_MAX_N = 150;
function applyDrag() {
  const { body, local, target } = S.dragging;
  const bq = Array.from(data.xquat.subarray(4 * body, 4 * body + 4)), bp = data.xpos.subarray(3 * body, 3 * body + 3);
  const r = qrot(bq, local), point = [bp[0] + r[0], bp[1] + r[1], bp[2] + r[2]];
  const vel = new Float64Array(6);
  mj.mj_objectVelocity(model, data, mj.mjtObj.mjOBJ_BODY.value, body, vel, 0);   // [ang, lin] at body origin, world
  const w = vel.subarray(0, 3), v0 = vel.subarray(3, 6);
  const v = [v0[0] + w[1] * r[2] - w[2] * r[1], v0[1] + w[2] * r[0] - w[0] * r[2], v0[2] + w[0] * r[1] - w[1] * r[0]];
  const free = body === info.boardBody || info.pegBodies.includes(body);
  const mass = free ? model.body_mass[body] : 1.0;
  const k = free ? 400 * mass : 600, c = free ? 2 * Math.sqrt(k * mass) : 40;
  let f = [0, 1, 2].map(i => k * (target[i] - point[i]) - c * v[i]);
  const n = Math.hypot(...f);
  if (n > DRAG_MAX_N) f = f.map(x => x * DRAG_MAX_N / n);
  S.dragForce = f;
  S.dragPoint = point;
  mj.mj_applyFT(model, data, f, [0, 0, 0], point, body, data.qfrc_applied);
}

// ---------- boot ----------
async function boot() {
  mj = await loadMujoco();
  model = loadModel(mj, await loadScenePack("assets/scene_fmb9.pack.gz"));
  data = new mj.MjData(model);
  model.opt.timestep = CONTROL_DT / SUBSTEPS;
  const id = (type, name) => { const k = mj.mj_name2id(model, mj.mjtObj[type].value, name); if (k < 0) throw new Error(`no ${type} ${name}`); return k; };
  const jointInfo = await (await fetch("assets/joints.json")).json();
  joints = { qadr: [], vadr: [] };
  for (const j of jointInfo) { const k = id("mjOBJ_JOINT", j.name); joints.qadr.push(model.jnt_qposadr[k]); joints.vadr.push(model.jnt_dofadr[k]); }
  const pegBodies = [], pegQadr = [], pegVadr = [];
  for (let p = 0; p < PARTS; p++) {
    const j = id("mjOBJ_JOINT", `peg${p}`);
    pegBodies.push(id("mjOBJ_BODY", `peg${p}`)); pegQadr.push(model.jnt_qposadr[j]); pegVadr.push(model.jnt_dofadr[j]);
  }
  const boardBody = id("mjOBJ_BODY", "board"), boardJoint = id("mjOBJ_JOINT", "board");
  // Contact groups (as the Isaac contact sensors): fingertip DP + elastomer per finger, palm = right_hand_C_MC.
  const contactGroups = { palm: ["right_hand_C_MC"] };
  for (const f of ["index", "middle", "pinky", "ring", "thumb"]) contactGroups[f] = [`right_${f}_DP`, `right_${f}_elastomer`];
  const geomGroupOf = {}, robotGeoms = [], pegGeoms = [], boardGeoms = [], geomPeg = new Int8Array(model.ngeom).fill(-1);
  for (let g = 0; g < model.ngeom; g++) {
    const bodyId = model.geom_bodyid[g], body = mj.mj_id2name(model, mj.mjtObj.mjOBJ_BODY.value, bodyId);
    for (const [k, names] of Object.entries(contactGroups)) if (names.includes(body)) geomGroupOf[g] = k;
    if (pegBodies.includes(bodyId)) { pegGeoms.push(g); geomPeg[g] = pegBodies.indexOf(bodyId); }
    else if (bodyId === boardBody) boardGeoms.push(g);
    else if (model.geom_contype[g] & 1 || model.geom_contype[g] & 4) robotGeoms.push(g);
  }
  const actuatorOf = jointInfo.map(j => { const k = id("mjOBJ_JOINT", j.name); for (let a = 0; a < model.nu; a++) if (model.actuator_trnid[2 * a] === k) return a; throw new Error("no actuator " + j.name); });
  const inertia = b => Array.from(model.body_inertia.subarray(3 * b, 3 * b + 3));
  info = {
    kd: jointInfo.map(j => j.kd), contactGroups, geomGroupOf, pegBodies, pegQadr, pegVadr, pegGeoms, geomPeg, boardBody, boardGeoms, robotGeoms, actuatorOf,
    boardQadr: model.jnt_qposadr[boardJoint], boardVadr: model.jnt_dofadr[boardJoint], tableGeom: id("mjOBJ_GEOM", "table"),
    nominal: { kp: jointInfo.map(j => j.kp), armature: jointInfo.map(j => j.armature), frictionloss: jointInfo.map(j => j.frictionloss),
               pegMass: pegBodies.map(b => model.body_mass[b]), pegInertia: pegBodies.map(inertia), boardMass: model.body_mass[boardBody], boardInertia: inertia(boardBody) },
  };
  const ort = await import("./vendor/ort/ort.wasm.min.mjs");
  ort.env.wasm.wasmPaths = new URL("./vendor/ort/", import.meta.url).href;
  ort.env.wasm.numThreads = 1;
  const session = await ort.InferenceSession.create(`assets/policies/${POLICY}.onnx`, { executionProviders: ["wasm"] });
  policy = { name: POLICY, run: feeds => session.run(feeds), Tensor: ort.Tensor };
  fabric = await (await import("./js/fabric.js")).RizonSharpaFabric.load("assets/fabric.json");
  const mod = await import("./js/obs_fmb9.js");
  obs = { buildObservation: mod.buildObservation, buildSceneTokens: mod.buildSceneTokens, palmPosition: mod.palmPosition,
          constants: await (await fetch("assets/obs_constants_fmb9.json")).json() };
  if (obs.constants.obs_dim !== OBS_DIM) throw new Error(`obs constants are ${obs.constants.obs_dim}-D, policy takes ${OBS_DIM}`);
  task = new Fmb9Task(obs.constants.task, ADR, CONTROL_DT, EPISODE_STEPS, true);
  self.__dbg = { mj, model, data, info, S, task };   // debugging handle for the Node tools
  postMessage({ type: "ready", info: { pegMass: info.nominal.pegMass, boardMass: info.nominal.boardMass, boardGeoms: boardGeoms.length, pegGeoms: pegGeoms.length } });
  loop();
}

let active = true;
let busy = false, wall = performance.now(), sim = 0;
async function loop() {
  if (!active) { setTimeout(loop, 150); return; }
  // Real-time pacing (x speed), at most 4 control steps per tick so a slow frame does not spiral.
  const now = performance.now();
  sim += Math.min((now - wall) / 1000, 0.1) * speed;
  wall = now;
  if (!busy && S.started) {
    busy = true;
    try {
      let n = 0;
      while (sim >= CONTROL_DT && n < 4 && !S.ended) { await controlStep(); sim -= CONTROL_DT; n++; }
      postMessage({ type: "frame", xpos: Float64Array.from(data.geom_xpos), xmat: Float64Array.from(data.geom_xmat),
        bxpos: Float64Array.from(data.xpos), bxquat: Float64Array.from(data.xquat),
        drag: S.dragging && S.dragPoint ? { point: S.dragPoint, target: S.dragging.target, force: S.dragForce } : null,
        hud: { t: S.step * CONTROL_DT, ended: S.ended, last: S.last } });
    } catch (e) { postMessage({ type: "error", message: e.stack || String(e) }); }
    busy = false;
  }
  setTimeout(loop, S.started ? 0 : 4);
}

self.onmessage = ({ data: msg }) => {
  if (msg.type === "activity") {
    if (active !== msg.active) { active = msg.active; wall = performance.now(); sim = 0; }
    return;
  }
  if (!model) return;
  try {
    if (msg.type === "reset") reset(msg);
    else if (msg.type === "speed") speed = msg.value;
    else if (msg.type === "physics") { physics = { ...physics, ...msg }; delete physics.type; }
    else if (msg.type === "drag") {
      if (msg.stop) { S.dragging = null; S.dragForce = null; }
      else if (S.dragging && msg.body === undefined) S.dragging.target = msg.target;
      else S.dragging = { body: msg.body, local: msg.local, target: msg.target };
    }
  } catch (e) { postMessage({ type: "error", message: e.stack || String(e) }); }
};

boot().catch(e => postMessage({ type: "error", message: e.stack || String(e) }));
