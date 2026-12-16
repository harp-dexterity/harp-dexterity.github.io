import * as T from './three.mjs';

// Coordinates are in each moving part's local metres. The photo's grain runs
// along V. Cut a different strip for each leg, running down its length.
export function finishFurniture(top, legs, map, stain) {
  for (const [index,mesh] of [top,...legs].entries()) {
    const {position,normal} = mesh.geometry.attributes;
    const uv = new T.BufferAttribute(new Float32Array(position.count*2),2);
    for (let i=0; i<position.count; ++i) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
      if (mesh === top) {
        // Oblique cut so the grain continues on the edges and inside the sockets.
        uv.setXY(i,.5+4.6*(x+.55*z),.54+4.8*(y+.65*z));
      } else {
        const end = Math.abs(normal.getZ(i))>.99;
        uv.setXY(i,index*.24-.10+4*(x+.8*y),.61+7*(end ? y : z));
      }
    }
    mesh.geometry.setAttribute('uv',uv);
    const {material} = mesh;
    material.setValues({map,bumpMap:map,bumpScale:.00016,roughness:.39});
    // The student recording specifies a green finish. Compensate for the
    // photo's mean linear brightness (~.25) when tinting that grain.
    if (mesh === top) material.color.setRGB(.53,.23,.12);
    else if (stain) material.color.fromArray(stain).multiplyScalar(4);
    else material.color.setRGB(1.55,.93,.51);
  }
}

// The same fine scratches break up the highlight and the surface normal.
// Seeded so a seek, a remount and the offline posters have the same finish.
function brushedMetal() {
  const size = 256, pixels = new Uint8Array(size*size*2);
  let seed = 37;
  function noise() {
    seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
    return seed / 2**32 - .5;
  }
  for (let y=0; y<size; ++y) {
    const line = 178 + 40*noise();
    let streak = 0;
    for (let x=0; x<size; ++x) {
      streak = .95*streak + 6*noise();
      const at = (y*size+x)*2;
      // Three samples bump height in R and roughness in G.
      pixels[at] = pixels[at+1] = line + streak + 16*noise();
    }
  }
  const map = new T.DataTexture(pixels,size,size,T.RGFormat);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.magFilter = T.LinearFilter;
  map.anisotropy = 4;
  map.generateMipmaps = map.needsUpdate = true;
  return map;
}

export function finishFasteners(post, nut) {
  const map = brushedMetal();
  // The plate and post share a mesh. The plate ends 12 mm below the local origin.
  const points = post.geometry.attributes.position;
  const tint = new T.BufferAttribute(new Uint8Array(points.count*3).fill(255),3,true);
  for (let i=0; i<points.count; ++i) {
    if (points.getZ(i) <= -.012 + 1e-6) tint.setXYZ(i,.23,.27,.32);
  }
  post.geometry.setAttribute('color',tint);
  post.material.vertexColors = true;
  for (const mesh of [post,nut]) {
    const {position,normal} = mesh.geometry.attributes;
    const uv = new T.BufferAttribute(new Float32Array(position.count*2),2);
    for (let i=0; i<position.count; ++i) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
      // Turned rings on the nut faces, horizontal brushing on the flats.
      let v = z;
      if (Math.abs(normal.getZ(i))>.99) v = mesh === nut ? Math.hypot(x,y) : y;
      uv.setXY(i,16*(x+.36*y),32*v);
    }
    mesh.geometry.setAttribute('uv',uv);
    mesh.material.setValues({
      color:mesh === nut ? 0xffce80 : 0xc5cdd7, metalness:.89,
      roughness:mesh === nut ? .49 : .55, roughnessMap:map, bumpMap:map, bumpScale:.000027,
    });
  }
}
