import * as T from './three.mjs';
import {sceneAsset} from './rig.mjs';
import {woodUV} from './scene.mjs?v=axes1&studio=2&orbit=2';

// Share decoded pixels, not disposable GPU resources, across replay contexts.
let pixels;
export async function woodPixels(signal) {
  if (!pixels) {
    const bytes = await sceneAsset('media/plate-3d/wood.bin.gz?v=1', signal);
    if (bytes.byteLength !== 1024*640*4) throw Error('Invalid wood texture dimensions');
    pixels = new Uint8Array(bytes);
  }
  return pixels;
}

export function workbench(geometry, wood, roughness) {
  woodUV(geometry);
  const map = new T.DataTexture(wood,1024,640);
  map.colorSpace = T.SRGBColorSpace;
  map.generateMipmaps = map.needsUpdate = true;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.magFilter = T.LinearFilter;
  map.anisotropy = 4;
  const table = new T.Mesh(geometry,new T.MeshStandardMaterial({map,roughness}));
  table.name = 'table';
  table.receiveShadow = true;
  return table;
}
