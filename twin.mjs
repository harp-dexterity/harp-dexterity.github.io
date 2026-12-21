import * as T from './three.mjs';
import { orient } from './scene.mjs?v=axes1&studio=2&orbit=2';
import { recording } from './media.mjs?v=library1';
import films from './media/films/index.mjs';

// One shared set of link-local meshes. Each film has its own ordered world transforms.
function unpack(scene, bytes) {
  const length = new DataView(bytes).getUint32(0, true);
  const {meshes, runs} = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, length)));
  let offset = 4 + length;
  const links = new Map();
  const palette = {dbe2ea:0xeeeae1, '63ecff':0x494744, c6d1da:0xebe5da, '323947':0x484542, dee4e9:0xded4c2};
  for (const [group, link, color, vertices, indices, opacity = 1] of meshes) {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(bytes, offset, vertices * 3), 3));
    offset += vertices * 12;
    geometry.setIndex(new T.BufferAttribute(new Uint16Array(bytes, offset, indices), 1));
    offset += Math.ceil(indices / 2) * 4;
    geometry.computeVertexNormals();
    let tint = palette[color] ?? parseInt(color,16);
    if (group === 'assembly') tint = 0xc99660;
    const material = new T.MeshLambertMaterial({color:tint, opacity, transparent:opacity < 1});
    const mesh = new T.Mesh(geometry, material);
    // A fine ink silhouette separates the light arm from the paper background.
    if (group === 'robot') {
      const ink = new T.MeshBasicMaterial({color:0x483e36, side:T.BackSide});
      ink.onBeforeCompile = shader => {
        shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = position + normal * 0.0025;');
      };
      mesh.add(new T.Mesh(geometry, ink));
    }
    const id = `${group}/${link}`;
    if (!links.has(id)) {
      const node = new T.Group();
      node.visible = group === 'static';
      links.set(id, node);
      scene.add(node);
    }
    links.get(id).add(mesh);
  }
  for (const [id, run] of Object.entries(runs)) {
    if (run.frames !== films.runs[id].frames) throw Error(`Frame mismatch for ${id}`);
    run.nodes = run.links.map(link => links.get(`robot/${link}`) ?? links.get(`${run.task}/${link}`));
    run.stride = run.nodes.length * 7;
    run.poses = new Float32Array(bytes, offset, run.stride * run.frames);
    offset += run.poses.byteLength;
  }
  if (offset !== bytes.byteLength) throw Error('Mismatched 3D replay pack');
  return runs;
}

// Keep one tube ring per film frame so seeks reveal exactly the preceding half-second.
function trail(scene, run, link, color, radius) {
  const base = run.links.indexOf(link) * 7;
  const path = Array.from({length:run.frames}, (_, i) =>
    new T.Vector3().fromArray(run.poses, i * run.stride + base));
  const curve = new T.CatmullRomCurve3(path);
  curve.getPointAt = curve.getPoint;
  curve.getTangentAt = curve.getTangent;
  const material = new T.MeshBasicMaterial({color, depthTest:false});
  const line = new T.Mesh(new T.TubeGeometry(curve, path.length - 1, radius * .28, 6), material);
  const indicesPerFrame = line.geometry.index.count / (path.length - 1);
  const dot = new T.Mesh(new T.SphereGeometry(radius,16,12), material);
  line.renderOrder = 1;
  dot.renderOrder = 2;
  scene.add(line,dot);
  return (frame, visible) => {
    dot.visible = line.visible = visible;
    if (!visible) return;
    // A cut between trials isn't a path the robot travelled.
    const start = run.cuts?.findLast(cut => cut <= frame) ?? 0;
    const first = Math.max(start, frame - Math.round(films.fps / 2));
    dot.position.copy(path[frame]);
    line.geometry.setDrawRange(first * indicesPerFrame, (frame - first) * indicesPerFrame);
  };
}

export async function mount(panel) {
  const canvas = panel.querySelector('canvas');
  const context = canvas.getContext('webgl2', {antialias:true});
  if (!context) throw Error('WebGL 2 unavailable');
  const scene = new T.Scene();
  const runs = unpack(scene, await recording('media/films/twin.bin.gz'));
  const renderer = new T.WebGLRenderer({canvas, context, antialias:true});
  renderer.setClearColor(0xf8f5ee);
  const camera = new T.OrthographicCamera();
  const sun = new T.DirectionalLight(0xfff7ed, 2.1);
  sun.position.set(2,-3,5);
  scene.add(sun, new T.HemisphereLight(0xfffdf9, 0xc0b6aa, 1.85));
  const grid = new T.GridHelper(1.22, 16, 0xbdb3a5, 0xcac1b4);
  grid.rotation.x = Math.PI / 2;
  grid.scale.x = .735 / 1.22;
  grid.position.set(.585, 0, .2302);
  scene.add(grid);
  for (const run of Object.values(runs)) {
    run.traces = new T.Group();
    run.traces.visible = false;
    scene.add(run.traces);
    run.palm = trail(run.traces, run, 'right_hand_C_MC', 0xe04b19, .018);
    run.thumb = trail(run.traces, run, 'right_thumb_elastomer', 0xe04b19, .006);
    run.index = trail(run.traces, run, 'right_index_elastomer', 0x087ca8, .006);
  }
  const [wide, close] = panel.querySelectorAll('button');
  const target = new T.Vector3();
  let current, frame, detail = false, yaw = -1.05, pitch = .38;
  function paint() {
    const {nodes, links} = current;
    current.palm(frame,!detail);
    current.thumb(frame,detail);
    current.index(frame,detail);
    if (detail) {
      target.copy(nodes[links.indexOf('right_thumb_elastomer')].position)
        .lerp(nodes[links.indexOf('right_index_elastomer')].position,.5);
    } else target.set(.41,0,.38);
    orient(camera, canvas.width / canvas.height, detail ? .33 : 1.06, target, yaw, pitch);
    renderer.render(scene, camera);
  }
  function reset() {
    yaw = detail ? -.32 : -1.05;
    pitch = detail ? .5 : .38;
    paint();
  }
  for (const button of [wide,close]) button.onclick = () => {
    detail = button === close;
    wide.setAttribute('aria-pressed', !detail);
    close.setAttribute('aria-pressed', detail);
    reset();
  };
  canvas.title = 'Recorded paths · Drag to rotate · Double-click to reset';
  close.title = 'Thumb (orange) and index finger (blue)';
  canvas.ondblclick = reset;
  canvas.onpointerdown = e => canvas.setPointerCapture(e.pointerId);
  function rotate(dx, dy) {
    yaw -= dx;
    pitch = T.MathUtils.clamp(pitch + dy,.04,1.5);
    paint();
  }
  canvas.onpointermove = e => {
    if (canvas.hasPointerCapture(e.pointerId)) rotate(e.movementX*.014, e.movementY*.014);
  };
  canvas.onkeydown = e => {
    const change = {ArrowLeft:[-.2,0],ArrowRight:[.2,0],ArrowUp:[0,.15],ArrowDown:[0,-.15]};
    if (e.key === 'Home') reset();
    else if (change[e.key]) rotate(...change[e.key]);
    else return;
    e.preventDefault();
  };
  return (key, next) => {
    if (current === runs[key] && frame === next) return;
    if (key === 'lateral') {
      const wood = next < runs[key].cuts[1];
      if (current !== runs[key] || wood !== (frame < current.cuts[1])) {
        const {links,nodes} = runs[key];
        nodes[links.indexOf('board')].children[0].material.color.setHex(wood ? 0x8c4f29 : 0x535459);
        nodes[links.indexOf('object')].children[0].material.color.setHex(wood ? 0xebc996 : 0x338bd1);
      }
    }
    if (current !== runs[key]) {
      if (current) {
        current.traces.visible = false;
        current.nodes.forEach(node => { node.visible = false; });
      }
      current = runs[key];
      current.traces.visible = true;
      current.nodes.forEach(node => { node.visible = true; });
    }
    frame = next;
    let offset = frame * current.stride;
    for (const node of current.nodes) {
      node.position.fromArray(current.poses,offset);
      node.quaternion.fromArray(current.poses,offset+3);
      offset += 7;
    }
    paint();
  };
}
