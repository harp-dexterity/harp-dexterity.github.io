// One live reposing pane for the comparison pages: a view, its own physics worker and policy, mouse pushes, and the
// palm-turn tracker. The worker is the reposing demo's (worker.mjs); several panes can share one compiled model.
import * as THREE from "three";
import { createView } from "./render.js";

export async function createPane(container, mj, model, policy, onError, backend = "wasm") {
  const view = createView(container, model, mj, { shadowSize: 2048 });
  const url = new URL("../worker.mjs?policy=" + policy, import.meta.url);
  if (backend !== "wasm") url.searchParams.set("backend", backend);
  const worker = new Worker(url, { type: "module" });
  const send = m => worker.postMessage(m);
  const pane = { view, send, frame: null, primitives: [], palmDeg: 0, palmDone: [], onEpisode: null };
  const ready = new Promise((resolve, reject) => {
    worker.onmessage = ({ data: msg }) => {
      if (msg.type === "ready") {
        if (msg.info.missing.length) {
          worker.terminate();
          reject(new Error(`${policy}: ${msg.info.missing.join("; ")}`));
          return;
        }
        pane.primitives = msg.info.primitives;
        pane.trials = msg.info.trials;
        send({ type: "autoreset", on: false });
        send({ type: "physics", mode: "nominal", noise: false, overrides: { handFriction: 1.2 } });
        resolve();
      } else if (msg.type === "prepared") pane.onPrepared(msg.backend);
      else if (msg.type === "frame") pane.frame = msg;
      else if (msg.type === "error") onError(policy + ": " + msg.message);
    };
  });
  worker.onerror = e => onError(policy + " worker: " + e.message);

  // Drag: grab the object or any robot link; the worker applies a spring force (and its torque) at the grab point.
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), plane = new THREE.Plane(), hit = new THREE.Vector3();
  const body = name => mj.mj_name2id(model, mj.mjtObj.mjOBJ_BODY.value, name);
  const goalBody = body("goal"), palmBody = body("right_hand_C_MC");
  const band = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
    new THREE.LineBasicMaterial({ color: 0xffd34d, depthTest: false }));
  band.renderOrder = 10;
  band.visible = false;
  band.raycast = () => {};
  view.scene.add(band);
  let dragging = false;
  const canvas = view.renderer.domElement;
  function pointer(ev) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, view.camera);
  }
  function bodyOf(obj) {
    for (let o = obj; o; o = o.parent) {
      if (o.userData.body !== undefined) return o.userData.body;
      if (o.userData.geom !== undefined) return model.geom_bodyid[o.userData.geom];
    }
    return 0;
  }
  canvas.addEventListener("pointerdown", ev => {
    const f = pane.frame;
    if (!f) return;
    pointer(ev);
    const first = ray.intersectObjects(view.scene.children, true).find(h => h.object.visible);
    const b = first ? bodyOf(first.object) : 0;
    if (b <= 0 || b === goalBody) return;   // table, floor or the goal ghost: orbit instead
    const q = new THREE.Quaternion(f.bxquat[4 * b + 1], f.bxquat[4 * b + 2], f.bxquat[4 * b + 3], f.bxquat[4 * b]);
    const local = first.point.clone().sub(new THREE.Vector3(f.bxpos[3 * b], f.bxpos[3 * b + 1], f.bxpos[3 * b + 2])).applyQuaternion(q.invert());
    dragging = true;
    view.controls.enabled = false;
    plane.setFromNormalAndCoplanarPoint(view.camera.getWorldDirection(new THREE.Vector3()).negate(), first.point);
    send({ type: "drag", body: b, local: local.toArray(), target: first.point.toArray() });
  });
  addEventListener("pointermove", ev => { if (!dragging) return; pointer(ev); if (ray.ray.intersectPlane(plane, hit)) send({ type: "drag", target: hit.toArray() }); });
  addEventListener("pointerup", () => { if (!dragging) return; dragging = false; view.controls.enabled = true; send({ type: "drag", stop: true }); });

  // Only the active catalogue primitive's object and goal geoms are drawn.
  const geomId = name => mj.mj_name2id(model, mj.mjtObj.mjOBJ_GEOM.value, name);
  let shown = -1;
  function showPrimitive(k) {
    if (k === shown) return;
    for (const p of pane.primitives) for (const name of [`object_${p.index}`, `goal_${p.index}`]) view.geomMesh(geomId(name)).visible = p.index === k;
    shown = k;
  }

  // Palm rotation since the current goal was issued; palmDone collects it for every reached goal.
  const palmNow = new THREE.Quaternion(), palmStart = new THREE.Quaternion();
  let lastGoals = -1, lastT = 0;
  pane.draw = () => {
    const f = pane.frame;
    if (f) {
      const h = f.hud;
      showPrimitive(h.primitive);
      view.update(f.xpos, f.xmat, f.bxpos, f.bxquat);
      band.visible = !!f.drag;
      if (f.drag) band.geometry.setFromPoints([new THREE.Vector3(...f.drag.point), new THREE.Vector3(...f.drag.target)]);
      palmNow.set(f.bxquat[4 * palmBody + 1], f.bxquat[4 * palmBody + 2], f.bxquat[4 * palmBody + 3], f.bxquat[4 * palmBody]);
      if (h.goals !== lastGoals || h.t < lastT) {
        if (h.goals === lastGoals + 1 && h.t >= lastT) pane.palmDone.push(pane.palmDeg);
        palmStart.copy(palmNow);
        lastGoals = h.goals;
      }
      lastT = h.t;
      pane.palmDeg = THREE.MathUtils.radToDeg(palmStart.angleTo(palmNow));
    }
    view.render();
  };
  await Promise.all([ready, view.loadRobot("../")]);
  return pane;
}
