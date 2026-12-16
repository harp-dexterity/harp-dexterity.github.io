import { rigBytes, rigMetadata, sceneAsset } from './rig.mjs';
import { woodPixels, workbench } from './bench.mjs';
import { usdLinks } from './scene.mjs?v=axes1&studio=2&orbit=2';
import { clips } from './media/reposing-3d/clips.mjs?v=2';
import { links, table, recordings } from './media/reposing-3d/recordings.mjs?v=1';

export { clips };

export function reposingBench(T, wood) {
  const bench = workbench(new T.BoxGeometry(...table.size),wood,.72);
  bench.position.fromArray(table.center);
  return bench;
}

function primitive(T, {shape, dimensions: {radius, height, size}}) {
  switch (shape) {
    case 'cuboid': return new T.BoxGeometry(...size);
    case 'sphere': return new T.SphereGeometry(radius, 64, 32);
    case 'capsule': return new T.CapsuleGeometry(radius, height, 20, 64).rotateX(Math.PI / 2);
    case 'cone': return new T.ConeGeometry(radius, height, 64).rotateX(Math.PI / 2);
    case 'cylinder': return new T.CylinderGeometry(radius, radius, height, 64).rotateX(Math.PI / 2);
    default: throw Error(`Unsupported replay primitive: ${shape}`);
  }
}

// The five matte paints follow movable slot order in the obstacle masters.
const paints = [[.1,.17,.33], [.4,.11,.07], [.17,.26,.16], [.55,.5,.42], [.05,.05,.06]];
function props(T, object, spec, src) {
  const shape = primitive(T, spec);
  object.name = 'object';
  const carry = src.includes('/carry-');
  const color = src.includes('/obstacles-') || src.includes('/fifty-')
    ? new T.Color(.8,.42,.04) : new T.Color(.93,.19,.015);
  const target = new T.Mesh(shape, new T.MeshStandardMaterial({color, roughness:.39}));
  target.castShadow = target.receiveShadow = true;
  object.add(target);
  const goal = new T.Mesh(shape, new T.MeshStandardMaterial({
    color:carry ? 0x51b7fc : 0x28bba9, roughness:.32, transparent:true,
    opacity:carry ? .18 : .32, depthWrite:false,
    polygonOffset:true, polygonOffsetFactor:1, polygonOffsetUnits:1,
  }));
  goal.name = 'goal';
  // The lateral films distinguish the target box by its blue outline.
  if (carry) {
    const rim = new T.LineBasicMaterial({color:0x36acff, transparent:true, opacity:.92});
    goal.add(new T.LineSegments(new T.EdgesGeometry(shape), rim));
  }
  const blocks = spec.blocks.map(({name, size, movable}, i) => {
    const paint = movable ? paints[i % paints.length] : [.62,.63,.65];
    const material = new T.MeshStandardMaterial({color:new T.Color(...paint), roughness:.79});
    const block = new T.Mesh(new T.BoxGeometry(...size), material);
    block.name = name;
    block.castShadow = block.receiveShadow = true;
    return block;
  });
  return [goal, ...blocks];
}

// The Blender edits store measured angles, not per-frame copies of every
// link. Keep the fixed joints (including the unmeshed flange) in the FK tree.
function articulate(T, root, nodes, links) {
  const byName = new Map(nodes.map(node => [node.name, node]));
  byName.set('flange', new T.Group());
  root.add(byName.get('base_link'));
  const joints = [];
  for (const link of links) {
    const node = byName.get(link.name);
    byName.get(link.parent).add(node);
    node.position.fromArray(link.position);
    node.quaternion.fromArray(link.rotation);
    if (link.axis) {
      joints[link.joint] = {
        node, rest:node.quaternion.clone(), axis:new T.Vector3().fromArray(link.axis),
      };
    }
  }
  return joints;
}

export async function mount({THREE:T, scene, src, signal}) {
  if (!Object.hasOwn(clips, src)) throw Error(`No Rizon–Sharpa pose recording for ${src}`);
  const spec = recordings[src];
  const [meta, bytes, wood, motion] = await Promise.all([
    rigMetadata(), rigBytes(signal), woodPixels(signal), sceneAsset(spec.path,signal),
  ]);
  signal?.throwIfAborted();
  const frames = Math.round(clips[src].duration * 30);
  const stride = spec.direct ? (meta.tracks + 1) * 7 : 29 + (2 + spec.blocks.length) * 7;
  const data = new Float32Array(motion);
  if (data.length !== frames * stride || !data.every(Number.isFinite)) {
    throw Error(`Mismatched reposing trajectory: ${src}`);
  }
  const root = new T.Group();
  const nodes = usdLinks(meta, bytes);
  for (const {name, track} of meta.meshes) nodes[track].name = name;
  const object = nodes[0], palm = nodes[meta.palm];
  palm.name = 'r_palm_ctrl';
  const [goal, ...blocks] = props(T, object, spec, src);
  // Newton's existing world tracks are object, palm, 39 USD links, goal.
  const joints = spec.direct ? [] : articulate(T, root, nodes, links);
  const moving = spec.direct ? [...nodes, goal] : [object, goal, ...blocks];
  root.add(...moving, reposingBench(T,wood));
  const anchors = {object, goal, palm};
  const relative = new T.Quaternion(), reference = new T.Quaternion();
  function update(seconds) {
    // One state per presented image. The film edit has already selected
    // odd/even native ticks and its possibly off-stride terminal action.
    const frame = Math.max(0, Math.min(frames - 1, Math.floor(seconds * 30 + .0001)));
    let offset = frame * stride;
    for (const {node, rest, axis} of joints) {
      node.quaternion.setFromAxisAngle(axis, data[offset++]).premultiply(rest);
    }
    for (const node of moving) {
      node.position.fromArray(data, offset);
      node.quaternion.fromArray(data, offset + 3).normalize();
      offset += 7;
    }
    const ref = spec.references.findLast(row => row[0] <= frame);
    reference.fromArray(ref, 1).normalize();
    palm.getWorldQuaternion(relative).invert().multiply(object.quaternion);
    anchors.angle = T.MathUtils.radToDeg(relative.angleTo(reference));
    return anchors;
  }
  update(0);
  scene.add(root);
  return {
    update, palm, headroom:.04, // Clearance for reaches above the obstacle course.
    dispose() {
      if (!root.parent) return;
      root.removeFromParent();
      const resources = new Set();
      root.traverse(node => {
        if (!node.isMesh && !node.isLine) return;
        resources.add(node.geometry).add(node.material);
        for (const map of Object.values(node.material)) if (map?.isTexture) resources.add(map);
      });
      for (const resource of resources) resource.dispose();
    },
  };
}
