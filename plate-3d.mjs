import { rigBytes, rigMetadata, sceneAsset } from './rig.mjs';
import { usdLinks } from './scene.mjs?v=axes1&studio=2&orbit=2';
import { woodPixels, workbench } from './bench.mjs';
import { clips } from './media/plate-3d/clips.mjs?v=2';

export { clips };
export const filmAngles = [34,17]; // Wide camera azimuth and elevation, degrees.

// Both policies have the same visual rig. Cloning Object3Ds shares the entire
// 1.4M-triangle mesh and USD texture set in a single WebGL context.
let template, users = 0;
function model(T, size, meta, bytes, wood) {
  const nodes = usdLinks(meta, bytes);
  for (const part of meta.meshes) nodes[part.track].name = part.name;
  nodes[meta.palm].name = 'r_palm_ctrl';
  const plate = new T.Mesh(new T.BoxGeometry(...size), new T.MeshStandardMaterial({
    color:new T.Color(.93, .119, .012), roughness:.45,
  }));
  plate.castShadow = plate.receiveShadow = true;
  nodes[0].add(plate);
  nodes.push(new T.Group()); // The active target has its own recorded world transform.
  const table = workbench(new T.BoxGeometry(.82, 1.4, .04), wood, .45);
  table.position.set(.585, 0, .21);
  const root = new T.Group();
  root.add(...nodes, table);
  return root;
}

function release(root) {
  if (--users) return;
  template = null;
  if (!root) return;
  const assets = new Set();
  root.traverse(node => {
    if (!node.isMesh) return;
    assets.add(node.geometry).add(node.material);
    for (const map of Object.values(node.material)) if (map?.isTexture) assets.add(map);
  });
  for (const resource of assets) resource.dispose();
}

export async function mount({THREE, scene, src, signal}) {
  const {poses, duration, size, hits} = clips[src];
  const [meta, robot, wood, bytes] = await Promise.all([
    rigMetadata(), rigBytes(signal), woodPixels(signal), sceneAsset(poses,signal),
  ]);
  signal?.throwIfAborted();
  template ??= model(THREE, size, meta, robot, wood);
  users++;
  try {
    const data = new Float32Array(bytes);
    const root = template.clone();
    const nodes = root.children.slice(0, -1);
    const frames = Math.round(duration * 60);
    if (data.length !== frames * nodes.length * 7 || !data.every(Number.isFinite)) {
      throw Error(`Invalid plate trajectory: ${src}`);
    }
    const anchors = {object:nodes[0], goal:nodes.at(-1), palm:nodes[1]};
    const phases = [0, ...hits.slice(0,-1).map(tick => tick+1)].map((start,i) => ({
      start:start/60, label:i ? `Turn ${i}` : 'Pickup',
    }));
    const relative = tick => {
      const at = tick * nodes.length * 7;
      return new THREE.Quaternion().fromArray(data, at+10).normalize().invert()
        .multiply(new THREE.Quaternion().fromArray(data, at+3).normalize());
    };
    const reference = [0, ...hits.slice(0,-1)].map(relative);
    scene.add(root);
    return {
      palm:anchors.palm, phases,
      update(seconds) {
        const tick = Math.min(frames - 1, Math.floor(seconds * 60 + .0001));
        let offset = tick * nodes.length * 7;
        for (const node of nodes) {
          node.position.fromArray(data, offset);
          node.quaternion.fromArray(data, offset + 3).normalize();
          offset += 7;
        }
        const phase = hits.findIndex(hit => tick <= hit);
        anchors.angle = THREE.MathUtils.radToDeg(relative(tick).angleTo(reference[phase]));
        return anchors;
      },
      dispose() {
        if (!root.parent) return;
        scene.remove(root);
        release(root);
      },
    };
  } catch (error) {
    release();
    throw error;
  }
}
