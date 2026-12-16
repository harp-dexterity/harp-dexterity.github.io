import * as T from './three.mjs';
import { studio, lightStudio, handView, workspaceView, defaultViews } from './scene.mjs?v=axes1&studio=2&orbit=5';
import { projectFrames } from './frames.mjs?v=axes1';

// Like carry, render both views from one update and one shadow map per pose.
export async function createStage(canvas, context, sources, content, signal) {
  const specs = sources.map(src => content.clips[src]);
  const center = new T.Vector3();
  for (const spec of specs) center.add(new T.Vector3().fromArray(spec.center));
  center.divideScalar(specs.length);
  // The two measured pairs use a 3 m film camera. Their published 1.07 m is
  // half the film gate; the outer workbench corner bounds all poses at .905 m.
  const radius = content.filmAngles ? .91 :
    Math.max(...specs.map(s => s.radius + center.distanceTo(new T.Vector3().fromArray(s.center))));
  const [home, palm] = defaultViews();
  const palmHome = specs[0].palmAngles?.map(T.MathUtils.degToRad) ?? palm;
  const cameras = [new T.PerspectiveCamera(40,1,.03,9), new T.OrthographicCamera()];
  cameras[0].up.set(0,0,1);
  cameras[0].layers.enable(1);
  const renderer = new T.WebGLRenderer({canvas, context, alpha:true, antialias:true});
  renderer.debug.onShaderError = gl => { throw Error(`3D shader failed (${gl.getError()})`); };
  renderer.toneMapping = T.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.autoClear = false;
  const environment = studio();
  const views = sources.map(() => {
    const scene = new T.Scene();
    // The bench receives the shadow. A second copy on the floor looks detached.
    return {scene, unlight:lightStudio(scene, environment, {floorShadows:false})};
  });
  function dispose() {
    for (const view of views) {
      view.content?.dispose();
      view.unlight();
    }
    environment.dispose();
    renderer.dispose();
  }
  const results = await Promise.allSettled(views.map(async (view, i) => {
    view.content = await content.mount({THREE:T, scene:view.scene, src:sources[i], signal});
    view.follow = handView(view.scene);
    // The hand camera often looks up through the tabletop during a turn.
    // Keep workspace surroundings out of this cutaway, just like carry's floor.
    view.scene.getObjectByName('table')?.traverse(node => node.layers.set(1));
    for (const name of ['base_link','link1','link2','link3','link4','link5']) {
      for (const mesh of view.scene.getObjectByName(name)?.children ?? []) {
        if (mesh.isMesh) mesh.layers.set(1);
      }
    }
  }));
  const error = results.find(result => result.status === 'rejected');
  if (error) {
    dispose();
    throw error.reason;
  }
  const lift = Math.max(...views.map(view => view.content.headroom ?? 0));
  const workspace = workspaceView(views[0].scene.getObjectByName('table'),center,radius,lift);
  return {
    dispose,
    defaults:() => [
      {yaw:home[0],pitch:home[1],zoom:1},
      {yaw:palmHome[0],pitch:palmHome[1],zoom:specs[0].palmZoom ?? 1},
    ],
    palm:views.every(view => view.follow),
    phases:views.map(view => view.content.phases),
    resize(width, height) { renderer.setSize(width, height, false); },
    render(times, cells, angles, axes, metrics) {
      renderer.setScissorTest(false);
      renderer.setClearColor(0, 0);
      renderer.clear();
      renderer.setScissorTest(true);
      for (const [i, view] of views.entries()) {
        const time = Math.min(times[i], specs[i].duration);
        const anchors = view.content.update(time);
        metrics?.(i, time, anchors?.angle);
        for (const [side, {x,y,width,height}] of cells[i].entries()) {
          const camera = cameras[side];
          const {yaw,pitch,zoom} = angles[side];
          camera.zoom = zoom;
          const aspect = width / height;
          if (side) view.follow(camera, aspect, yaw, pitch);
          else workspace(camera, aspect, yaw, pitch);
          renderer.setViewport(x, canvas.height - y - height, width, height);
          renderer.setScissor(x, canvas.height - y - height, width, height);
          renderer.setClearColor(side ? 0xe3e8ed : 0xf1f2f3);
          renderer.clear();
          renderer.shadowMap.needsUpdate = !side && view.last !== time;
          renderer.render(view.scene, camera);
          view.last = time;
          if (axes && anchors?.object && anchors.goal) {
            axes(i, side, projectFrames(camera, anchors.object, anchors.goal, width, height, side ? .041 : .1));
          }
        }
      }
    },
  };
}
