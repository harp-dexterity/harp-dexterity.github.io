import * as T from './three.mjs';
import { projectFrames } from './frames.mjs?v=axes1';
import { carryGoals } from './media/frames/index.mjs?v=axes1';

// Softbox reflections keep the metallic USD surfaces readable while orbiting.
export function studio() {
  const width = 256,
    height = 128;
  const pixels = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / width,
        v = y / height;
      const key = u > .53 && u < .72 && v > .56 && v < .84;
      const edge = u > .12 && u < .17 && v > .37 && v < .76;
      const light = key ? 3.6 : edge ? 4.2 : v < .43 ? .26 : .065;
      pixels.set([light, light * (key ? .96 : 1.03), light * (key ? .91 : 1.1), 1], 4 * (y * width + x));
    }
  }
  const env = new T.DataTexture(pixels, width, height, T.RGBAFormat, T.FloatType);
  env.mapping = T.EquirectangularReflectionMapping;
  env.needsUpdate = true;
  return env;
}

// The 10 cm reference grid needs a finite footprint in screen space even
// when viewed almost edge-on. Fade into the studio, not a hard plane edge.
const backdrop = 0xf1f2f3;
function studioFloor(receiveShadow) {
  const floor = new T.Mesh(new T.PlaneGeometry(3, 3), new T.ShaderMaterial({
    uniforms: {paper: {value: new T.Color(backdrop)}},
    vertexShader: `
      varying vec2 ground;
      void main() {
        ground = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform vec3 paper;
      varying vec2 ground;
      void main() {
        vec2 cell = ground * 10.;
        vec2 width = fwidth(cell);
        vec2 d = abs(fract(cell + .5) - .5);
        vec2 lines = 1. - smoothstep(vec2(.003), .012 + width, d);
        float grid = max(lines.x, lines.y) * (1. - smoothstep(.1, .55, length(width)));
        float light = 1. - smoothstep(.2, 1.45, length(ground - vec2(.15, 0.)));
        float contact = 1. - smoothstep(.085, .18, length(ground));
        vec3 tint = vec3(.17,.145,.12) * light * (.68 + grid) + .42 * contact;
        gl_FragColor = vec4(paper - tint, 1.);
        #include <colorspace_fragment>
      }`,
  }));
  floor.position.z = -.0121;
  floor.layers.set(1);
  if (!receiveShadow) return floor;
  const shadow = new T.Mesh(floor.geometry, new T.ShadowMaterial({
    color:0x344154, opacity:.16, depthWrite:false,
    polygonOffset:true, polygonOffsetFactor:-1, polygonOffsetUnits:-1,
  }));
  shadow.receiveShadow = true;
  shadow.layers.set(1);
  floor.add(shadow);
  return floor;
}

// Fold the photo over each vertical edge at the top's metres-per-texel.
// The film's planar XY mapping alone collapses each side to a single line.
export function woodUV(geometry) {
  geometry.computeBoundingBox();
  const {min,max} = geometry.boundingBox;
  const {position,normal} = geometry.attributes;
  const uv = new T.BufferAttribute(new Float32Array(position.count*2),2);
  for (let i=0; i<position.count; ++i) {
    const depth = max.z-position.getZ(i);
    uv.setXY(i,
      (position.getY(i)-min.y-normal.getY(i)*depth)/(max.y-min.y),
      (position.getX(i)-min.x-normal.getX(i)*depth)/(max.x-min.x));
  }
  geometry.setAttribute('uv',uv);
}

// Other films share the USD visual links but supply their own world transforms.
export function usdLinks(meta, bytes) {
  const nodes = Array.from({ length: meta.tracks }, () => new T.Group());
  let offset = (meta.keys.at(-1) + 1) * meta.tracks * 7 * Float32Array.BYTES_PER_ELEMENT;
  function readTexture(spec) {
    const width = spec.size * spec.tiles;
    const pixels = new Uint8Array(bytes, offset, width * spec.size * 4);
    offset += pixels.byteLength;
    const map = new T.DataTexture(pixels, width, spec.size);
    map.generateMipmaps = true;
    map.minFilter = T.LinearMipmapLinearFilter;
    map.magFilter = T.LinearFilter;
    map.anisotropy = 4;
    map.needsUpdate = true;
    return map;
  }
  const materials = new Map();
  for (const [name, spec] of Object.entries(meta.materials)) {
    const material = new T.MeshStandardMaterial();
    if (spec.tiles) {
      material.map = readTexture(spec);
      material.map.colorSpace = T.SRGBColorSpace;
      material.normalMap = readTexture(spec);
      material.normalScale.set(1, -1);
      const orm = readTexture(spec);
      material.aoMap = material.roughnessMap = material.metalnessMap = orm;
      material.metalness = 1;
    } else {
      material.color.fromArray(spec.color);
      if (spec.emission) material.emissive.fromArray(spec.emission);
      else {
        material.roughness = spec.roughness;
        material.metalness = spec.metalness;
      }
    }
    materials.set(name, material);
  }
  for (const part of meta.meshes) {
    const shape = new T.BufferGeometry();
    const material = materials.get(part.material);
    const stride = material.map ? 8 : 3;
    const points = new Float32Array(bytes, offset, part.vertices * stride);
    offset += points.byteLength;
    const faces = new Uint32Array(bytes, offset, part.indices);
    offset += faces.byteLength;
    const buffer = new T.InterleavedBuffer(points, stride);
    shape.setAttribute('position', new T.InterleavedBufferAttribute(buffer, 3, 0));
    shape.setIndex(new T.BufferAttribute(faces, 1));
    if (material.map) {
      shape.setAttribute('normal', new T.InterleavedBufferAttribute(buffer, 3, 3));
      shape.setAttribute('uv', new T.InterleavedBufferAttribute(buffer, 2, 6));
    } else shape.computeVertexNormals();
    const partMesh = new T.Mesh(shape, material);
    partMesh.castShadow = partMesh.receiveShadow = true;
    if (/^(base_link|link[1-5])$/.test(part.name)) partMesh.layers.set(1);
    nodes[part.track].name = part.name;
    nodes[part.track].add(partMesh);
  }
  if (offset !== bytes.byteLength) throw Error('Mismatched trajectory and geometry');
  return nodes;
}

export function lightStudio(scene, environment, {floorShadows=true} = {}) {
  scene.environment = environment;
  scene.environmentRotation.x = Math.PI / 2;
  const sky = new T.HemisphereLight(0xfffaf4, 0xd5deed, .72);
  sky.position.set(0, 0, 1);
  const key = new T.DirectionalLight(0xfff6eb, 2.25);
  key.position.set(1.6, -1.55, 3.8);
  key.target.position.set(.28, 0, .4);
  key.castShadow = true;
  Object.assign(key.shadow.camera, {left:-.8, right:.8, bottom:-.8, top:.8, near:2.8, far:5});
  key.shadow.mapSize.set(1536, 1536);
  key.shadow.normalBias = .0012;
  key.shadow.bias = -.00015;
  const rim = new T.DirectionalLight(0xd2e4ff, 1.15);
  rim.position.set(-1, 2, 1);
  const fill = new T.DirectionalLight(0xfffaf5, .82);
  fill.position.set(2, .8, -.4);
  const floor = studioFloor(floorShadows);
  scene.add(sky, key, key.target, rim, fill, floor);
  return () => {
    key.shadow.dispose();
    floor.geometry.dispose();
    floor.traverse(part => part.material.dispose());
  };
}

export function orient(camera, aspect, span, target, yaw, pitch) {
  const half = span / (2 * Math.min(1, aspect));
  Object.assign(camera, {
    left: -half * aspect,
    right: half * aspect,
    top: half,
    bottom: -half,
    near: 0.01,
    far: 6,
  });
  camera.updateProjectionMatrix();
  const direction = new T.Vector3(
    Math.cos(yaw) * Math.cos(pitch),
    Math.sin(yaw) * Math.cos(pitch),
    Math.sin(pitch),
  );
  camera.up.set(0, 0, 1);
  camera.position.copy(target).addScaledVector(direction, 2);
  camera.lookAt(target);
}

const homePitch = T.MathUtils.degToRad(29);

// Fit the front edge to 92% of the width at home. Ease out to the entire
// recording's bounding sphere during an orbit, without following the motion.
export function workspaceView(table, center, radius, lift) {
  const distance = 3;
  const front = new T.Vector3(.5,0,.5+lift);
  const edge = new T.Box3().setFromObject(table).max;
  const depth = distance - (edge.x-front.x)*Math.cos(homePitch) - (edge.z-front.z)*Math.sin(homePitch);
  const halfWidth = edge.y/(.92*depth);
  const halfHeight = Math.max(halfWidth*352/432,(.6+lift)/distance);
  const orbitGate = 1.02*Math.tan(Math.asin(radius/distance));
  const focus = new T.Vector3();
  return (camera, aspect, yaw, pitch) => {
    const turn = T.MathUtils.smoothstep(Math.hypot(2*Math.sin(yaw/2),pitch-homePitch),0,Math.PI/4);
    const gate = Math.max(halfWidth/aspect,halfHeight);
    const span = T.MathUtils.lerp(gate,orbitGate/Math.min(1,aspect),turn);
    focus.lerpVectors(front,center,turn);
    camera.aspect = aspect;
    camera.fov = T.MathUtils.radToDeg(2*Math.atan(span));
    camera.updateProjectionMatrix();
    camera.position.set(Math.cos(yaw)*Math.cos(pitch),Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch))
      .multiplyScalar(distance).add(focus);
    camera.lookAt(focus);
  };
}

// Translate with the grasp, but leave the orbit in world space so wrist turns
// remain visible. Averaging the pads keeps a single moving finger from steering
// the shot, and gives the same framing on a seek as during uninterrupted play.
export function handView(scene) {
  const palm = scene.getObjectByName('right_hand_C_MC');
  if (!palm) return;
  const pads = ['thumb','index','middle','ring','pinky'].map(finger =>
    scene.getObjectByName(`right_${finger}_elastomer`));
  const center = new T.Vector3(), point = new T.Vector3();
  return (camera, aspect, yaw, pitch) => {
    center.set(0,0,0);
    for (const pad of pads) center.add(pad.getWorldPosition(point));
    center.divideScalar(pads.length).lerp(palm.getWorldPosition(point), .3);
    orient(camera, aspect, .24, center, yaw, pitch);
  };
}

export function createReplay(meta, bytes, bench) {
  const { keys, tracks, dimensions } = meta;
  const scene = new T.Scene();
  const nodes = usdLinks(meta, bytes);
  const samples = new Float32Array(bytes, 0, (keys.at(-1) + 1) * tracks * 7);
  const { radius, height } = dimensions;
  const shell = new T.CapsuleGeometry(radius, height, 16, 48);
  shell.rotateX(Math.PI / 2);
  const texture = new Uint8Array(512 * 256 * 4);
  for (let row = 0; row < 256; ++row) {
    for (let col = 0; col < 512; ++col) {
      const stripe = Math.abs(row - 128) < 7 || (Math.abs(col - 256) < 8 && row > 128);
      texture.set(stripe ? [255, 241, 196, 255] : [245, 79, 26, 255], 4 * (row * 512 + col));
    }
  }
  const map = new T.DataTexture(texture, 512, 256);
  map.colorSpace = T.SRGBColorSpace;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  const capsule = new T.Mesh(shell, new T.MeshStandardMaterial({ map, roughness:.54 }));
  capsule.castShadow = capsule.receiveShadow = true;
  nodes[0].add(capsule);
  bench.layers.set(1);
  scene.add(...nodes, bench);
  lightStudio(scene, studio(), {floorShadows:false});
  const path = [];
  for (let frame = 0; frame <= keys.at(-1); ++frame) {
    path.push(new T.Vector3().fromArray(samples, frame * tracks * 7));
  }
  // A WebGL line becomes subpixel on dense displays. Give the trace a
  // physical width, with one ring per recorded tick, not per unit of length.
  const route = new T.CatmullRomCurve3(path);
  route.getPointAt = route.getPoint;
  route.getTangentAt = route.getTangent;
  const sides = 8;
  const trail = new T.Mesh(
    new T.TubeGeometry(route, path.length - 1, .00165, sides),
    new T.MeshBasicMaterial({ color: 0x2970af, toneMapped:false }),
  );
  trail.layers.set(1);
  scene.add(trail);
  const follow = handView(scene);
  // The full 882-frame mesh and tabletop envelope has radius 0.928 m.
  const workspace = workspaceView(bench, new T.Vector3(.403,0,.419), .93, .04);
  function relative(frame) {
    const index = 7 * tracks * frame;
    return new T.Quaternion()
      .fromArray(samples, index + meta.palm * 7 + 3)
      .normalize()
      .invert()
      .multiply(new T.Quaternion().fromArray(samples, index + 3).normalize());
  }
  function pose(frame) {
    nodes.forEach((node, i) => {
      const index = 7 * (frame * tracks + i);
      node.position.fromArray(samples, index);
      node.quaternion.fromArray(samples, index + 3).normalize();
    });
    trail.geometry.setDrawRange(0, frame * sides * 6);
    const phase = keys.slice(1).findIndex((end) => frame <= end);
    const angle = T.MathUtils.radToDeg(relative(keys[phase]).angleTo(relative(frame)));
    return { phase, angle };
  }
  const world = new T.PerspectiveCamera(40,1,.03,9),
    hand = new T.OrthographicCamera();
  world.up.set(0,0,1);
  world.layers.enable(1);
  const goal = new T.Group();
  let shadowFrame;
  function render(renderer, frame, views, detail = true, overlay, inset) {
    const state = pose(frame);
    // Lights are fixed: the palm view and orbits of a paused pose share one shadow map.
    if (renderer.isWebGLRenderer) {
      renderer.toneMapping = T.NeutralToneMapping;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = T.PCFSoftShadowMap;
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = shadowFrame !== frame;
      shadowFrame = frame;
    }
    if (overlay) {
      const sample = carryGoals.findLast(([start]) => start <= frame);
      goal.position.fromArray(sample, 1);
      goal.quaternion.fromArray(sample, 4).normalize();
    }
    const { width, height } = renderer.domElement;
    // Offline sheets need two separate cells. The player keeps the full film
    // gate and draws the hand over it, in the same top-origin box as the axes.
    const cells = [{x:0, y:0, width, height}];
    if (detail && inset) cells.push(inset);
    else if (detail) {
      const stacked = height > width;
      const w = stacked ? width : Math.floor(width/2);
      const h = stacked ? Math.ceil(height/2) : height;
      cells[0] = {x:0, y:0, width:w, height:h};
      cells.push({x:stacked ? 0 : w, y:stacked ? h : 0, width:stacked ? w : width-w, height:stacked ? height-h : h});
    }
    renderer.setScissorTest(true);
    cells.forEach(({x, y, width:w, height:h}, i) => {
      const camera = i ? hand : world;
      if (i) follow(camera, w / h, ...views[i]);
      else workspace(camera, w / h, ...views[i]);
      renderer.setViewport(x, height-y-h, w, h);
      renderer.setScissor(x, height-y-h, w, h);
      renderer.setClearColor(i ? 0xe3e8ed : backdrop);
      renderer.render(scene, camera);
      overlay?.(projectFrames(camera, nodes[0], goal, w, h, i ? .041 : .10), x, y, w, h);
    });
    return state;
  }
  return { render, pose };
}

export function defaultViews() {
  return [
    [0, homePitch],
    [0.23, 0.15],
  ];
}
