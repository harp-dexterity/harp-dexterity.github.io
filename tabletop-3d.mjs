import { rigBytes, rigMetadata, sceneAsset } from './rig.mjs';
import { usdLinks } from './scene.mjs?v=axes1&studio=2&orbit=2';
import { woodPixels, workbench } from './bench.mjs';
import { finishFurniture } from './finishes.mjs';
import { clips, props } from './media/tabletop-3d/index.mjs?v=2';

export { clips };
export const filmAngles = [32,19]; // Wide camera azimuth and elevation, degrees.

// One immutable mesh/material set for both films; only the transforms are cloned.
let template, users = 0;
function model(T, meta, robot, bytes, wood) {
  const nodes = usdLinks(meta, robot);
  for (const part of meta.meshes) nodes[part.track].name = part.name;
  nodes[0].name = 'leg';
  nodes[1].name = 'board';
  nodes.push(new T.Group());
  nodes.at(-1).name = 'goal';
  const root = new T.Group();
  root.add(...nodes);
  const samples = new Map();
  let offset = 0;
  for (const [src, {duration}] of Object.entries(clips)) {
    const data = new Float32Array(bytes, offset, Math.round(duration * 60) * nodes.length * 7);
    if (!data.every(Number.isFinite)) throw Error(`Invalid tabletop trajectory: ${src}`);
    samples.set(src, data);
    offset += data.byteLength;
  }
  const furniture = {};
  for (const spec of props) {
    const vertices = new Float32Array(bytes, offset, spec.vertices * 8);
    offset += vertices.byteLength;
    const indices = new Uint32Array(bytes, offset, spec.indices);
    offset += indices.byteLength;
    const geometry = new T.BufferGeometry();
    const buffer = new T.InterleavedBuffer(vertices, 8);
    geometry.setAttribute('position', new T.InterleavedBufferAttribute(buffer, 3, 0));
    geometry.setAttribute('normal', new T.InterleavedBufferAttribute(buffer, 3, 3));
    geometry.setIndex(new T.BufferAttribute(indices, 1));
    if (spec.name === 'table') {
      const table = workbench(geometry,wood,spec.roughness);
      table.castShadow = true;
      root.add(table); // The wood surface is already in world coordinates.
      continue;
    }
    const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial());
    mesh.castShadow = mesh.receiveShadow = true;
    furniture[spec.name] = mesh;
    nodes[spec.track].add(mesh);
  }
  if (offset !== bytes.byteLength) throw Error('Mismatched tabletop geometry');
  finishFurniture(furniture.board,[furniture.leg],root.getObjectByName('table').material.map);
  // All links are visible here, including the carry viewer's palm-view exclusions.
  root.traverse(node => node.layers.set(0));
  return {root, samples, tracks:nodes.length};
}

export async function mount({THREE, scene, src, signal}) {
  if (!Object.hasOwn(clips, src)) throw Error(`Unknown tabletop recording: ${src}`);
  if (!template) {
    const [meta, robot, bytes, wood] = await Promise.all([
      rigMetadata(), rigBytes(signal), sceneAsset('media/tabletop-3d/scene.bin?v=2',signal), woodPixels(signal),
    ]);
    signal?.throwIfAborted();
    template ??= model(THREE, meta, robot, bytes, wood);
  }
  users++;
  const base = template;
  const root = base.root.clone();
  const nodes = root.children.slice(0, base.tracks);
  const anchors = {object:nodes[0], goal:nodes.at(-1)};
  const data = base.samples.get(src);
  const last = Math.round(clips[src].duration * 60) - 1;
  let disposed = false;
  function update(seconds) {
    // Image n is post-action sample n, presented at n/60. Hold the last image.
    const tick = Math.max(0, Math.min(last, Math.floor(seconds * 60 + 1e-4)));
    if (!Number.isFinite(tick)) throw Error(`Invalid tabletop time: ${seconds}`);
    let at = tick * nodes.length * 7;
    for (const node of nodes) {
      node.position.fromArray(data, at);
      node.quaternion.fromArray(data, at + 3).normalize();
      at += 7;
    }
    return anchors;
  }
  update(0);
  scene.add(root);
  return {update, dispose() {
    if (disposed) return;
    disposed = true;
    root.removeFromParent();
    if (--users) return;
    template = null;
    const assets = new Set();
    base.root.traverse(node => {
      if (!node.isMesh) return;
      assets.add(node.geometry).add(node.material);
      for (const map of Object.values(node.material)) if (map?.isTexture) assets.add(map);
    });
    for (const asset of assets) asset.dispose();
  }};
}
