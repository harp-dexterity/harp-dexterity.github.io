// Policy inputs of the HARP nine-peg FMB teacher (fmb9 u4000), from obs_fmb.js: the 723-D observation and the
// reader-A scene tokens. pc_obs is the ACTIVE peg's cloud (state.activePart), receptive_pc_obs the board571 cloud at
// the live board pose, the fingertip-surface terms query the active peg's frozen mesh, and buildSceneTokens ports
// MultipartSceneTokenNode. Constants: site/assets/obs_constants_fmb9.json.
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
 * @typedef {Object} ObsState
 * @property {ArrayLike<number>} jointPos   29 measured joint positions (rad), PROFILE order
 * @property {Vec3} objectPos               object root position (m)
 * @property {QuatWxyz} objectQuat          object root orientation
 * @property {Vec3} goalPos                 current goal position (m)
 * @property {QuatWxyz} goalQuat            current goal orientation
 * @property {Vec3} boardPos                board position (m)
 * @property {QuatWxyz} boardQuat           board orientation
 * @property {ArrayLike<number>} lastAction 29 previous policy action as sent to the env
 *                                          (clipped to [-1,1]); zeros on the first step of an episode
 * @property {ArrayLike<number>} fabricQ    29 fabric position state (profile order) after the last
 *                                          fabric step (fabric qd/qdd are observed x 0, not needed)
 * @property {ContactForces} contactForces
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

/** palm_pos (link7 anchor) for joint positions q (profile order). */
export const palmPosition = (constants, q) => anchor(forwardKinematics(constants, q)[constants.palm_link], constants.palm_offset);

// ---------- observation ----------
/**
 * @param {ObsState} state
 * @param {Object} constants  parsed obs_constants.json
 * @param {Object} [aux]     filled with the palm pose and observed object pose (xyzw) for buildSceneTokens
 * @returns {Float32Array} 723-D raw observation (normalization happens inside the policy)
 */
export function buildObservation(state, constants, aux = {}) {
  const obs = new Float32Array(constants.obs_dim);
  let k = 0;
  const put = (values) => { for (const v of values) obs[k++] = v; };

  const qObs = state.jointPosObs ?? state.jointPos;
  const objPos = state.objectPos, objQ = toXyzw(state.objectQuat);
  const objPosObs = state.objectPosObs ?? objPos;
  const objQObs = toXyzw(state.objectQuatObs ?? state.objectQuat);
  const goalQ = toXyzw(state.goalQuat);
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

  // pc_obs: CLEAN object pose applied to the peg's local cloud
  const pc = constants.peg_pc_local[state.activePart];
  for (let i = 0; i < pc.length; i += 3) put(add(isaacApply(objQ, [pc[i], pc[i + 1], pc[i + 2]]), objPos));

  // receptive_pc_obs: the board's local cloud at the (clean) board pose
  const bpc = constants.board_pc_local, boardQ = toXyzw(state.boardQuat);
  for (let i = 0; i < bpc.length; i += 3) put(add(isaacApply(boardQ, [bpc[i], bpc[i + 1], bpc[i + 2]]), state.boardPos));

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

  // fingertip surface distances / palm-frame normals at the elastomer centers (thumb..pinky), against the active
  // peg's frozen mesh (mesh_surface_observations kernel: Warp rotations with the unnormalized observed quaternion)
  const mesh = pegMesh(constants, state.activePart), normals = [];
  constants.tip_links.forEach((link, i) => {
    const query = anchor(fk[link], constants.elastomer_offsets[i]);
    const local = warpRotate(objQObs, sub(query, objPosObs), true);
    const { distance, normal } = meshSurface(mesh, local);
    obs[k++] = distance;
    normals.push(warpRotate(palmQ, warpRotate(objQObs, normal), true));
  });
  for (const n of normals) put(n);
  Object.assign(aux, { palm, palmQ, objPosObs, objQObs, goalQ });

  if (k !== constants.obs_dim) throw new Error(`observation packed ${k} values, expected ${constants.obs_dim}`);
  const clip = constants.raw_obs_clip;
  for (let i = 0; i < obs.length; i++) obs[i] = Math.min(clip, Math.max(-clip, obs[i]));
  return obs;
}

// ---------- signed distance to a closed triangle mesh (Warp mesh_query_point_sign_winding_number) ----------
const meshCache = new Map();
function pegMesh(constants, part) {
  if (!meshCache.has(part)) {
    const { vertices, triangles } = constants.peg_meshes[part], tris = [];
    for (let i = 0; i < triangles.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((j) => { const v = 3 * triangles[i + j]; return [vertices[v], vertices[v + 1], vertices[v + 2]]; });
      tris.push({ a, b, c, n: normalize(cross(sub(b, a), sub(c, a))) });
    }
    meshCache.set(part, tris);
  }
  return meshCache.get(part);
}

// Closest point on triangle abc to p (Ericson, Real-Time Collision Detection 5.1.5).
function closestOnTriangle(p, a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, scale(ab, d1 / (d1 - d3)));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, scale(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return add(b, scale(sub(c, b), (d4 - d3) / (d4 - d3 + d5 - d6)));
  const denom = 1 / (va + vb + vc);
  return add(a, add(scale(ab, vb * denom), scale(ac, vc * denom)));
}

/** @returns {{distance: number, normal: Vec3}} signed distance (negative inside) and outward unit direction */
export function meshSurface(tris, p) {
  let best = Infinity, closest = null, face = null, winding = 0;
  for (const t of tris) {
    const q = closestOnTriangle(p, t.a, t.b, t.c), d = sub(p, q), d2 = dot(d, d);
    if (d2 < best) { best = d2; closest = q; face = t; }
    // solid angle of the triangle seen from p (Van Oosterom & Strackee)
    const a = sub(t.a, p), b = sub(t.b, p), c = sub(t.c, p), la = norm(a), lb = norm(b), lc = norm(c);
    winding += 2 * Math.atan2(dot(a, cross(b, c)), la * lb * lc + dot(a, b) * lc + dot(b, c) * la + dot(c, a) * lb);
  }
  const sign = winding / (4 * Math.PI) > 0.5 ? -1 : 1, length = Math.sqrt(best);
  const normal = length > 1e-7 ? scale(sub(p, closest), sign / length) : face.n;
  return { distance: sign * length, normal };
}

// ---------- reader-A scene tokens (MultipartSceneTokenNode) ----------
const SIGNS = [];
for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) SIGNS.push([x, y, z]);   // x slowest
const conj = (q) => [-q[0], -q[1], -q[2], q[3]];

/**
 * @param {Object} state  parts: [{pos, quat (wxyz), vel}] x 9, board: {pos, quat, vel}, activePart, completed[9],
 *                        permutation[12], goalPos, goalQuat (wxyz)
 * @param {Object} aux    as filled by buildObservation for the same state
 * @returns {{scene: Float32Array, mask: Float32Array}} scene_keypoints (12 x 78) and scene_object_mask (12)
 */
export function buildSceneTokens(state, constants, aux) {
  const cfg = constants.task.scene_tokens, parts = cfg.part_half_extents.length, slots = cfg.num_slots;
  const targetQ = normalize4(aux.objQObs);
  const frames = [[aux.palm, aux.palmQ], [aux.objPosObs, targetQ], [state.goalPos, aux.goalQ]];
  const palmInverse = conj(aux.palmQ);
  const canonical = [];
  for (let b = 0; b <= parts; b++) {
    const body = b < parts ? state.parts[b] : state.board;
    const active = b === state.activePart;
    let half = b < parts ? cfg.part_half_extents[b] : cfg.fixture_half_extents, center = b < parts ? [0, 0, 0] : cfg.fixture_box_center;
    let pos = body.pos, q = toXyzw(body.quat);
    if (active) {   // bounding box of the live object cloud at the observed (noisy) pose
      const pc = constants.peg_pc_local[b], lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < pc.length; i++) { lo[i % 3] = Math.min(lo[i % 3], pc[i]); hi[i % 3] = Math.max(hi[i % 3], pc[i]); }
      half = scale(sub(hi, lo), 0.5); center = scale(add(hi, lo), 0.5);
      pos = aux.objPosObs; q = targetQ;
    }
    const slot = [];
    const world = SIGNS.map((s) => add(pos, isaacApply(q, [center[0] + s[0] * half[0], center[1] + s[1] * half[1], center[2] + s[2] * half[2]])));
    for (const [origin, fq] of frames) for (const p of world) slot.push(...isaacApply(conj(fq), sub(p, origin)));
    slot.push(active ? 1 : 0, b === parts || !active ? 1 : 0, b < parts && (active || !state.completed[b]) ? 1 : 0);
    slot.push(...isaacApply(palmInverse, body.vel));
    canonical.push(slot);
  }
  const width = canonical[0].length, scene = new Float32Array(slots * width), mask = new Float32Array(slots);
  for (let j = 0; j < slots; j++) {
    const b = state.permutation[j];
    if (b > parts) continue;                          // padding slot
    if (b < parts && !state.present[b]) continue;     // absent part
    mask[j] = 1;
    scene.set(canonical[b], j * width);
  }
  return { scene, mask };
}
const normalize4 = (q) => { const l = Math.hypot(...q); return q.map((v) => v / Math.max(l, 1e-12)); };
