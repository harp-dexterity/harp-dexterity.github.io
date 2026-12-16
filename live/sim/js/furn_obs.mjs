// Policy inputs of the four-leg furniture teacher (furn4-final-flip-antistall-ft-20261122-s42-2 u2000), noise-free:
// the 723-D `obs`, `scene_keypoints` (12 x 78) and `scene_object_mask` (12). Definitions: notes/obs_control_spec.md
// (723 layout = the reposing port's obs.js, whose formulas were checked against Isaac for the reposing image; the
// furniture-specific sources are the active leg / tabletop, live velocity channels, leg/tabletop clouds, box keypoints,
// mesh surface distance and the scene tokens). NOT checked against a recorded furniture observation.
// Quaternions are xyzw everywhere in this file.
import { forwardKinematics } from './obs.js';

const FINGERS_CONTACT = ['index', 'middle', 'pinky', 'ring', 'thumb'];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const norm = (a) => Math.sqrt(dot(a, a));
export function qmul(a, b) {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
}
export const qconj = (q) => [-q[0], -q[1], -q[2], q[3]];
export function qrot(q, v) {
  const xyz = [q[0], q[1], q[2]], t = scale(cross(xyz, v), 2);
  return add(add(v, scale(t, q[3])), cross(xyz, t));
}
export const compose = (parent, row) => ({ pos: add(parent.pos, qrot(parent.quat, row.slice(0, 3))), quat: qmul(parent.quat, row.slice(3, 7)) });

// ---------- closed triangle mesh: closest point + winding-number sign ----------
export class SignedMesh {
  constructor(vertices, triangles) {
    const n = triangles.length / 3;
    this.n = n;
    this.t = new Float64Array(9 * n);
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) this.t.set(vertices[triangles[3 * i + c]], 9 * i + 3 * c);
  }

  /** @returns {{dist: number, normal: number[]}} signed distance (negative inside) and outward direction at p */
  query(p) {
    const t = this.t;
    let best = Infinity, bx = 0, by = 0, bz = 0, wind = 0;
    for (let i = 0; i < this.n; i++) {
      const o = 9 * i;
      const ax = t[o] - p[0], ay = t[o + 1] - p[1], az = t[o + 2] - p[2];
      const bx_ = t[o + 3] - p[0], by_ = t[o + 4] - p[1], bz_ = t[o + 5] - p[2];
      const cx = t[o + 6] - p[0], cy = t[o + 7] - p[1], cz = t[o + 8] - p[2];
      // solid angle (van Oosterom-Strackee)
      const la = Math.hypot(ax, ay, az), lb = Math.hypot(bx_, by_, bz_), lc = Math.hypot(cx, cy, cz);
      const det = ax * (by_ * cz - bz_ * cy) - ay * (bx_ * cz - bz_ * cx) + az * (bx_ * cy - by_ * cx);
      const den = la * lb * lc + (ax * bx_ + ay * by_ + az * bz_) * lc + (bx_ * cx + by_ * cy + bz_ * cz) * la + (cx * ax + cy * ay + cz * az) * lb;
      wind += 2 * Math.atan2(det, den);
      // closest point on triangle to the origin (Ericson, Real-Time Collision Detection 5.1.5), a/b/c relative to p
      const abx = bx_ - ax, aby = by_ - ay, abz = bz_ - az, acx = cx - ax, acy = cy - ay, acz = cz - az;
      const d1 = -(abx * ax + aby * ay + abz * az), d2 = -(acx * ax + acy * ay + acz * az);
      let qx, qy, qz;
      if (d1 <= 0 && d2 <= 0) { qx = ax; qy = ay; qz = az; } else {
        const d3 = -(abx * bx_ + aby * by_ + abz * bz_), d4 = -(acx * bx_ + acy * by_ + acz * bz_);
        if (d3 >= 0 && d4 <= d3) { qx = bx_; qy = by_; qz = bz_; } else {
          const vc = d1 * d4 - d3 * d2;
          if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); qx = ax + v * abx; qy = ay + v * aby; qz = az + v * abz; } else {
            const d5 = -(abx * cx + aby * cy + abz * cz), d6 = -(acx * cx + acy * cy + acz * cz);
            if (d6 >= 0 && d5 <= d6) { qx = cx; qy = cy; qz = cz; } else {
              const vb = d5 * d2 - d1 * d6;
              if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); qx = ax + w * acx; qy = ay + w * acy; qz = az + w * acz; } else {
                const va = d3 * d6 - d5 * d4;
                if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
                  const w = (d4 - d3) / (d4 - d3 + d5 - d6);
                  qx = bx_ + w * (cx - bx_); qy = by_ + w * (cy - by_); qz = bz_ + w * (cz - bz_);
                } else {
                  const dn = 1 / (va + vb + vc), v = vb * dn, w = vc * dn;
                  qx = ax + abx * v + acx * w; qy = ay + aby * v + acy * w; qz = az + abz * v + acz * w;
                }
              }
            }
          }
        }
      }
      const d = qx * qx + qy * qy + qz * qz;
      if (d < best) { best = d; bx = qx; by = qy; bz = qz; }
    }
    const dist = Math.sqrt(best), inside = wind > 2 * Math.PI;   // winding number > 0.5
    const sign = inside ? -1 : 1;
    // normal = sign * (p - closest) / |.|; (bx, by, bz) is closest - p
    const normal = dist > 1e-7 ? [-sign * bx / dist, -sign * by / dist, -sign * bz / dist] : [0, 0, 1];
    return { dist: sign * dist, normal };
  }
}

const anchor = (pose, offset) => add(pose.p, qrot(pose.q, offset));
function boxCorners(center, half) {   // torch.cartesian_prod order: x slowest
  const out = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) out.push([center[0] + sx * half[0], center[1] + sy * half[1], center[2] + sz * half[2]]);
  return out;
}
function cloudBox(points) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of points) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p[a]); hi[a] = Math.max(hi[a], p[a]); }
  return boxCorners(scale(add(lo, hi), 0.5), scale(sub(hi, lo), 0.5));
}

export function makeConstants(robot, furn, goals) {
  const st = furn.scene_tokens;
  return {
    robot,
    legCloud: furn.point_clouds.leg.points, boardCloud: furn.point_clouds.tabletop.points,
    legKeypoints: furn.keypoints.leg_keypoints_local_4, flipKeypoints: furn.keypoints.flip_keypoints_local_4,
    legMesh: new SignedMesh(furn.surface_mesh_leg.vertices, furn.surface_mesh_leg.triangles),
    assemblyMesh: new SignedMesh(furn.surface_mesh_assembly_tabletop_frame.vertices, furn.surface_mesh_assembly_tabletop_frame.triangles),
    legCorners: boxCorners([0, 0, 0], st.part_half_extents[0]), boardCorners: boxCorners(st.fixture_box_center, st.fixture_half_extents),
    legCloudCorners: cloudBox(furn.point_clouds.leg.points), boardCloudCorners: cloudBox(furn.point_clouds.tabletop.points),
    goals,
  };
}

/**
 * @param {Object} s  jointPos[29], jointVel[29], lastAction[29], fabricQ/Qd/Qdd[29], contactForces {palm, index, ...},
 *   object {pos, quat} (the body the obs calls "object": active leg, or the tabletop while flipping), flip (bool),
 *   goal {pos, quat}, board {pos, quat}
 * @returns {{obs: Float32Array, palm: number[], palmQuat: number[]}}
 */
export function buildObservation(s, C) {
  const R = C.robot, obs = new Float32Array(723);
  let k = 0;
  const put = (values) => { for (const v of values) obs[k++] = v; };
  const fk = forwardKinematics(R, s.jointPos);
  const eps = 1e-6;
  const fk2 = forwardKinematics(R, Array.from(s.jointPos, (q, i) => q + eps * s.jointVel[i]));
  put(s.jointPos);                                                          // proprio: q
  put(s.jointVel);                                                          //          qd
  for (const link of R.proprio_fk_links) put(fk[link].p);                   //          6 link positions
  for (const link of R.proprio_fk_links) put(scale(sub(fk2[link].p, fk[link].p), 1 / eps));   // J qd
  put(s.object.pos); put(s.object.quat);                                    // object_pos_noisy, object_rot_noisy
  put(s.goal.pos);                                                          // object_goal
  put([1, 1]);                                                              // multi_object_idx_onehot, object_scale
  put(s.lastAction);
  put(s.fabricQ); put(s.fabricQd); put(s.fabricQdd);
  for (const f of FINGERS_CONTACT) put(s.contactForces[f]);
  put(s.contactForces.palm);
  put(s.goal.quat);
  for (const p of (s.flip ? C.boardCloud : C.legCloud)) put(add(qrot(s.object.quat, p), s.object.pos));   // pc_obs
  for (const p of C.boardCloud) put(add(qrot(s.board.quat, p), s.board.pos));                             // receptive_pc_obs
  const palm = anchor(fk[R.palm_link], R.palm_offset), palmQ = fk[R.palm_link].q;
  put(palm); put(palmQ);
  for (const link of R.dp_links) put(sub(anchor(fk[link], R.dp_offset), palm));
  const offsets = s.flip ? C.flipKeypoints : C.legKeypoints;
  const objKp = offsets.map((o) => add(qrot(s.object.quat, o), s.object.pos));
  const goalKp = offsets.map((o) => add(qrot(s.goal.quat, o), s.goal.pos));
  for (const p of objKp) put(sub(p, palm));
  objKp.forEach((p, i) => put(sub(p, goalKp[i])));
  for (let i = 0; i < 29; i++) obs[k++] = 2 * (s.fabricQ[i] - s.jointPos[i]) / (R.joint_upper[i] - R.joint_lower[i]);
  const mesh = s.flip ? C.assemblyMesh : C.legMesh, normals = [];
  R.tip_links.forEach((link, i) => {
    const local = qrot(qconj(s.object.quat), sub(anchor(fk[link], R.elastomer_offsets[i]), s.object.pos));
    const { dist, normal } = mesh.query(local);
    obs[k++] = dist;
    normals.push(qrot(qconj(palmQ), qrot(s.object.quat, normal)));
  });
  for (const n of normals) put(n);
  if (k !== 723) throw new Error(`observation packed ${k} values`);
  for (let i = 0; i < 723; i++) obs[i] = Math.min(100, Math.max(-100, obs[i]));
  return { obs, palm, palmQuat: palmQ };
}

/**
 * MultipartSceneTokenNode / FlipSceneTokenNode. bodies: 5 x {pos, quat, vel} (legs 0-3, tabletop), clean.
 * target: slot of the target body (active leg, or 4 while flipping); the target slot takes the observed object pose
 * and the bbox of its cloud. permutation: 12 slot indices drawn at reset.
 */
export function buildSceneTokens({ bodies, target, completed, flip, object, goal, palm, palmQuat, permutation }, C) {
  const frames = [{ pos: palm, quat: palmQuat }, object, goal];
  const slots = [];
  for (let b = 0; b < 12; b++) {
    const row = new Float32Array(78);
    if (b < 5) {
      const isTarget = b === target;
      const pose = isTarget ? object : bodies[b];
      const corners = isTarget ? (b === 4 ? C.boardCloudCorners : C.legCloudCorners) : (b === 4 ? C.boardCorners : C.legCorners);
      const world = corners.map((c) => add(pose.pos, qrot(pose.quat, c)));
      let k = 0;
      for (const f of frames) for (const w of world) { const v = qrot(qconj(f.quat), sub(w, f.pos)); row[k++] = v[0]; row[k++] = v[1]; row[k++] = v[2]; }
      const movable = b < 4 ? (isTarget || !completed[b] || flip) : flip;
      row[72] = isTarget ? 1 : 0; row[73] = isTarget ? 0 : 1; row[74] = movable ? 1 : 0;
      row.set(qrot(qconj(palmQuat), bodies[b].vel), 75);
    }
    slots.push(row);
  }
  const scene = new Float32Array(936), mask = new Float32Array(12);
  permutation.forEach((src, j) => { scene.set(slots[src], 78 * j); mask[j] = src < 5 ? 1 : 0; });
  return { scene, mask };
}
