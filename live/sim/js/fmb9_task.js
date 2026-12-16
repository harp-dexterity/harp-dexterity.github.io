// Nine-peg FMB task logic, ported from the as-trained sources of run
// rs-reada11000-fmb9-multipart-adr46-release-high-mass100to1-20261021-s42-1:
//   LateralMirrorGoalNode (core_fmb_v2.py): 3-stage waypoint chain on the active peg against the LIVE board pose
//     stage 0 pre-insert -> hit when |peg - waypoint0| <= approach_tolerance and angle to goal <= approach_angle
//     stage 1 entry      -> hit when the tip is >= entry_depth below the rim and the inserted box fits the aperture
//     stage 2 final      -> only now the success region is live (tolerance 0 otherwise)
//   SuccessRegionNode: mean box-keypoint error < tolerance, held success_timeout
//   MultipartFMBSuccessNode (release=true): insertion marks the peg completed and opens a release stage (palm to a
//     point release_lift_m along the board axis; ends when reached or after release_timeout_steps); the release end
//     hands off to the next peg in the reset order, or ends the episode after the last peg
//   EpisodeStateNode: timeout when 599 steps pass without a waypoint hit / insertion / release end
//   OutOfBoundsNode: active peg below z_min
// Quaternions are xyzw here (as the graph). step() is called once per control step, after the physics step.

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const conj = (q) => [-q[0], -q[1], -q[2], q[3]];
// dextrah quat_rotate (xyzw)
function rotate(q, v) {
  const xyz = [q[0], q[1], q[2]], t = scale(cross(xyz, v), 2);
  return add(add(v, scale(t, q[3])), cross(xyz, t));
}
function qmul(a, b) {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
}
function corners(half) {
  const out = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) out.push([x * half[0], y * half[1], z * half[2]]);
  return out;
}
// Box edges of corners(): index bits x = 4, y = 2, z = 1.
const EDGES = [];
for (let i = 0; i < 8; i++) for (const bit of [1, 2, 4]) if (!(i & bit)) EDGES.push([i, i | bit]);

export function keypointError(pos, quat, goalPos, goalQuat, half) {
  let sum = 0;
  for (const c of corners(half)) sum += Math.hypot(...sub(add(pos, rotate(quat, c)), add(goalPos, rotate(goalQuat, c))));
  return sum / 8;
}

// physical_entry: tip depth below the rim and whether the part of the box below the rim plane fits the aperture.
export function physicalEntry(pos, quat, rim, boardQuat, half, aperture) {
  const inverse = conj(boardQuat), localPos = rotate(inverse, sub(pos, rim)), localQ = qmul(inverse, quat);
  const vertices = corners(half).map((c) => add(rotate(localQ, c), localPos));
  let x = 0, y = 0, depth = -Infinity;
  for (const v of vertices) {
    depth = Math.max(depth, -v[2]);
    if (v[2] <= 0) { x = Math.max(x, Math.abs(v[0])); y = Math.max(y, Math.abs(v[1])); }
  }
  for (const [i, j] of EDGES) {
    const a = vertices[i], b = vertices[j];
    if ((a[2] <= 0) === (b[2] <= 0)) continue;
    const f = -a[2] / (b[2] - a[2]);
    x = Math.max(x, Math.abs(a[0] + f * (b[0] - a[0]))); y = Math.max(y, Math.abs(a[1] + f * (b[1] - a[1])));
  }
  return { depth, contained: x <= aperture[0] && y <= aperture[1] };
}

const REQUEUE_STEPS = 30;   // 0.5 s out of the hole

export class Fmb9Task {
  /** @param task constants.task (resolved node configs); @param adr ADR level of the run (goal tolerance annealing) */
  constructor(task, adr, controlDt, episodeSteps, requeueDisplaced) {
    // Live demo only (training scores a displaced peg as a failure at the end): a seated peg that leaves its hole
    // for REQUEUE_STEPS loses its completed flag and joins the end of the queue.
    this.requeueDisplaced = requeueDisplaced;
    this.goal = task.goal_annealing; this.success = task.success_region; this.zMin = task.out_of_bounds.z_min;
    const g = this.goal;
    this.tolerance = g.tolerance_initial + (adr / g.num_adr_increments) * (g.tolerance_final - g.tolerance_initial);
    const inverseReference = conj(g.live_board_reference_quat);
    this.localGoals = g.part_goal_offsets.map((o) => rotate(inverseReference, o));
    this.localGoalQuat = qmul(inverseReference, g.goal_quat);
    this.dt = controlDt; this.episodeSteps = episodeSteps;
    this.parts = this.localGoals.length;
  }

  reset(order) {
    if (order.length !== this.parts || new Set(order).size !== this.parts) throw new Error("order must permute the parts");
    Object.assign(this, { order, cursor: 0, active: order[0], completed: Array(this.parts).fill(false), stage: 0, timeInSuccess: 0,
      releasing: false, releaseSteps: 0, retreat: [0, 0, 0], releaseBoardPos: [0, 0, 0], step: 0, lastProgress: 0, cleanReleases: 0,
      displacedSteps: Array(this.parts).fill(0), requeued: 0 });
  }

  goalQuat(board) { return qmul(board.quat, this.localGoalQuat); }
  finalGoal(board, part) { return add(board.pos, rotate(board.quat, this.localGoals[part])); }
  waypoints(board) {
    const g = this.goal, axis = rotate(board.quat, [0, 0, 1]), final = this.finalGoal(board, this.active);
    return [add(final, scale(axis, g.final_tip_depth + g.pre_insert_tip_height)), add(final, scale(axis, g.final_tip_depth - g.entry_target_depth)), final];
  }
  /** Goal pose the policy observes now (stage waypoint of the active peg). */
  objectGoal(board) { return { pos: this.waypoints(board)[this.stage], quat: this.goalQuat(board) }; }

  /**
   * @param parts [{pos, quat}] x 9 (xyzw), board {pos, quat}, palmPos
   * @param reachedOverride replay checks only: the recorded 'retreat point reached' flag (Isaac's palm is noisy FK)
   * @returns events of this control step
   */
  advance(parts, board, palmPos, reachedOverride) {
    const g = this.goal, s = this.success, peg = parts[this.active];
    this.step++;
    const waypoints = this.waypoints(board), goalQuat = this.goalQuat(board), axis = rotate(board.quat, [0, 0, 1]);
    // waypoint chain
    const error = Math.hypot(...sub(peg.pos, waypoints[0]));
    const dot = Math.min(1, Math.abs(peg.quat[0] * goalQuat[0] + peg.quat[1] * goalQuat[1] + peg.quat[2] * goalQuat[2] + peg.quat[3] * goalQuat[3]));
    const angle = 2 * Math.acos(dot);
    const half = g.part_half_extents[this.active];
    const rim = add(waypoints[2], scale(axis, g.final_tip_depth - half[2]));
    const aperture = g.part_hole_half_apertures[this.active].map((a) => a + g.contact_tolerance);
    const entry = physicalEntry(peg.pos, peg.quat, rim, board.quat, half, aperture);
    const hit = (this.stage === 0 && error <= g.approach_tolerance && angle <= g.approach_angle_deg * Math.PI / 180)
      || (this.stage === 1 && entry.depth >= g.entry_depth && entry.contained);
    if (hit) this.stage++;
    // native success region on the active peg (tolerance 0 before stage 2)
    const goalError = keypointError(peg.pos, peg.quat, waypoints[this.stage], goalQuat, s.keypoint_half_extents);
    const inRegion = goalError < (this.stage === 2 ? this.tolerance : 0);
    this.timeInSuccess = inRegion ? Math.fround(this.timeInSuccess + Math.fround(this.dt)) : 0;
    const success = this.timeInSuccess >= s.success_timeout;
    const errors = parts.map((p, i) => keypointError(p.pos, p.quat, this.finalGoal(board, i), goalQuat, s.keypoint_half_extents));
    // insertion -> release stage -> hand-off
    const inserted = success && !this.releasing;
    if (inserted) {
      this.completed[this.active] = true;
      this.retreat = add(palmPos, scale(rotate(board.quat, s.release_lift_axis_board), s.release_lift_m));
      this.releaseBoardPos = board.pos.slice(); this.releaseSteps = 0; this.releasing = true;
    }
    if (this.releasing) this.releaseSteps++;
    const retreatError = Math.hypot(...sub(palmPos, this.retreat));
    const reached = this.releasing && (reachedOverride ?? retreatError < s.release_tolerance_m);
    const end = reached || (this.releasing && this.releaseSteps >= s.release_timeout_steps);
    const releaseSuccess = reached && errors[this.active] < this.tolerance
      && Math.hypot(...sub(board.pos, this.releaseBoardPos)) < s.release_board_drift_m;
    if (releaseSuccess) this.cleanReleases++;
    if (end) this.releasing = false;
    if (this.requeueDisplaced) {
      for (let i = 0; i < this.parts; i++) {
        this.displacedSteps[i] = this.completed[i] && i !== this.active && errors[i] >= this.tolerance ? this.displacedSteps[i] + 1 : 0;
        if (this.displacedSteps[i] >= REQUEUE_STEPS) {
          this.completed[i] = false; this.displacedSteps[i] = 0; this.order.push(i); this.requeued++; this.lastProgress = this.step;
        }
      }
    }
    const handoff = end && !this.completed.every(Boolean);
    const lastEnd = end && !handoff;
    const oob = peg.pos[2] < this.zMin;
    if (handoff) { this.cursor++; this.active = this.order[this.cursor]; this.timeInSuccess = 0; this.stage = 0; }
    if (hit || inserted || end) this.lastProgress = this.step;
    const displaced = this.completed.map((c, i) => c && errors[i] >= this.tolerance);
    const seated = this.completed.filter((c, i) => c && !displaced[i]).length;
    const fullSuccess = lastEnd && !displaced.some(Boolean);
    const timeout = this.step - this.lastProgress >= this.episodeSteps - 1;
    const done = lastEnd ? (fullSuccess ? "success" : "displaced") : oob ? "out of bounds" : timeout ? "timeout" : null;
    return { hit, inserted, end, releaseSuccess, handoff, done, fullSuccess, seated, completed: this.completed.filter(Boolean).length,
      stage: this.stage, active: this.active, goalError, tipDepth: entry.depth, contained: entry.contained, preInsertError: error, angle, errors };
  }
}
