// Simulation worker: MuJoCo WASM, Newton Web or the local Newton service + the HARP policy loop.
//
// Web tick: 60 Hz. Each backend substeps internally. Newton-trained actors update every other tick.
//   obs = buildObservation(state)            (js/obs.js, 723-dim)
//   action, h, c = policy(obs, h, c)         (assets/policy.onnx, LSTM actor, coefficient 0, deterministic)
//   targets = fabric.step(action)            (js/fabric.js: relative arm / absolute hand -> GlobalFabric)
//   ctrl = joint position targets; qfrc_applied += kd * velocity target (Isaac PD has a velocity target)
// Without the policy/fabric/obs modules (or with the policy off) the robot holds its last targets.
//
// Messages in:  {type: "reset", primitive?, seed?, kind?, state?, chain?, goalTimeoutS?}, {type: "goal"}, {type: "policy", on},
//               {type: "physics", mode?, noise?, overrides?},
//               {type: "drag", body, local, target} | {type: "drag", target} | {type: "drag", stop: true},
//               {type: "speed", value}, {type: "arm-speed", value}, {type: "spin", speed, axisEveryS}
// Messages out: {type: "ready", info}, {type: "frame", xpos, xmat, hud}, {type: "episode", goals, end, steps},
//               {type: "error", message}

import loadMujoco from "./vendor/mujoco/mujoco.js";
import { loadModel, loadScenePack } from "./js/pack.js";

const CONTROL_DT = 1 / 60;
const SUBSTEPS = 4;
const SETTLE_STEPS = 60;               // object falls and settles on the table before the policy starts
const TOLERANCE_M = 0.03;              // GC10 evaluation gate: max keypoint error, held HOLD_STEPS
const HOLD_STEPS = 10;
const GATE_HALF = [0.07689, 0.07689, 0.013275];   // GC10 gate keypoints: corners of this local box
const GOAL_RANGE = { x: [0.385, 0.785], y: [-0.35, 0.35], z: [0.3, 0.65] };   // RandomGoalPosNode
const SPAWN_RANGE = { x: [0.40, 0.75], y: [-0.30, 0.30] };
const TABLE_TOP = 0.23;
const GOAL_TIMEOUT_S = 10;             // training env.goal_timeout_s: the episode ends without the goal
const OOB = { x: [0.285, 0.885], y: [-0.4, 0.4], zMin: 0.15 };   // training OutOfBoundsNode (env frame)

// Physics matched to training: the ADR ranges at the policy's level 47 of 50 (linear from the initial ranges,
// ref/ref4/env_cfg_graph.txt). PhysX averages the two materials' friction; MuJoCo takes the max unless geom
// priorities differ, then the higher-priority geom's friction applies. So the object geoms (priority 1) carry the
// hand-object value and the table (priority 2) the object-table value; robot geoms keep the robot value, which
// only hand-hand contacts use. MuJoCo has one coefficient: each material is (static + dynamic) / 2. MuJoCo has no
// restitution (PhysX robot material 0.81-1.0, object 0.06, above 0.2 m/s). Per-joint gain, joint friction and
// armature scales are drawn per joint, as Isaac Lab's randomize_actuator_gains / randomize_joint_parameters do.
const ADR = {
  objectFriction: [0.53, 1.0], robotStatic: [0.53, 1.188], robotDynamic: [0.342, 1.0], tableFriction: 1.0,
  massScale: [0.248, 1.94], gainScale: [0.53, 1.94], jointFrictionScale: [0, 4.7], armatureScale: [0.01, 0.9406],
  // observation noise ranges [bias, width] (NoiseParameterNode): per episode bias = b*U(0,1)*(U(0,1)-0.5),
  // width = w*U(0,1); per step obs = x + bias + width*U(-1,1), per component (object quat unnormalized).
  noise: { jointPos: [0.0752, 0.0752], objectPos: [0.0188, 0.0282], objectQuat: [0.0752, 0.094] },
};
// "nominal": friction 0.75 everywhere, nominal joint parameters (the original port); "center": the centers of the
// training ranges; "random": drawn per reset, as in training. overrides (apply in every mode): scales
// {armature, jointFriction, gains, mass}, and handFriction: absolute hand and hand-object friction; torsion: absolute
// hand-object torsional friction (the object geoms carry it through priority)
// fix that scale (e.g. 1 = nominal) in any mode but "nominal".
let physics = { mode: "nominal", noise: false, overrides: {} };   // best on the long-20 suite (README)
let autoReset = true;
const stats = { episodes: 0, goals: 0, best: 0 };

let mj, model, data, info, joints, policy = null, fabric = null, obs = null;
let newton = null, prepareTrial = null;
let policyOn = true, speed = 1, rng = Math.random;
// Moving goal ({type: "spin"}): once the object first reaches the goal, the goal turns at spin.speed rad/s about a
// random world axis, re-drawn every spin.axisSteps control steps (0: one axis per episode). Off (null): goals are
// reached one after another.
let spin = null;
const S = {};   // episode state

// ---------- small math ----------
const qmul = (a, b) => [a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3], a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
  a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1], a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]];
const qaxis = (ax, ang) => { const n = Math.hypot(...ax), s = Math.sin(ang / 2) / n; return [Math.cos(ang / 2), ax[0] * s, ax[1] * s, ax[2] * s]; };
const qrot = (q, v) => { const r = qmul(qmul(q, [0, ...v]), [q[0], -q[1], -q[2], -q[3]]); return [r[1], r[2], r[3]]; };
const uni = (lo, hi) => lo + (hi - lo) * rng();
function mulberry32(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function gateKeypoints(pos, quat) {
  const out = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const p = qrot(quat, [sx * GATE_HALF[0], sy * GATE_HALF[1], sz * GATE_HALF[2]]);
    out.push([pos[0] + p[0], pos[1] + p[1], pos[2] + p[2]]);
  }
  return out;
}

// ---------- goals (training distribution: GoalQuatNode roll/pitch uniform, yaw 0, axis-aligned w.p. 0.5) ----------
function sampleGoalQuat() {
  if (rng() < 0.5) {
    const k = () => Math.round(uni(-2, 2)) * Math.PI / 2;
    return qmul(qaxis([0, 1, 0], k()), qaxis([1, 0, 0], k()));
  }
  return qmul(qaxis([0, 1, 0], uni(-Math.PI, Math.PI)), qaxis([1, 0, 0], uni(-Math.PI, Math.PI)));
}
function newGoal(chained) {
  if (S.chain) {
    // Fixed goal sequence (tools/node_chain_eval.mjs): goal k after k goals reached; [x, y, z, qw, qx, qy, qz].
    const g = S.chain[Math.min(S.goals, S.chain.length - 1)];
    S.goalPos = g.slice(0, 3);
    S.goalQuat = g.slice(3, 7);
  } else if (chained && S.goalPos) {
    // AnchoredGoalResampler-style local chain: rotate the last goal 45-60 deg about a random body axis,
    // or (20 %) translate it up to 2 cm.
    if (rng() < 0.2) {
      S.goalPos = S.goalPos.map((v, i) => Math.min(Math.max(v + uni(-0.02, 0.02), Object.values(GOAL_RANGE)[i][0]), Object.values(GOAL_RANGE)[i][1]));
    } else {
      const axis = [uni(-1, 1), uni(-1, 1), uni(-1, 1)];
      S.goalQuat = qmul(S.goalQuat, qaxis(axis, uni(Math.PI / 4, Math.PI / 3)));
    }
  } else {
    S.goalPos = [uni(...GOAL_RANGE.x), uni(...GOAL_RANGE.y), uni(...GOAL_RANGE.z)];
    S.goalQuat = sampleGoalQuat();
  }
  data.mocap_pos.set(S.goalPos, 0);
  data.mocap_quat.set(S.goalQuat, 0);
  S.hold = 0;
  S.goalStep = 0;
}

// ---------- reset ----------
function setPrimitive(index) {
  // Only the active catalogue primitive collides; the body's mass properties switch to that shape (0.2 kg solid).
  const p = info.primitives[index];
  S.primitive = index;
  info.objectGeom = info.objectGeoms[index];
  if (newton) return;   // Newton builds just this object's inertial and collision geometry.
  for (let k = 0; k < info.primitives.length; k++) {
    const g = info.objectGeoms[k], on = k === index;
    model.geom_contype[g] = on ? 2 : 0;
    model.geom_conaffinity[g] = on ? 3 : 0;
  }
  const b = info.objectBody;
  model.body_mass[b] = p.mass;
  model.body_inertia.set(p.inertia, 3 * b);
  model.body_ipos.set(p.ipos, 3 * b);
  model.body_iquat.set(p.iquat, 4 * b);
  mj.mj_setConst(model, data);   // derived constants (subtree masses, ...) after the inertia change
}
function applyPhysics() {
  const N = info.nominal, p = info.primitives[S.primitive], b = info.objectBody, o = physics.overrides;
  const nominal = physics.mode === "nominal";
  const draw = r => physics.mode === "random" ? uni(r[0], r[1]) : (r[0] + r[1]) / 2;
  const scale = (key, r) => o[key] ?? (nominal ? 1 : draw(r));
  const P = S.physics = {};
  const muObject = (draw(ADR.objectFriction) + draw(ADR.objectFriction)) / 2;
  const muRobot = (draw(ADR.robotStatic) + draw(ADR.robotDynamic)) / 2;
  const hand = o.handFriction;
  P.handObject = hand ?? (nominal ? 0.75 : (muRobot + muObject) / 2);
  P.objectTable = nominal ? 0.75 : (muObject + ADR.tableFriction) / 2;
  const prio = nominal && hand === undefined ? 0 : 1;
  for (const g of info.robotGeoms) model.geom_friction[3 * g] = hand ?? (nominal ? 0.75 : muRobot);
  for (const g of info.objectGeoms) {
    model.geom_friction[3 * g] = P.handObject; model.geom_priority[g] = prio;
    model.geom_friction[3 * g + 1] = o.torsion ?? 0.01;   // torsional friction of hand-object contacts (MJCF default)
  }
  model.geom_friction[3 * info.tableGeom] = P.objectTable;
  model.geom_priority[info.tableGeom] = 2 * prio;
  P.massScale = scale("mass", ADR.massScale);
  model.body_mass[b] = p.mass * P.massScale;
  model.body_inertia.set(p.inertia.map(v => v * P.massScale), 3 * b);
  S.kd = new Float64Array(29);
  for (let j = 0; j < 29; j++) {
    const a = info.actuatorOf[j], v = joints.vadr[j];
    const ks = scale("gains", ADR.gainScale), kds = scale("gains", ADR.gainScale);
    model.actuator_gainprm[10 * a] = N.kp[j] * ks;
    model.actuator_biasprm[10 * a + 1] = -N.kp[j] * ks;
    model.actuator_biasprm[10 * a + 2] = -info.kd[j] * kds;
    S.kd[j] = info.kd[j] * kds;
    model.dof_armature[v] = N.armature[j] * scale("armature", ADR.armatureScale);
    model.dof_frictionloss[v] = N.frictionloss[j] * scale("jointFriction", ADR.jointFrictionScale);
  }
  mj.mj_setConst(model, data);
  // Observation noise parameters for this episode.
  S.noise = null;
  if (physics.noise) {
    S.noise = {};
    for (const [k, [bias, width]] of Object.entries(ADR.noise)) S.noise[k] = { bias: bias * rng() * (rng() - 0.5), width: width * rng() };
  }
}
const noisy = (x, k) => Array.from(x, v => v + S.noise[k].bias + S.noise[k].width * (2 * rng() - 1));
function reset(msg = {}) {
  if (newton) {
    prepareTrial = msg.trial ?? null;
    S.trial = prepareTrial;
    S.nativeContacts = Object.fromEntries(Object.keys(info.contactGroups).map(k => [k, [0, 0, 0]]));
  }
  if (msg.seed !== undefined) rng = mulberry32(msg.seed);
  if (S.step > S.settle) { stats.episodes++; stats.goals += S.goals; stats.best = Math.max(stats.best, S.goals); }
  mj.mj_resetData(model, data);
  const pool = S.fixedKind ? info.primitives.filter(p => p.type === S.fixedKind) : info.primitives;
  setPrimitive(msg.primitive ?? S.fixedPrimitive ?? pool[Math.floor(rng() * pool.length)].index);
  if (!newton) applyPhysics();
  // msg.state {jointPos, jointVel, objectPos, objectQuat (wxyz)}: start from a recorded Isaac state, policy on at once.
  const home = msg.state ? msg.state.jointPos : info.home;
  for (let j = 0; j < 29; j++) {
    data.qpos[joints.qadr[j]] = home[j];
    data.qvel[joints.vadr[j]] = msg.state ? msg.state.jointVel[j] : 0;
    data.ctrl[j] = home[j];
  }
  S.chain = msg.chain ?? null;
  S.goalTimeoutSteps = Math.round((msg.goalTimeoutS ?? GOAL_TIMEOUT_S) / CONTROL_DT);
  S.settle = msg.state ? 0 : SETTLE_STEPS;
  if (msg.state) {
    data.qpos.set([...msg.state.objectPos, ...msg.state.objectQuat], info.objQadr);
  } else {
    // Training native spawn: uniform random orientation, dropped onto the table; it settles before the policy acts.
    const u = [rng(), rng(), rng()];
    const q = [Math.sqrt(u[0]) * Math.cos(2 * Math.PI * u[2]), Math.sqrt(1 - u[0]) * Math.sin(2 * Math.PI * u[1]),
               Math.sqrt(1 - u[0]) * Math.cos(2 * Math.PI * u[1]), Math.sqrt(u[0]) * Math.sin(2 * Math.PI * u[2])];
    const pos = [uni(...SPAWN_RANGE.x), uni(...SPAWN_RANGE.y), TABLE_TOP + info.primitives[S.primitive].rbound + 0.005];
    data.qpos.set([...pos, ...q], info.objQadr);
  }
  S.goals = 0;
  newGoal(false);
  S.h = new Float32Array(1024); S.c = new Float32Array(1024);
  S.lastAction = new Float32Array(29);
  S.targets = Float64Array.from(home);
  S.velTargets = new Float64Array(29);
  S.step = 0; S.dragging = null; S.dropped = false; S.ended = false; S.work = [0, 0]; S.spinAxis = null; S.spinning = false;
  S.distractor = obs ? obs.sampleDistractor(obs.constants, S.primitive, rng) : null;
  if (msg.restore) {
    // Mid-episode Isaac state (tools/node_divergence.mjs): object velocity (world lin, world ang), fabric state,
    // LSTM state, last action and distractor; MuJoCo's free joint takes the angular velocity in the body frame.
    const r = msg.restore, q = msg.state.objectQuat, w = r.objectVel.slice(3, 6);
    data.qvel.set([...r.objectVel.slice(0, 3), ...qrot([q[0], -q[1], -q[2], -q[3]], w)], info.objVadr);
    S.h = Float32Array.from(r.h); S.c = Float32Array.from(r.c);
    S.lastAction = Float32Array.from(r.lastAction);
    S.targets = Float64Array.from(r.fabricQ); S.velTargets = Float64Array.from(r.fabricQd);
    S.distractor = r.distractor;
  }
  if (newton) poseNewton(true);
  else mj.mj_forward(model, data);
  if (fabric) fabric.reset(Float64Array.from(home));
  if (fabric && msg.restore) fabric.setState(msg.restore.fabricQ, msg.restore.fabricQd);
}

// ---------- state for the observation builder ----------
function bodyPose(name) {
  const b = info.bodies[name];
  return { pos: Array.from(data.xpos.subarray(3 * b, 3 * b + 3)), quat: Array.from(data.xquat.subarray(4 * b, 4 * b + 4)) };
}
function contactForces() {
  if (newton) return S.nativeContacts;
  // As the Isaac sensors report it (notes/obs_port.md): NORMAL force only, from the object only, world frame,
  // the force on the robot body; summed over DP + elastomer per finger, right_hand_C_MC for the palm.
  const out = Object.fromEntries(Object.keys(info.contactGroups).map(k => [k, [0, 0, 0]]));
  // WASM bindings: every `data.contact` access copies the contact vector and every get() returns a handle;
  // both must be deleted or the WASM heap grows ~4 kB per step until it hits 2 GB. mj_contactForce writes into a
  // copy of its output array (always zeros in JS), so the normal force is read from efc_force: with elliptic
  // cones the contact's first constraint row is the normal force.
  const contacts = data.contact, efc = data.efc_force;
  for (let i = 0; i < data.ncon; i++) {
    const c = contacts.get(i);
    const g1 = c.geom1, g2 = c.geom2, n = Array.from(c.frame).slice(0, 3), adr = c.efc_address;
    c.delete();
    let robotGeom, sign;
    if (g1 === info.objectGeom) { robotGeom = g2; sign = 1; }       // frame normal points geom1 -> geom2
    else if (g2 === info.objectGeom) { robotGeom = g1; sign = -1; }
    else continue;
    const group = info.geomGroupOf[robotGeom];
    if (!group) continue;
    if (adr < 0) continue;
    for (let k = 0; k < 3; k++) out[group][k] += sign * efc[adr] * n[k];
  }
  contacts.delete();
  return out;
}
let showContacts = false;
function contactArrows() {
  // Every contact on the object, for drawing: [px, py, pz, fx, fy, fz, other] per contact, the full contact force
  // (normal + friction) ON the object in world frame; other = 1 robot, 2 table/other. With elliptic cones the
  // contact's efc rows are the force in the contact frame (normal, tangent 1, tangent 2, torsion).
  const out = [], contacts = data.contact, efc = data.efc_force;
  for (let i = 0; i < data.ncon; i++) {
    const c = contacts.get(i);
    const g1 = c.geom1, g2 = c.geom2, fr = Array.from(c.frame), pos = Array.from(c.pos), adr = c.efc_address;
    c.delete();
    if (adr < 0 || (g1 !== info.objectGeom && g2 !== info.objectGeom)) continue;
    const sign = g2 === info.objectGeom ? 1 : -1, other = g1 === info.objectGeom ? g2 : g1;   // force on geom2 is +f
    const f = [0, 1, 2].map(k => sign * (efc[adr] * fr[k] + efc[adr + 1] * fr[3 + k] + efc[adr + 2] * fr[6 + k]));
    out.push(...pos, ...f, info.robotGeoms.includes(other) ? 1 : 2);
  }
  contacts.delete();
  return out;
}
function simState() {
  // ObsState of js/obs.js: env frame = robot base frame, quats wxyz, joints in profile order.
  const q = new Float64Array(29);
  for (let j = 0; j < 29; j++) q[j] = data.qpos[joints.qadr[j]];
  const o = info.objQadr;
  const state = {
    jointPos: q, objectPos: Array.from(data.qpos.subarray(o, o + 3)), objectQuat: Array.from(data.qpos.subarray(o + 3, o + 7)),
    goalPos: S.goalPos, goalQuat: S.goalQuat, primitive: S.primitive, lastAction: S.lastAction,
    fabricQ: S.targets, contactForces: contactForces(), distractor: S.distractor,
  };
  if (S.noise) {
    state.jointPosObs = noisy(state.jointPos, "jointPos");
    state.objectPosObs = noisy(state.objectPos, "objectPos");
    state.objectQuatObs = noisy(state.objectQuat, "objectQuat");
  }
  return state;
}

function stepBrowserPhysics() {
  for (let j = 0; j < 29; j++) data.ctrl[j] = S.targets[j];
  for (let k = 0; k < SUBSTEPS; k++) {
    data.qfrc_applied.fill(0);
    for (let j = 0; j < 29; j++) data.qfrc_applied[joints.vadr[j]] = S.kd[j] * S.velTargets[j];
    if (S.dragging) applyDrag();
    mj.mj_step(model, data);
    // Mechanical work |torque x joint speed| of the arm (7 joints) and the hand (22), for the page's meters.
    for (let j = 0; j < 29; j++) {
      const v = data.qvel[joints.vadr[j]], tau = data.actuator_force[info.actuatorOf[j]] + S.kd[j] * S.velTargets[j];
      S.work[j < 7 ? 0 : 1] += Math.abs(tau * v) * model.opt.timestep;
    }
  }
}

async function stepNewton() {
  if (!S.trial) throw new Error("Newton needs a matched start");
  const drag = S.dragging;
  const result = await newton.tick(S.targets, S.velTargets, drag && {
    body: mj.mj_id2name(model, mj.mjtObj.mjOBJ_BODY.value, drag.body), local: drag.local, target: drag.target,
  });
  if (prepareTrial !== null) return; // The user reset while this result was in flight.
  const q = result.q;
  for (let j = 0; j < 29; j++) data.qpos[joints.qadr[j]] = q[j];
  data.qpos.set([q[29], q[30], q[31], q[35], q[32], q[33], q[34]], info.objQadr);
  S.nativeContacts = result.contacts;
  S.dragPoint = result.point;
  poseNewton(false);
}

// Only pose the artist meshes. No WASM integrator or contact queries on this path.
function poseNewton(initial) {
  mj.mj_kinematics(model, data);
  const geoms = initial ? model.geom_bodyid.keys() : [info.objectGeom, info.goalGeoms[S.primitive]];
  for (const g of geoms) {
    const b = model.geom_bodyid[g];
    const rotation = Array.from(data.xquat.subarray(4 * b, 4 * b + 4));
    const offset = qrot(rotation, model.geom_pos.subarray(3 * g, 3 * g + 3));
    const quat = qmul(rotation, model.geom_quat.subarray(4 * g, 4 * g + 4));
    for (let k = 0; k < 3; k++) {
      data.geom_xpos[3 * g + k] = data.xpos[3 * b + k] + offset[k];
      const axis = qrot(quat, [+(k === 0), +(k === 1), +(k === 2)]);
      for (let row = 0; row < 3; row++) data.geom_xmat[9 * g + 3 * row + k] = axis[row];
    }
  }
}

async function prepareNewton() {
  const trial = prepareTrial;
  prepareTrial = null;
  return newton.reset(trial);
}

// ---------- one control step ----------
async function controlStep() {
  if (S.chain && S.ended) return;
  if (policyOn && policy && fabric && obs && S.step >= S.settle && (S.step - S.settle) % policy.ticks === 0) {
    const forced = self.__actionAt && self.__actionAt(S.step);   // open-loop replay (tools/node_divergence.mjs)
    if (forced) S.lastAction = Float32Array.from(forced);
    else {
      const o = obs.buildObservation(simState(), obs.constants);
      self.__debug = { obs: o, step: S.step };
      const out = await policy.run({ obs: new policy.Tensor("float32", o, [1, 723]), h: new policy.Tensor("float32", S.h, [1, 1024]), c: new policy.Tensor("float32", S.c, [1, 1024]) });
      if (prepareTrial !== null) return;
      S.h = out.h_out.data; S.c = out.c_out.data;
      S.lastAction = Float32Array.from(out.action.data);
    }
    const t = fabric.stepAction(S.lastAction);
    S.targets = t.jointPosTarget; S.velTargets = t.jointVelTarget;
  }
  if (newton) {
    await stepNewton();
    if (prepareTrial !== null) return;
  } else stepBrowserPhysics();
  S.step++;
  S.goalStep++;
  if (spin && S.spinning) {
    if (!S.spinAxis || (spin.axisSteps && S.step % spin.axisSteps === 0)) S.spinAxis = [uni(-1, 1), uni(-1, 1), uni(-1, 1)];
    S.goalQuat = qmul(qaxis(S.spinAxis, spin.speed * CONTROL_DT), S.goalQuat);
    data.mocap_quat.set(S.goalQuat, 0);
    S.goalStep = 0;   // a moving goal is tracked, not reached: no goal timeout
  }
  if (self.__trace) self.__trace.push({ t: S.step * CONTROL_DT, obj: Array.from(data.qpos.subarray(info.objQadr, info.objQadr + 7)),
    action: Array.from(S.lastAction), obs: self.__debug ? Array.from(self.__debug.obs) : null, goal: [...S.goalPos, ...S.goalQuat],
    q: joints.qadr.map(a => data.qpos[a]), contact: self.__traceContacts ? contactForces() : null });
  // Goal gate: max distance between the 8 gate keypoints of object and goal.
  const o = info.objQadr;
  const kp = gateKeypoints(Array.from(data.qpos.subarray(o, o + 3)), Array.from(data.qpos.subarray(o + 3, o + 7)));
  const kg = gateKeypoints(S.goalPos, S.goalQuat);
  S.err = Math.max(...kp.map((p, i) => Math.hypot(p[0] - kg[i][0], p[1] - kg[i][1], p[2] - kg[i][2])));
  S.hold = S.err < TOLERANCE_M ? S.hold + 1 : 0;
  if (S.hold >= HOLD_STEPS) {
    if (spin) S.spinning = true;
    else { S.goals++; S.goalStep = 0; newGoal(true); }
  }
  const [ox, oy, oz] = data.qpos.subarray(o, o + 3);
  const out = oz < OOB.zMin || ox < OOB.x[0] || ox > OOB.x[1] || oy < OOB.y[0] || oy > OOB.y[1];
  S.dropped = autoReset ? S.dropped || out : out;   // without auto-reset the object can be put back
  S.timeout = S.goalStep > S.goalTimeoutSteps;
  if (!autoReset && S.timeout && !S.chain) {
    // Continuous mode: no episode end; a timed-out goal is replaced and the policy keeps going.
    S.lastEnd = "goal timeout, new goal"; S.goalStep = 0; S.hold = 0; newGoal(false);
    return;
  }
  const complete = S.chain && S.goals >= S.chain.length;
  if ((S.dropped || S.timeout || complete) && !S.dragging && !S.ended) {
    S.ended = true;
    S.lastEnd = complete ? "chain complete" : S.dropped ? "object out of bounds" : `goal timeout (${S.goalTimeoutSteps * CONTROL_DT} s)`;
    postMessage({ type: "episode", goals: S.goals, end: S.lastEnd, steps: S.step });
    if (autoReset) reset();
  }
}

// Mouse perturbation (SuperMimic-style): a spring-damper from a point fixed on any body to the cursor target,
// applied at that point with mj_applyFT, so grabbing a link off its centre also applies the matching torque.
// Robot links: the PD/fabric controller resists it; the object: free-body push.
const DRAG_MAX_N = 150;
function applyDrag() {
  const { body, local, target } = S.dragging;
  const bq = Array.from(data.xquat.subarray(4 * body, 4 * body + 4)), bp = data.xpos.subarray(3 * body, 3 * body + 3);
  const r = qrot(bq, local), point = [bp[0] + r[0], bp[1] + r[1], bp[2] + r[2]];
  const vel = new Float64Array(6);
  mj.mj_objectVelocity(model, data, mj.mjtObj.mjOBJ_BODY.value, body, vel, 0);   // [ang, lin] at body origin, world
  const w = vel.subarray(0, 3), v0 = vel.subarray(3, 6);
  const v = [v0[0] + w[1] * r[2] - w[2] * r[1], v0[1] + w[2] * r[0] - w[0] * r[2], v0[2] + w[0] * r[1] - w[1] * r[0]];
  const isObject = body === info.objectBody;
  const mass = isObject ? model.body_mass[body] : 1.0;
  const k = isObject ? 400 * mass : 600, c = isObject ? 2 * Math.sqrt(k * mass) : 40;
  let f = [0, 1, 2].map(i => k * (target[i] - point[i]) - c * v[i]);
  const n = Math.hypot(...f);
  if (n > DRAG_MAX_N) f = f.map(x => x * DRAG_MAX_N / n);
  S.dragForce = f;
  S.dragPoint = point;
  mj.mj_applyFT(model, data, f, [0, 0, 0], point, body, data.qfrc_applied);
}

// ---------- policy (assets/policies/<name>.onnx, all exported by tools/export_policy.py) ----------
let ortModule = null;
let pendingPolicy = null;
// Return the number of web ticks to hold both PD targets. Physics and scoring stay at fixed rates.
export function configureController(controller, name) {
  const newton = name === "newton-u20000" || name === "newton-u4800";
  const ticks = newton ? 2 : 1;
  controller.dt = controller.data.dt * ticks;
  controller.setParams({ armSpeedScale: newton ? 0.5 : controller.data.arm_speed_scale });
  controller.accelLimits.set(controller.data.accel_limits);
  // min(22.5 rad/s², jerk * dt / 2): the exported 60 Hz hand limit is reduced to 18.75.
  if (newton) controller.accelLimits.fill(22.5, 7);
  return ticks;
}
async function loadPolicy(name) {
  const session = await ortModule.InferenceSession.create(`assets/policies/${name}.onnx`, { executionProviders: ["wasm"] });
  // Called at boot or between control ticks, after the previous inference has finished.
  const previous = policy;
  policy = { name, run: feeds => session.run(feeds), release: () => session.release(), Tensor: ortModule.Tensor };
  if (fabric) policy.ticks = configureController(fabric, name);
  if (previous) await previous.release();
}

// ---------- boot ----------
async function boot(headless = false) {
  const backend = new URL(import.meta.url).searchParams.get("backend");
  if (backend === "newton-web") {
    const { loadNewtonWeb } = await import("./js/newton-web.mjs");
    newton = await loadNewtonWeb(qrot);
  } else if (backend === "newton") {
    const { connectNewton } = await import("./js/newton-client.mjs");
    newton = await connectNewton();
  }
  mj = await loadMujoco();
  model = loadModel(mj, await loadScenePack("assets/scene.pack.gz"));
  data = new mj.MjData(model);
  model.opt.timestep = CONTROL_DT / SUBSTEPS;
  const id = (type, name) => mj.mj_name2id(model, mj.mjtObj[type].value, name);
  const jointInfo = await (await fetch("assets/joints.json")).json();
  joints = { qadr: [], vadr: [] };
  for (const j of jointInfo) { const k = id("mjOBJ_JOINT", j.name); joints.qadr.push(model.jnt_qposadr[k]); joints.vadr.push(model.jnt_dofadr[k]); }
  const objJoint = id("mjOBJ_JOINT", "object");
  const bodies = {};
  for (let b = 0; b < model.nbody; b++) bodies[mj.mj_id2name(model, mj.mjtObj.mjOBJ_BODY.value, b)] = b;
  // Contact groups (as the Isaac contact sensors): fingertip DP + elastomer per finger, palm = right_hand_C_MC.
  const contactGroups = { palm: ["right_hand_C_MC"] };
  for (const f of ["index", "middle", "pinky", "ring", "thumb"]) contactGroups[f] = [`right_${f}_DP`, `right_${f}_elastomer`];
  const geomGroupOf = {};
  for (let g = 0; g < model.ngeom; g++) {
    const body = mj.mj_id2name(model, mj.mjtObj.mjOBJ_BODY.value, model.geom_bodyid[g]);
    for (const [k, names] of Object.entries(contactGroups)) if (names.includes(body)) geomGroupOf[g] = k;
  }
  const robotGeoms = [];
  for (let g = 0; g < model.ngeom; g++) if (model.geom_contype[g] & 1 || model.geom_contype[g] & 4) robotGeoms.push(g);
  const actuatorOf = jointInfo.map(j => { const k = id("mjOBJ_JOINT", j.name); for (let a = 0; a < model.nu; a++) if (model.actuator_trnid[2 * a] === k) return a; throw new Error("no actuator " + j.name); });
  const obsConstants = await (await fetch("assets/obs_constants.json")).json();
  const primitives = await (await fetch("assets/primitives.json")).json();
  info = {
    home: jointInfo.map(j => j.home), kd: jointInfo.map(j => j.kd), primitives, bodies, contactGroups, geomGroupOf,
    objQadr: model.jnt_qposadr[objJoint], objVadr: model.jnt_dofadr[objJoint], objectBody: id("mjOBJ_BODY", "object"),
    objectGeoms: primitives.map((p, k) => id("mjOBJ_GEOM", `object_${k}`)), objectGeom: -1,
    goalGeoms: primitives.map((p, k) => id("mjOBJ_GEOM", `goal_${k}`)),
    robotGeoms, actuatorOf, tableGeom: id("mjOBJ_GEOM", "table"),
    nominal: { kp: jointInfo.map(j => j.kp), armature: jointInfo.map(j => j.armature), frictionloss: jointInfo.map(j => j.frictionloss) },
  };
  const missing = [];
  try {
    const ort = await import("./vendor/ort/ort.wasm.min.mjs");
    ort.env.wasm.wasmPaths = new URL("./vendor/ort/", import.meta.url).href;
    ort.env.wasm.numThreads = 1;
    ortModule = ort;
    await loadPolicy(self.DEMO_POLICY || new URLSearchParams(self.location.search).get("policy") || "surface-u13800");
  } catch (e) { missing.push("policy (" + e.message + ")"); }
  try {
    const mod = await import("./js/fabric.js");
    fabric = await mod.RizonSharpaFabric.load("assets/fabric.json");
    if (policy) policy.ticks = configureController(fabric, policy.name);
  } catch (e) { missing.push("fabric (" + e.message + ")"); }
  try {
    const mod = await import("./js/obs.js");
    obs = { buildObservation: mod.buildObservation, sampleDistractor: mod.sampleDistractor, constants: obsConstants };
  } catch (e) { missing.push("observations (" + e.message + ")"); }
  self.__dbg = { mj, model, data, info };   // debugging handle for the Node tools
  reset({ seed: 1, primitive: 0 });
  if (headless) {
    if (missing.length) throw new Error(missing.join(", "));
    return;
  }
  postMessage({ type: "ready", info: { primitives: primitives.map(p => ({ index: p.index, type: p.type, sdf: p.sdf_params })), missing, trials: newton?.trials } });
  loop();
}

let active = true;
let busy = false, wall = performance.now(), sim = 0;
async function loop() {
  // Real-time pacing (x speed), at most 4 control steps per tick so a slow frame does not spiral.
  if (pendingPolicy !== null) {
    const name = pendingPolicy;
    pendingPolicy = null;
    try {
      await loadPolicy(name);
      stats.episodes = stats.goals = stats.best = 0;
      reset({});
    } catch (error) {
      postMessage({type: "error", message: "policy " + name + ": " + error.message});
    }
  }
  if (prepareTrial !== null) {
    try {
      const backend = await prepareNewton();
      if (prepareTrial === null) postMessage({ type: "prepared", backend });
    } catch (error) {
      postMessage({ type: "error", message: error.message });
      return;
    }
    wall = performance.now();
    sim = 0;
  }
  if (!active || (newton && !S.trial) || (S.chain && S.ended)) { setTimeout(loop, 40); return; }
  const now = performance.now();
  sim += Math.min((now - wall) / 1000, 0.1) * speed;
  wall = now;
  if (!busy) {
    busy = true;
    try {
      let n = 0;
      while (active && prepareTrial === null && sim >= CONTROL_DT && n < 4) { await controlStep(); sim -= CONTROL_DT; n++; }
      const t0 = performance.now();
      postMessage({
        type: "frame", xpos: Float64Array.from(data.geom_xpos), xmat: Float64Array.from(data.geom_xmat),
        bxpos: Float64Array.from(data.xpos), bxquat: Float64Array.from(data.xquat),
        contacts: showContacts ? contactArrows() : null,
        contactObs: showContacts ? Object.fromEntries(Object.entries(contactForces()).map(([k, v]) => [k, Math.hypot(...v)])) : null,
        drag: S.dragging && S.dragPoint ? { point: S.dragPoint, target: S.dragging.target, force: S.dragForce } : null,
        hud: { t: S.step * CONTROL_DT, ended: S.ended, spinning: S.spinning, armWork: S.work[0], handWork: S.work[1], goals: S.goals, err: S.err, hold: S.hold, primitive: S.primitive, type: info.primitives[S.primitive].type,
               policy: policyOn && !!(policy && fabric && obs), settling: S.step < S.settle, dropped: !!S.dropped,
               goalPos: S.goalPos, goalQuat: S.goalQuat, ms: performance.now() - t0,
               goalTime: S.goalStep * CONTROL_DT, lastEnd: S.lastEnd, stats, autoReset, policyName: policy && policy.name },
      });
    } catch (e) { postMessage({ type: "error", message: e.stack || String(e) }); return; }
    busy = false;
  }
  setTimeout(loop, 4);
}

self.onmessage = ({ data: msg }) => {
  if (msg.type === "activity") {
    if (active !== msg.active) {
      active = msg.active;
      wall = performance.now();
      sim = 0;
    }
    return;
  }
  if (!model) return;
  if (msg.type === "reset") {
    // The picker applies across automatic, physics and policy resets. Boot's initial pose is transient.
    if ("primitive" in msg) S.fixedPrimitive = msg.primitive;
    if ("kind" in msg) S.fixedKind = msg.kind;
    reset(msg);
  }
  else if (msg.type === "goal") newGoal(false);
  else if (msg.type === "policy") policyOn = msg.on;
  else if (msg.type === "speed") speed = msg.value;
  else if (msg.type === "autoreset") autoReset = msg.on;
  else if (msg.type === "spin") spin = msg.speed ? { speed: msg.speed, axisSteps: Math.round(msg.axisEveryS / CONTROL_DT) } : null;
  else if (msg.type === "arm-speed") fabric.setParams({ armSpeedScale: msg.value });   // multiple of the training arm speed
  else if (msg.type === "contacts") showContacts = msg.on;
  else if (msg.type === "physics") { physics = { ...physics, ...msg }; delete physics.type; reset({}); }
  else if (msg.type === "load-policy") pendingPolicy = msg.name;
  else if (msg.type === "drag") {
    // {body, local: grab point in body frame, target: world point} or {stop: true}
    if (msg.stop) { S.dragging = null; S.dragForce = null; }
    else if (S.dragging && msg.body === undefined) S.dragging.target = msg.target;
    else S.dragging = { body: msg.body, local: msg.local, target: msg.target };
  }
};

// Offline capture advances the same policy and physics one control tick at a time.
// A second MjData computes artist-link poses at the exact post-integration qpos.
export async function createEpisodeRecorder(policyName, physicsSettings) {
  self.DEMO_POLICY = policyName;
  await boot(true);
  physics = physicsSettings;
  autoReset = false;
  const poseData = new mj.MjData(model);
  return {
    goalRange: GOAL_RANGE, primitives: info.primitives, bodies: Object.keys(info.bodies),
    dt: CONTROL_DT, tolerance: TOLERANCE_M, hold: HOLD_STEPS, gateHalf: GATE_HALF,
    close: () => newton?.close(),
    reset: msg => reset(msg),
    state() {
      return [...joints.qadr.map(i => data.qpos[i]), ...data.qpos.subarray(info.objQadr, info.objQadr + 7),
              ...data.qvel, ...S.lastAction, ...S.goalPos, ...S.goalQuat];
    },
    linkPoses() {
      poseData.qpos.set(data.qpos);
      poseData.mocap_pos.set(data.mocap_pos);
      poseData.mocap_quat.set(data.mocap_quat);
      mj.mj_kinematics(model, poseData);
      return [...poseData.xpos, ...poseData.xquat];
    },
    async step() {
      if (S.ended) throw new Error("reset before stepping a finished episode");
      if (prepareTrial !== null) await prepareNewton();
      await controlStep();
      return S.ended ? { end: S.lastEnd, goals: S.goals, steps: S.step } : null;
    },
  };
}

if (!new URL(import.meta.url).searchParams.has("offline")) {
  boot().catch(e => postMessage({ type: "error", message: e.stack || String(e) }));
}
