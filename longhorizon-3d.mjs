import { rigBytes, rigMetadata, sceneAsset } from './rig.mjs';
import { woodPixels, workbench } from './bench.mjs';
import { finishFasteners, finishFurniture } from './finishes.mjs';
import { usdLinks } from './scene.mjs?v=axes1&studio=2&orbit=2';
import gallery from './media/longhorizon-3d/recordings.mjs?v=3';
import hammer from './media/longhorizon-3d/hammer.mjs';

const recordings = {...gallery, [hammer.src]:hammer};
const folder = 'media/longhorizon-3d/';
// Look across each recorded slot and down the long FMB peg to show contact.
const insets = {
  'lateral-motion-01.bin': {palmAngles:[-48,13]},
  'student-lateral.bin': {palmAngles:[-32,13], palmZoom:.8},
  'student-peg.bin': {palmAngles:[0,53], palmZoom:.8},
};
export const clips = Object.fromEntries(Object.entries(recordings).map(([src, { duration, task, file }]) => [
  src, {
    duration, center: [.5, 0, .4], radius: task === 'assembly' ? .95 : .82,
    ...insets[file],
  },
]));

// The carry export has one group per visual link, sometimes with multiple
// materials on the same track. The recorded URDF also has an unmeshed flange.
function articulate(T, root, links, nodes, meshes) {
  const byName = new Map(meshes.map(({ name, track }) => [name, nodes[track]]));
  byName.set('flange', new T.Group());
  const base = byName.get('base_link');
  base.name = 'base_link';
  root.add(base);
  const joints = [];
  for (const [name, spec] of Object.entries(links)) {
    const node = byName.get(name);
    byName.get(spec.parent).add(node);
    node.name = name;
    node.position.fromArray(spec.position);
    node.quaternion.fromArray(spec.rotation);
    if (spec.axis) {
      joints[spec.channel] = {
        node, rest: node.quaternion.clone(), axis: new T.Vector3().fromArray(spec.axis),
      };
    }
  }
  // Carry hides the upper arm in its hand camera. Here every link is visible.
  base.traverse(child => child.layers.set(0));
  return joints;
}

function workspace(T, root, shapes, bytes, wood) {
  const moving = [];
  let offset = 0;
  for (const { name, vertices, indices, color, roughness = .48, metalness = 0, opacity = 1 } of shapes) {
    const points = new Float32Array(bytes, offset, vertices * 6);
    offset += points.byteLength;
    const triangles = new Uint32Array(bytes, offset, indices);
    offset += triangles.byteLength;
    const buffer = new T.InterleavedBuffer(points, 6);
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.InterleavedBufferAttribute(buffer, 3, 0));
    geometry.setAttribute('normal', new T.InterleavedBufferAttribute(buffer, 3, 3));
    geometry.setIndex(new T.BufferAttribute(triangles, 1));
    if (name === 'table') {
      root.add(workbench(geometry,wood,.45));
      continue;
    }
    const material = new T.MeshStandardMaterial({color, roughness, metalness, opacity,
      transparent:opacity < 1, depthWrite:opacity === 1});
    const mesh = new T.Mesh(geometry, material);
    mesh.castShadow = opacity === 1;
    mesh.receiveShadow = true;
    // Different finishes on the same rigid link share one recorded pose.
    const link = moving.find(part => part.name === name);
    if (link) {
      link.add(mesh);
      continue;
    }
    mesh.name = name;
    root.add(mesh);
    moving.push(mesh);
  }
  if (offset !== bytes.byteLength) throw Error('Mismatched workspace geometry');
  return moving;
}

export async function mount({ THREE: T, scene, src, signal }) {
  const { task, ticks, file, partColor, shapes } = recordings[src];
  const motion = task === 'hammer' ? `${file}?v=${ticks}` : file;
  const [meta, robot, wood, model, geometry, samples] = await Promise.all([
    rigMetadata(), rigBytes(signal), woodPixels(signal),
    sceneAsset(folder + 'model.json', signal), sceneAsset(folder + task + '.bin', signal), sceneAsset(folder + motion, signal),
  ]);
  signal?.throwIfAborted();
  const root = new T.Group();
  const joints = articulate(T, root, model.links, usdLinks(meta, robot), meta.meshes);
  const parts = workspace(T, root, shapes ?? model[task], geometry, wood);
  if (task === 'assembly') {
    const [top, ...legs] = parts;
    finishFurniture(top, legs, root.getObjectByName('table').material.map, partColor);
  }
  if (task === 'nut') finishFasteners(parts[0], parts[1]);
  const poses = new Float32Array(samples);
  const stride = joints.length + parts.length * 7;
  if (poses.length !== ticks * stride || !poses.every(Number.isFinite)) {
    throw Error(`Invalid 3D recording: ${src}`);
  }

  // Exported rows already follow the 60 Hz movie clock, including trims
  // and the final frame's exact source tick. Keep native subframe milestones.
  function update(timeSeconds) {
    const tick = T.MathUtils.clamp(Math.floor(timeSeconds * 60 + .0001), 0, ticks - 1);
    let offset = tick * stride;
    for (const { node, axis, rest } of joints) {
      node.quaternion.setFromAxisAngle(axis, poses[offset++]).premultiply(rest);
    }
    for (const part of parts) {
      part.position.fromArray(poses, offset);
      part.quaternion.fromArray(poses, offset + 3).normalize();
      offset += 7;
    }
  }
  update(0);
  scene.add(root);
  return {
    update,
    // This flip brings the fingertips up to 1.26 m.
    headroom: file === 'assembly-camera-08.bin' ? .13 : 0,
    dispose() {
      scene.remove(root);
      const resources = new Set();
      root.traverse(node => {
        if (!node.isMesh) return;
        resources.add(node.geometry).add(node.material);
        for (const value of Object.values(node.material)) if (value?.isTexture) resources.add(value);
      });
      for (const resource of resources) resource.dispose();
    },
  };
}
