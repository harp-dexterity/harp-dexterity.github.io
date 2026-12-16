// Closed loop of the four-leg furniture teacher in MuJoCo WASM (one env): scene, task logic, control.
// Task logic follows notes/task_logic_spec.md (the pre-fix image the teacher and its PhysX eval ran: yaw-sensitive
// seat check, tabletop velocity zeroed every substep outside the flip). Control follows the reposing port's worker
// (60 Hz policy, GlobalFabric, 4 x 1/240 s substeps, PD + kd * velocity target) with the furniture differences of
// notes/obs_control_spec.md (arm speed 0.1, world repulsion 0.5, 2-step reset hold).
// Quaternions: xyzw in this file; MuJoCo's wxyz only at the qpos boundary.
import { add, buildObservation, buildSceneTokens, compose, makeConstants, norm, qconj, qrot, scale, sub } from './furn_obs.mjs';
import { forwardKinematics } from './obs.js';

const SUBSTEPS = 4, NUM_LEGS = 4;
const fromMj = (q) => [q[1], q[2], q[3], q[0]];
const toMj = (q) => [q[3], q[0], q[1], q[2]];

export async function createSim({ mj, sceneXml, meshFile, jointInfo, robotConstants, furnConstants, goalTables, fabric, policy, options = {} }) {
  const opt = { handFriction: 1.2, threadFriction: 0.5, tableFriction: 1.0, clampTabletop: true, armSpeedScale: 0.1,
    worldRepulsionScale: 0.5, legMass: 0.055, ...options };
  mj.FS.mkdirTree('/sim/meshes');
  mj.FS.writeFile('/sim/scene.xml', sceneXml);
  for (const f of new Set([...sceneXml.matchAll(/file="([^"]+)"/g)].map((m) => m[1]))) mj.FS.writeFile('/sim/meshes/' + f, meshFile(f));
  const model = mj.MjModel.mj_loadXML('/sim/scene.xml'), data = new mj.MjData(model);
  const id = (type, name) => { const k = mj.mj_name2id(model, mj.mjtObj[type].value, name); if (k < 0) throw new Error('no ' + name); return k; };
  const qadr = [], vadr = [];
  for (const j of jointInfo) { const k = id('mjOBJ_JOINT', j.name); qadr.push(model.jnt_qposadr[k]); vadr.push(model.jnt_dofadr[k]); }
  const free = (name) => { const k = id('mjOBJ_JOINT', name); return { q: model.jnt_qposadr[k], v: model.jnt_dofadr[k], body: id('mjOBJ_BODY', name) }; };
  const legs = [0, 1, 2, 3].map((p) => free('leg' + p)), board = free('board');
  const bodyName = (b) => mj.mj_id2name(model, mj.mjtObj.mjOBJ_BODY.value, b);
  const groups = { palm: ['right_hand_C_MC'] };
  for (const f of ['index', 'middle', 'pinky', 'ring', 'thumb']) groups[f] = [`right_${f}_DP`, `right_${f}_elastomer`];
  const geomGroup = new Array(model.ngeom).fill(null), geomLeg = new Int32Array(model.ngeom).fill(-1);
  for (let g = 0; g < model.ngeom; g++) {
    const b = model.geom_bodyid[g], name = bodyName(b);
    for (const [k, names] of Object.entries(groups)) if (names.includes(name)) geomGroup[g] = k;
    legs.forEach((leg, p) => { if (leg.body === b) geomLeg[g] = p; });
    if (geomLeg[g] >= 0) model.geom_friction[3 * g] = opt.handFriction;
    if (b === board.body) model.geom_friction[3 * g] = opt.threadFriction;
  }
  model.geom_friction[3 * id('mjOBJ_GEOM', 'table')] = opt.tableFriction;
  for (const leg of legs) {   // leg mass, authored inertia scaled alike
    const s = opt.legMass / model.body_mass[leg.body];
    model.body_mass[leg.body] *= s;
    for (let a = 0; a < 3; a++) model.body_inertia[3 * leg.body + a] *= s;
  }
  if (opt.boardMass) {
    const s = opt.boardMass / model.body_mass[board.body];
    model.body_mass[board.body] *= s;
    for (let a = 0; a < 3; a++) model.body_inertia[3 * board.body + a] *= s;
  }
  mj.mj_setConst(model, data);
  fabric.setParams({ armSpeedScale: opt.armSpeedScale });
  fabric.worldRepulsionScale = opt.worldRepulsionScale;
  const C = makeConstants(robotConstants, furnConstants, goalTables);
  const kd = jointInfo.map((j) => j.kd), home = jointInfo.map((j) => j.home);
  const kpOff = goalTables.leg_keypoints_scaled_4, sockets = goalTables.socket_tables, seatRows = goalTables.seat_final_rows;
  const flipTables = goalTables.flip_goal_tables, flipRise = goalTables.flip_rise_m;
  let S = null, rng = Math.random;

  const pose = (f) => ({ pos: Array.from(data.qpos.subarray(f.q, f.q + 3)), quat: fromMj(data.qpos.subarray(f.q + 3, f.q + 7)) });
  const linVel = (f) => Array.from(data.qvel.subarray(f.v, f.v + 3));
  const keyErr = (a, b) => Math.max(...kpOff.map((o) => norm(sub(add(a.pos, qrot(a.quat, o)), add(b.pos, qrot(b.quat, o))))));
  const jointPos = () => qadr.map((a) => data.qpos[a]);
  function palmOf(q) {
    const fk = forwardKinematics(robotConstants, q);
    return add(fk[robotConstants.palm_link].p, qrot(fk[robotConstants.palm_link].q, robotConstants.palm_offset));
  }

  function contactForces(legSet) {
    // Net normal force on each finger group / the palm from the given legs (reposing worker's method: efc_force).
    const out = Object.fromEntries(Object.keys(groups).map((k) => [k, [0, 0, 0]]));
    const contacts = data.contact, efc = data.efc_force;
    let maxPen = 0;
    for (let i = 0; i < data.ncon; i++) {
      const c = contacts.get(i);
      const g1 = c.geom1, g2 = c.geom2, n = Array.from(c.frame).slice(0, 3), adr = c.efc_address, dist = c.dist;
      c.delete();
      if (-dist > maxPen) maxPen = -dist;
      let robotGeom, sign;
      if (geomLeg[g1] >= 0 && legSet.includes(geomLeg[g1])) { robotGeom = g2; sign = 1; }
      else if (geomLeg[g2] >= 0 && legSet.includes(geomLeg[g2])) { robotGeom = g1; sign = -1; }
      else continue;
      const group = geomGroup[robotGeom];
      if (!group || adr < 0) continue;
      for (let k = 0; k < 3; k++) out[group][k] += sign * efc[adr] * n[k];
    }
    contacts.delete();
    S.maxPenetration = Math.max(S.maxPenetration, maxPen);
    return out;
  }

  function reset(start, seed) {
    // start: {board: [x,y,z,qx,qy,qz,qw], legs: 4 x [pos3, quat4 xyzw, linvel3, angvel3 (world)]} (notes/start_states.json)
    let s = Math.imul((seed | 0) ^ 0x9E3779B9, 0x85EBCA6B) | 0;   // scramble: consecutive seeds must not give the same first draws
    rng = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const shuffle = (n) => Array.from({ length: n }, (_, i) => [rng(), i]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    for (let i = 0; i < 8; i++) rng();
    mj.mj_resetData(model, data);
    for (let j = 0; j < 29; j++) { data.qpos[qadr[j]] = home[j]; data.ctrl[j] = home[j]; }
    data.qpos.set([...start.board.slice(0, 3), ...toMj(start.board.slice(3, 7))], board.q);
    start.legs.forEach((row, p) => {
      const q = row.slice(3, 7);
      data.qpos.set([...row.slice(0, 3), ...toMj(q)], legs[p].q);
      data.qvel.set([...row.slice(7, 10), ...qrot(qconj(q), row.slice(10, 13))], legs[p].v);   // free joint: angular velocity in body frame
    });
    mj.mj_forward(model, data);
    fabric.reset(Float64Array.from(home));
    const order = shuffle(NUM_LEGS);
    const b = pose(board);
    S = {
      step: 0, order, orderPos: 0, active: order[0], completed: [false, false, false, false], seated: [false, false, false, false],
      goalIndex: 0, nearSteps: 0, goalStep: 0, settleRemaining: 2, hold: true,
      releasing: false, releaseSteps: 0, retreatPoint: null,
      flip: false, flipAxis: 0, anchor: null, flipRestZ: b.pos[2], flipRegionSteps: 0, touchdownPalm: null, landed: false,
      retracting: false, retractPoint: null, retractSteps: 0, palmPrev: null, flipTick: 0,
      resetBoard: [...start.board.slice(0, 3), ...toMj(start.board.slice(3, 7))],
      h: new Float32Array(1024), c: new Float32Array(1024), lastAction: new Float32Array(29),
      targets: Float64Array.from(home), velTargets: new Float64Array(29), fabricQd: new Float64Array(29), fabricQdd: new Float64Array(29),
      permutation: shuffle(12), ended: null, maxPenetration: 0, reseats: 0, legSteps: [], events: [],
      // what the next observation shows (stale by one step on hand-offs, as in training)
      object: pose(legs[order[0]]), objFlip: false, objLeg: order[0], goal: compose(b, sockets[order[0]][0]), prevObjZ: null,
    };
    S.prevObjZ = S.object.pos[2];
    S.legStart = 0;
  }

  async function step() {
    if (S.ended) throw new Error('episode ended: ' + S.ended);
    // ---- policy on the observation built after the previous step ----
    const q0 = jointPos(), boardNow = pose(board);
    const state = {
      jointPos: q0, jointVel: vadr.map((a) => data.qvel[a]), lastAction: S.lastAction, fabricQ: S.targets, fabricQd: S.fabricQd, fabricQdd: S.fabricQdd,
      contactForces: contactForces(S.objFlip ? [0, 1, 2, 3] : [S.objLeg]), object: S.object, flip: S.objFlip, goal: S.goal, board: boardNow,
    };
    const { obs, palm, palmQuat } = buildObservation(state, C);
    const bodies = [...legs, board].map((f) => ({ ...pose(f), vel: linVel(f) }));
    const { scene, mask } = buildSceneTokens({ bodies, target: S.flip ? 4 : S.active, completed: S.completed, flip: S.flip, object: S.object,
      goal: S.goal, palm, palmQuat, permutation: S.permutation }, C);
    const out = await policy(obs, scene, mask, S.h, S.c);
    S.h = out.h; S.c = out.c; S.lastAction = out.action;
    S.debug = { obs, scene, mask };
    // ---- control: reset hold keeps the home targets and a frozen fabric ----
    if (!S.hold) {
      const t = fabric.stepAction(S.lastAction);
      S.targets = t.jointPosTarget; S.velTargets = t.jointVelTarget; S.fabricQd = t.qd; S.fabricQdd = t.qdd;
    }
    for (let j = 0; j < 29; j++) data.ctrl[j] = S.targets[j];
    for (let k = 0; k < SUBSTEPS; k++) {
      data.qfrc_applied.fill(0);
      for (let j = 0; j < 29; j++) data.qfrc_applied[vadr[j]] = kd[j] * S.velTargets[j];
      if (S.hold) data.qpos.set(S.resetBoard, board.q);
      if (S.hold || (opt.clampTabletop && !S.flip)) for (let a = 0; a < 6; a++) data.qvel[board.v + a] = 0;
      if (opt.onSubstep) opt.onSubstep();   // visitor pushes (live page)
      mj.mj_step(model, data);
    }
    S.step++;
    for (let i = 0; i < model.nq; i++) if (!Number.isFinite(data.qpos[i])) { S.ended = 'simulation diverged'; return S.ended; }
    // ---- task logic on post-physics poses (spec section 1.4) ----
    const b = pose(board), legPose = legs.map(pose), palmNow = palmOf(jointPos());
    const flipWas = S.flip, activeWas = S.active;
    const object = flipWas ? b : legPose[activeWas];                                    // (a)
    const parent = flipWas ? S.anchor : b;                                              // (b)
    const table = flipWas ? [flipTables[S.flipAxis]] : sockets[activeWas];
    const rewardGoal = compose(parent, table[Math.min(S.goalIndex, table.length - 1)]);
    const settling = S.settleRemaining > 0;                                             // (c) quarantine
    if (settling) S.settleRemaining--;
    S.hold = S.settleRemaining > 0;
    for (let p = 0; p < NUM_LEGS; p++) {                                                // seat check (yaw-sensitive)
      const target = compose(b, seatRows[p]);
      S.seated[p] = keyErr(legPose[p], target) <= 0.01 && Math.abs(target.pos[2] - legPose[p].pos[2]) < 0.004;
    }
    const err = flipWas ? Infinity : keyErr(object, rewardGoal);
    const window = Math.abs(rewardGoal.pos[2] - object.pos[2]) < 0.004;
    const descending = object.pos[2] < S.prevObjZ;
    S.prevObjZ = object.pos[2];
    const final = S.goalIndex === 8, gate = !S.releasing && !flipWas;
    const near = err <= 0.01 && window && (final || descending) && !settling && gate;
    S.nearSteps = near ? S.nearSteps + 1 : (final ? S.nearSteps : 0);
    const hit = S.nearSteps >= (final ? 30 : 1) && !settling && gate;
    let partComplete = false;
    if (hit) {
      partComplete = final;
      S.goalIndex = Math.min(S.goalIndex + 1, 8); S.nearSteps = 0; S.goalStep = 0;
    } else if (!settling) {
      if (!flipWas || (S.flipTick++ % 2 === 0)) S.goalStep++;
    }
    let timeout = S.goalStep >= 600 && !hit;
    S.err = err;
    if (partComplete) {
      S.completed[activeWas] = true;
      S.legSteps.push(S.step - S.legStart);
      S.releasing = true; S.releaseSteps = 0;
      S.retreatPoint = add(palmNow, scale(qrot(b.quat, [0, 0, 1]), 0.02));
      S.events.push([S.step, 'seated leg ' + activeWas]);
    }
    if (S.releasing) {
      S.releaseSteps++;
      const reached = norm(sub(palmNow, S.retreatPoint)) < 0.015;
      if (reached || S.releaseSteps >= 60) {
        S.releasing = false;
        S.legStart = S.step;
        if (!S.completed.every(Boolean)) {
          S.orderPos++; S.active = S.order[S.orderPos]; S.goalIndex = 0; S.goalStep = 0; S.nearSteps = 0;
        } else if (S.seated.every(Boolean)) {
          S.flip = true; S.goalIndex = 0; S.goalStep = 0; S.flipTick = 0;
          const xw = qrot(b.quat, [1, 0, 0]), yaw = Math.atan2(xw[1], xw[0]);
          S.anchor = { pos: [b.pos[0], b.pos[1], S.flipRestZ], quat: [0, 0, Math.sin(yaw / 2), Math.cos(yaw / 2)] };
          S.flipAxis = ((Math.round((Math.PI / 2 - yaw) / (Math.PI / 2)) % 4) + 4) % 4;
          S.events.push([S.step, 'flip entry']);
        } else {
          const leg = S.seated.findIndex((v) => !v);
          S.completed[leg] = false; S.order[S.orderPos] = leg; S.active = leg; S.goalIndex = 8; S.goalStep = 0; S.nearSteps = 0;
          S.reseats++;
          S.events.push([S.step, 'reseat leg ' + leg]);
        }
        timeout = false;
      }
    }
    let success = false;
    if (flipWas) {                                                                      // landing and retract
      const R = (v) => qrot(qconj(b.quat), v);
      const attached = legPose.every((lp, p) => { const d = sub(R(sub(lp.pos, b.pos)), seatRows[p].slice(0, 3)); return Math.abs(d[2]) <= 0.015 && Math.hypot(d[0], d[1]) <= 0.02; });
      const upZ = qrot(b.quat, [0, 0, 1])[2];
      const inside = attached && upZ <= -0.9 && Math.abs(b.pos[2] - S.flipRestZ - flipRise) <= 0.01
        && norm(linVel(board)) <= 0.15 && norm(Array.from(data.qvel.subarray(board.v + 3, board.v + 6))) <= 1.5;
      S.flipRegionSteps = inside ? S.flipRegionSteps + 1 : 0;
      S.flipUpZ = upZ;
      if (S.flipRegionSteps === 1) S.touchdownPalm = palmNow;
      if (S.retracting) {
        const held = inside && norm(sub(palmNow, S.retractPoint)) <= 0.025 && norm(sub(palmNow, S.palmPrev)) * 60 <= 0.05;
        S.diag = { dPalm: sub(palmNow, S.retractPoint), inside, attached, upZ, dz: b.pos[2] - S.flipRestZ - flipRise, retractErr: norm(sub(palmNow, S.retractPoint)), palmSpeed: norm(sub(palmNow, S.palmPrev)) * 60 };
        S.retractSteps = held ? S.retractSteps + 1 : 0;
        success = S.retractSteps >= 30;
      } else if (S.flipRegionSteps >= 30) {
        S.landed = true; S.retracting = true; S.retractPoint = add(S.touchdownPalm, [0, 0, 0.075]); S.goalStep = 0;
        S.events.push([S.step, 'landed']);
        timeout = false;
      }
    }
    S.palmPrev = palmNow;
    // ---- next observation: object of (a), goal with the new index but the parent/table of (b) ----
    S.object = object; S.objFlip = flipWas; S.objLeg = activeWas;
    S.goal = compose(parent, table[Math.min(S.goalIndex, table.length - 1)]);
    if (!settling) {
      if (success) S.ended = 'full success';
      else if (object.pos[2] < 0.1) S.ended = 'out of bounds';
      else if (timeout) S.ended = 'goal timeout';
    }
    return S.ended;
  }

  const summary = () => ({
    end: S.ended, steps: S.step, order: S.order, legsCompleted: S.completed.filter(Boolean).length,
    legsSeatedAtEnd: S.seated.filter((v, p) => v && S.completed[p]).length, goalIndex: S.goalIndex, active: S.active,
    assembled: S.flip, landed: S.landed, fullSuccess: S.ended === 'full success', reseats: S.reseats, legSteps: S.legSteps,
    maxPenetrationMm: +(1e3 * S.maxPenetration).toFixed(2), lastErrMm: Number.isFinite(S.err) ? +(1e3 * S.err).toFixed(1) : null,
    flipUpZ: S.flipUpZ ?? null, events: S.events,
  });
  return { reset, step, summary, state: () => S, model, data, pose, legs, board, jointPos };
}
