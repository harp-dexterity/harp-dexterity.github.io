// 723-D policy observation for the HARP Rizon4s-Sharpa AcquisitionPrecisionChain policy.
// Port of the dextrah tensor-graph nodes that feed `policy_obs` (see notes/obs_port.md).
// Constants: site/assets/obs_constants.json (tools/export_obs_constants.py).
//
// Frames: everything is expressed in the env frame = robot base frame (base at origin,
// identity rotation). Policy-side quaternions are xyzw (Isaac Lab 3.0); the state passes wxyz.
// Noise: the demo is noise-free, so the "_noisy" terms are computed from clean inputs.

/**
 * @typedef {[number, number, number]} Vec3
 * @typedef {[number, number, number, number]} QuatWxyz
 *
 * @typedef {Object} ContactForces  Net NORMAL contact force (N, world frame) that the object
 *   exerts on the robot bodies, summed over all contacts with the object only:
 *   palm = right_hand_C_MC; finger f = right_<f>_DP + right_<f>_elastomer.
 * @property {Vec3} palm
 * @property {Vec3} index
 * @property {Vec3} middle
 * @property {Vec3} ring
 * @property {Vec3} pinky
 * @property {Vec3} thumb
 *
 * @typedef {Object} Distractor  Observation-only second cloud (receptive_pc_obs), fixed per episode.
 * @property {number} primitive  catalog index (0..56), different from the object's
 * @property {number} x          offset from table center, |x| <= 0.2875 m
 * @property {number} y          offset from table center, |y| <= 0.53 m
 * @property {number} yaw        rad, [-pi, pi]
 *
 * @typedef {Object} ObsState
 * @property {ArrayLike<number>} jointPos   29 measured joint positions (rad), PROFILE order
 * @property {Vec3} objectPos               object root position (m)
 * @property {QuatWxyz} objectQuat          object root orientation
 * @property {Vec3} goalPos                 current goal position (m)
 * @property {QuatWxyz} goalQuat            current goal orientation
 * @property {number} primitive             object catalog index (0..56)
 * @property {ArrayLike<number>} lastAction 29 previous policy action as sent to the env
 *                                          (clipped to [-1,1]); zeros on the first step of an episode
 * @property {ArrayLike<number>} fabricQ    29 fabric position state (profile order) after the last
 *                                          fabric step (fabric qd/qdd are observed x 0, not needed)
 * @property {ContactForces} contactForces
 * @property {Distractor} distractor
 * @property {ArrayLike<number>} [jointPosObs]  optional observed (noisy) joint positions;
 *                                              defaults to jointPos. Only for verification.
 * @property {Vec3} [objectPosObs]              optional observed object position (default objectPos)
 * @property {QuatWxyz} [objectQuatObs]         optional observed object quat (default objectQuat)
 */

const FINGERS_CONTACT = ['index', 'middle', 'pinky', 'ring', 'thumb'];
const EPS = 1e-8;

// ---------- small vector / quaternion helpers (quaternions xyzw internally) ----------
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const norm = (a) => Math.sqrt(dot(a, a));
const normalize = (a) => { const l = norm(a); return l > 0 ? scale(a, 1 / l) : [0, 0, 0]; };
const toXyzw = (q) => [q[1], q[2], q[3], q[0]];

function qmul(a, b) {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
}

// Isaac Lab quat_apply / dextrah quat_rotate (exact formula, also for non-unit quats).
function isaacApply(q, v) {
  const xyz = [q[0], q[1], q[2]];
  const t = scale(cross(xyz, v), 2);
  return add(add(v, scale(t, q[3])), cross(xyz, t));
}

// Warp quat_rotate / quat_rotate_inv (exact formula, also for non-unit quats).
function warpRotate(q, v, inverse = false) {
  const xyz = [q[0], q[1], q[2]];
  const c = 2 * q[3] * q[3] - 1;
  const d = 2 * dot(xyz, v);
  const w2 = (inverse ? -2 : 2) * q[3];
  const cr = cross(xyz, v);
  return [v[0] * c + xyz[0] * d + cr[0] * w2, v[1] * c + xyz[1] * d + cr[1] * w2, v[2] * c + xyz[2] * d + cr[2] * w2];
}

// ---------- forward kinematics (fabrics-sim convention: X_c = X_p * X_origin * Rot(axis, q)) ----------
/** @returns {Object<string, {p: Vec3, q: number[]}>} link poses in base frame, quats xyzw */
export function forwardKinematics(constants, jointPos) {
  const poses = { [constants.fk_root]: { p: [0, 0, 0], q: [0, 0, 0, 1] } };
  for (const j of constants.fk_joints) {
    const parent = poses[j.parent];
    let q = qmul(parent.q, j.quat_xyzw);
    if (j.q_index >= 0) {
      const h = 0.5 * jointPos[j.q_index], s = Math.sin(h);
      q = qmul(q, [j.axis[0] * s, j.axis[1] * s, j.axis[2] * s, Math.cos(h)]);
    }
    poses[j.child] = { p: add(parent.p, warpRotate(parent.q, j.pos)), q };
  }
  return poses;
}

const anchor = (pose, offset) => add(pose.p, warpRotate(pose.q, offset));

// ---------- analytic primitive SDF (dextrah primitive_surface_distance.py) ----------
function radialPoint(p, r, z) {
  const rxy = Math.hypot(p[0], p[1]);
  if (r <= EPS) return [0, 0, z];
  if (rxy > EPS) return [p[0] * r / rxy, p[1] * r / rxy, z];
  return [r, 0, z];
}

function closestOnSegment2(pt, a, b) {
  const s = [b[0] - a[0], b[1] - a[1]];
  const t = Math.min(1, Math.max(0, ((pt[0] - a[0]) * s[0] + (pt[1] - a[1]) * s[1]) / (s[0] * s[0] + s[1] * s[1])));
  return [a[0] + t * s[0], a[1] + t * s[1]];
}

/** @returns {[Vec3, number]} closest surface point (local) and signed distance */
function primitiveSurface(p, code, prm) {
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  if (code === 0) { // cuboid, prm = half extents
    const c = [clamp(p[0], -prm[0], prm[0]), clamp(p[1], -prm[1], prm[1]), clamp(p[2], -prm[2], prm[2])];
    if (Math.abs(p[0]) > prm[0] || Math.abs(p[1]) > prm[1] || Math.abs(p[2]) > prm[2]) return [c, norm(sub(p, c))];
    const m = [prm[0] - Math.abs(p[0]), prm[1] - Math.abs(p[1]), prm[2] - Math.abs(p[2])];
    const axis = (m[0] <= m[1] && m[0] <= m[2]) ? 0 : (m[1] <= m[2] ? 1 : 2);
    const out = [p[0], p[1], p[2]];
    out[axis] = p[axis] < 0 ? -prm[axis] : prm[axis];
    return [out, -m[axis]];
  }
  if (code === 1) { // sphere
    const l = norm(p);
    return [l > EPS ? scale(p, prm[0] / l) : [prm[0], 0, 0], l - prm[0]];
  }
  if (code === 3) { // capsule, prm = (radius, half_height)
    const center = [0, 0, clamp(p[2], -prm[1], prm[1])];
    const off = sub(p, center), l = norm(off);
    return [l > EPS ? add(center, scale(off, prm[0] / l)) : add(center, [prm[0], 0, 0]), l - prm[0]];
  }
  if (code === 2) { // cylinder
    const [r, hh] = prm, rd = Math.hypot(p[0], p[1]);
    const side = radialPoint(p, r, clamp(p[2], -hh, hh));
    const cap = radialPoint(p, Math.min(rd, r), p[2] < 0 ? -hh : hh);
    const ds = dot(sub(p, side), sub(p, side)), dc = dot(sub(p, cap), sub(p, cap));
    const [c, d2] = dc < ds ? [cap, dc] : [side, ds];
    const inside = rd <= r && Math.abs(p[2]) <= hh;
    return [c, inside ? -Math.sqrt(d2) : Math.sqrt(d2)];
  }
  // cone (code 4), apex at +half_height, base at -half_height
  const [r, hh] = prm, rd = Math.hypot(p[0], p[1]), p2 = [rd, p[2]];
  const side = closestOnSegment2(p2, [0, hh], [r, -hh]);
  const base = closestOnSegment2(p2, [0, -hh], [r, -hh]);
  const ds = (p2[0] - side[0]) ** 2 + (p2[1] - side[1]) ** 2, db = (p2[0] - base[0]) ** 2 + (p2[1] - base[1]) ** 2;
  const [c2, d2] = db < ds ? [base, db] : [side, ds];
  const inside = p[2] >= -hh && p[2] <= hh && rd <= r * (hh - p[2]) / (2 * hh);
  return [radialPoint(p, c2[0], c2[1]), inside ? -Math.sqrt(d2) : Math.sqrt(d2)];
}

function primitiveNormal(p, closest, dist, code, prm) {
  if (Math.abs(dist) > EPS) return normalize(scale(sub(p, closest), 1 / dist));
  if (code === 1) return normalize(closest);
  if (code === 3) return normalize(sub(closest, [0, 0, Math.min(prm[1], Math.max(-prm[1], closest[2]))]));
  if (code === 0) {
    const m = [prm[0] - Math.abs(closest[0]), prm[1] - Math.abs(closest[1]), prm[2] - Math.abs(closest[2])];
    let axis = 0;
    if (m[1] < m[axis]) axis = 1;
    if (m[2] < m[axis]) axis = 2;
    const n = [0, 0, 0];
    n[axis] = closest[axis] < 0 ? -1 : 1;
    return n;
  }
  const radial = Math.hypot(closest[0], closest[1]);
  if (code === 2) {
    if (Math.abs(radial - prm[0]) <= Math.abs(Math.abs(closest[2]) - prm[1])) return [closest[0] / radial, closest[1] / radial, 0];
    return [0, 0, closest[2] < 0 ? -1 : 1];
  }
  if (Math.abs(closest[2] + prm[1]) <= EPS && radial < prm[0] - EPS) return [0, 0, -1];
  if (radial <= EPS) return [0, 0, 1];
  return normalize([closest[0] / radial, closest[1] / radial, prm[0] / (2 * prm[1])]);
}

// ---------- distractor ----------
/** Sample a training-distribution distractor (DistractorPointcloudNode.reset). */
export function sampleDistractor(constants, objectPrimitive, rand = Math.random) {
  const n = constants.primitives.length;
  const primitive = (objectPrimitive + 1 + Math.floor(rand() * (n - 1))) % n;
  const hx = 0.5 * constants.table_size[0] - constants.table_edge_margin;
  const hy = 0.5 * constants.table_size[1] - constants.table_edge_margin;
  return { primitive, x: (2 * rand() - 1) * hx, y: (2 * rand() - 1) * hy, yaw: (2 * rand() - 1) * Math.PI };
}

// ---------- observation ----------
/**
 * @param {ObsState} state
 * @param {Object} constants  parsed obs_constants.json
 * @returns {Float32Array} 723-D raw observation (normalization happens inside the policy)
 */
export function buildObservation(state, constants) {
  const obs = new Float32Array(constants.obs_dim);
  let k = 0;
  const put = (values) => { for (const v of values) obs[k++] = v; };

  const qObs = state.jointPosObs ?? state.jointPos;
  const objPos = state.objectPos, objQ = toXyzw(state.objectQuat);
  const objPosObs = state.objectPosObs ?? objPos;
  const objQObs = toXyzw(state.objectQuatObs ?? state.objectQuat);
  const goalQ = toXyzw(state.goalQuat);
  const prim = constants.primitives[state.primitive];
  const fk = forwardKinematics(constants, qObs);

  // proprio_noisy (94): joint pos, joint vel * annealing(=0), primary FK pos, FK vel * annealing(=0)
  put(qObs);
  k += 29;
  for (const link of constants.proprio_fk_links) put(fk[link].p);
  k += 18;
  put(objPosObs);                                   // object_pos_noisy
  put(objQObs);                                     // object_rot_noisy (xyzw)
  put(state.goalPos);                               // object_goal
  put([constants.multi_object_idx_onehot]);         // multi_object_idx_onehot
  put([constants.object_scale]);                    // object_scale
  put(state.lastAction);                            // last_actions
  put(state.fabricQ);                               // fabric_q_for_obs
  k += 58;                                          // fabric_qd/qdd_for_obs x annealing(=0)
  for (const f of FINGERS_CONTACT) put(state.contactForces[f]);  // contact_forces_obs
  put(state.contactForces.palm);                    // contact_force_palm
  put(goalQ);                                       // object_goal_quat (xyzw)

  // pc_obs: CLEAN object pose applied to the primitive's local cloud
  const pc = prim.pc_local;
  for (let i = 0; i < pc.length; i += 3) put(add(isaacApply(objQ, [pc[i], pc[i + 1], pc[i + 2]]), objPos));

  // receptive_pc_obs: donor primitive's cloud, yawed and resting on the table top
  const d = state.distractor, dpc = constants.primitives[d.primitive].pc_local;
  let minZ = Infinity;
  for (let i = 2; i < dpc.length; i += 3) minZ = Math.min(minZ, dpc[i]);
  const tc = constants.table_center;
  const dPos = [tc[0] + d.x, tc[1] + d.y, tc[2] + 0.5 * constants.table_size[2] - minZ];
  const yawQ = [0, 0, Math.sin(0.5 * d.yaw), Math.cos(0.5 * d.yaw)];
  for (let i = 0; i < dpc.length; i += 3) put(add(isaacApply(yawQ, [dpc[i], dpc[i + 1], dpc[i + 2]]), dPos));

  // palm anchor (link7 + offset) and its quaternion
  const palm = anchor(fk[constants.palm_link], constants.palm_offset);
  const palmQ = fk[constants.palm_link].q;
  put(palm);                                        // palm_pos
  put(palmQ);                                       // palm_quat_env_xyzw
  for (const link of constants.dp_links) put(sub(anchor(fk[link], constants.dp_offset), palm)); // fingertip_pos_rel_palm

  // keypoints (observed object pose and goal pose), relative to palm / goal keypoints
  const kps = constants.keypoint_offsets;
  const objKp = kps.map((o) => add(isaacApply(objQObs, o), objPosObs));
  const goalKp = kps.map((o) => add(isaacApply(goalQ, o), state.goalPos));
  for (const p of objKp) put(sub(p, palm));         // keypoints_rel_palm
  objKp.forEach((p, i) => put(sub(p, goalKp[i])));  // observed_keypoints_rel_goal

  // normalized_pd_error
  for (let i = 0; i < 29; i++) {
    obs[k++] = 2 * (state.fabricQ[i] - qObs[i]) / (constants.joint_upper[i] - constants.joint_lower[i]);
  }

  // fingertip surface distances / palm-frame normals at the elastomer centers (thumb..pinky)
  const normals = [];
  constants.tip_links.forEach((link, i) => {
    const query = anchor(fk[link], constants.elastomer_offsets[i]);
    const local = warpRotate(objQObs, sub(query, objPosObs), true);
    const [closest, dist] = primitiveSurface(local, prim.code, prim.sdf_params);
    const n = primitiveNormal(local, closest, dist, prim.code, prim.sdf_params);
    obs[k++] = dist;
    normals.push(warpRotate(palmQ, warpRotate(objQObs, n), true));
  });
  for (const n of normals) put(n);

  if (k !== constants.obs_dim) throw new Error(`observation packed ${k} values, expected ${constants.obs_dim}`);
  const clip = constants.raw_obs_clip;
  for (let i = 0; i < obs.length; i++) obs[i] = Math.min(clip, Math.max(-clip, obs[i]));
  return obs;
}
