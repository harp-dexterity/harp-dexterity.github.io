// three.js view of a MuJoCo model: visual geom groups 0-2 (collision group 3 hidden unless toggled), mesh normals
// from the model, dark studio backdrop with a grid floor and a wood table, headlight plus a shadow-casting key light.
// Usage: const view = createView(container, model, mj); each frame view.update(geomXpos, geomXmat); view.render().
import * as THREE from "three";
import { OrbitControls } from "../vendor/three/OrbitControls.js";
import { RoomEnvironment } from "../vendor/three/RoomEnvironment.js";

const BACKDROP = 0x10131a;

export function createView(container, model, mj, { includeGeom = null, shadowSize = 4096 } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BACKDROP);
  scene.fog = new THREE.Fog(BACKDROP, 3.2, 7);
  // Image-based lighting so the Isaac OmniPBR metals/plastics read correctly.
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.45;
  const camera = new THREE.PerspectiveCamera(40, container.clientWidth / container.clientHeight, 0.01, 30);
  camera.up.set(0, 0, 1);
  camera.position.set(1.95, -1.25, 1.2);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0.42, 0, 0.38);
  controls.enableDamping = true;
  controls.update();

  scene.add(new THREE.HemisphereLight(0xdde8ff, 0x303030, 1.2));
  const head = new THREE.DirectionalLight(0xffffff, 0.6);   // MuJoCo headlight follows the camera
  camera.add(head);
  scene.add(camera);
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(0.9, -0.6, 2.4);
  key.target.position.set(0.5, 0, 0.2);
  key.castShadow = true;
  key.shadow.mapSize.set(shadowSize, shadowSize);
  key.shadow.bias = -0.0002;
  key.shadow.normalBias = 0.002;
  Object.assign(key.shadow.camera, { left: -1.2, right: 1.2, top: 1.2, bottom: -1.2, near: 0.5, far: 5 });
  scene.add(key, key.target);

  const meshCache = new Map();
  function meshGeometry(id) {
    // Non-indexed so MuJoCo's per-face-corner normals (mesh_facenormal) keep hard CAD edges sharp.
    if (meshCache.has(id)) return meshCache.get(id);
    const va = model.mesh_vertadr[id], fa = model.mesh_faceadr[id], fn = model.mesh_facenum[id];
    const na = model.mesh_normaladr[id];
    const V = model.mesh_vert, N = model.mesh_normal, F = model.mesh_face, FN = model.mesh_facenormal;
    const pos = new Float32Array(9 * fn), nor = new Float32Array(9 * fn);
    for (let f = 0; f < fn; f++) for (let k = 0; k < 3; k++) {
      const v = va + F[3 * (fa + f) + k], n = na + FN[3 * (fa + f) + k], o = 9 * f + 3 * k;
      pos[o] = V[3 * v]; pos[o + 1] = V[3 * v + 1]; pos[o + 2] = V[3 * v + 2];
      nor[o] = N[3 * n]; nor[o + 1] = N[3 * n + 1]; nor[o + 2] = N[3 * n + 2];
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    meshCache.set(id, g);
    return g;
  }

  const T = mj.mjtGeom, objects = [];
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x1a1f2a, roughness: 0.9, metalness: 0.0, envMapIntensity: 0.15 });
  const grid = new THREE.GridHelper(6, 60, 0x39435a, 0x262d3c);
  grid.rotateX(Math.PI / 2);
  grid.position.z = 0.001;
  grid.raycast = () => {};   // decoration only: line picking has a wide threshold and would steal drags
  scene.add(grid);
  const wood = new THREE.TextureLoader().load(new URL("../../media/wood.jpg", import.meta.url).href);
  wood.colorSpace = THREE.SRGBColorSpace;
  wood.anisotropy = 8;
  const tableGeom = mj.mj_name2id(model, mj.mjtObj.mjOBJ_GEOM.value, "table");
  for (let i = 0; i < model.ngeom; i++) {
    if (includeGeom && !includeGeom(i)) continue;
    const type = model.geom_type[i], group = model.geom_group[i];
    const s = model.geom_size.subarray(3 * i, 3 * i + 3), rgba = model.geom_rgba.subarray(4 * i, 4 * i + 4);
    let geometry;
    if (type === T.mjGEOM_PLANE.value) geometry = new THREE.PlaneGeometry(4.8, 4.8);
    else if (type === T.mjGEOM_BOX.value) geometry = new THREE.BoxGeometry(2 * s[0], 2 * s[1], 2 * s[2]);
    else if (type === T.mjGEOM_SPHERE.value) geometry = new THREE.SphereGeometry(s[0], 32, 24);
    else if (type === T.mjGEOM_CAPSULE.value) geometry = new THREE.CapsuleGeometry(s[0], 2 * s[1], 12, 24).rotateX(Math.PI / 2);
    else if (type === T.mjGEOM_CYLINDER.value) geometry = new THREE.CylinderGeometry(s[0], s[0], 2 * s[1], 40).rotateX(Math.PI / 2);
    else if (type === T.mjGEOM_MESH.value) geometry = meshGeometry(model.geom_dataid[i]);
    else continue;
    const transparent = rgba[3] < 1;
    const material = type === T.mjGEOM_PLANE.value ? floorMat : i === tableGeom ? new THREE.MeshStandardMaterial({ map: wood, roughness: 0.72 })
      : new THREE.MeshStandardMaterial({
      color: new THREE.Color().setRGB(rgba[0], rgba[1], rgba[2], THREE.SRGBColorSpace),
      roughness: type === T.mjGEOM_MESH.value ? 0.38 : 0.6, metalness: type === T.mjGEOM_MESH.value ? 0.15 : 0.0,
      transparent, opacity: rgba[3], depthWrite: !transparent,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = !transparent && type !== T.mjGEOM_PLANE.value;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.visible = group <= 2;
    mesh.userData = { geom: i, group, scale: new THREE.Matrix4(), size0: Array.from(s) };
    scene.add(mesh);
    objects.push(mesh);
  }

  const byGeom = new Map(objects.map(o => [o.userData.geom, o]));
  const m4 = new THREE.Matrix4();
  function update(xpos, xmat) {
    for (const o of objects) {
      const i = o.userData.geom;
      m4.set(xmat[9 * i], xmat[9 * i + 1], xmat[9 * i + 2], xpos[3 * i],
             xmat[9 * i + 3], xmat[9 * i + 4], xmat[9 * i + 5], xpos[3 * i + 1],
             xmat[9 * i + 6], xmat[9 * i + 7], xmat[9 * i + 8], xpos[3 * i + 2],
             0, 0, 0, 1);
      o.matrix.multiplyMatrices(m4, o.userData.scale);
    }
  }
  function onResize() {
    renderer.setSize(container.clientWidth, container.clientHeight);
    camera.aspect = container.clientWidth / container.clientHeight;
    camera.updateProjectionMatrix();
  }
  addEventListener("resize", onResize);
  // The site's robot (tools/pack_robot.py): simplified USD artist meshes with albedo / normal / ORM atlases, one
  // group per URDF link in the link frame, posed from MuJoCo body xpos/xquat. Replaces the MJCF's robot drawing.
  async function loadRobot(base) {
    const gunzip = async r => new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    const [index, bytes] = await Promise.all([fetch(base + "data/robot.json").then(r => r.json()), fetch(base + "data/robot.bin.gz").then(gunzip)]);
    const loader = new THREE.TextureLoader();
    const texture = (file, srgb) => {
      const t = loader.load(base + file);
      t.flipY = false;   // the atlases are stored in the USD's UV orientation
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.anisotropy = 8;
      return t;
    };
    const materials = new Map();
    for (const [name, spec] of Object.entries(index.materials)) {
      const m = new THREE.MeshStandardMaterial();
      if (spec.textures) {
        m.map = texture(spec.textures.albedo, true);
        m.normalMap = texture(spec.textures.normal, false);
        m.normalScale.set(1, -1);
        m.aoMap = m.roughnessMap = m.metalnessMap = texture(spec.textures.orm, false);
        m.metalness = 1;
      } else {
        m.color.fromArray(spec.color);
        if (spec.emission) m.emissive.fromArray(spec.emission);
        else Object.assign(m, { roughness: spec.roughness, metalness: spec.metalness });
      }
      materials.set(name, m);
    }
    const groups = new Map();
    let offset = 0;
    for (const part of index.meshes) {
      const m = materials.get(part.material), g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(bytes, offset, 3 * part.vertices), 3));
      offset += 12 * part.vertices;
      if (m.map) {
        g.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(bytes, offset, 4 * part.vertices), 4, true));
        offset += 4 * part.vertices;
        g.setAttribute("uv", new THREE.BufferAttribute(new Uint16Array(bytes, offset, 2 * part.vertices), 2, true));
        offset += 4 * part.vertices;
      }
      const Index = part.wide ? Uint32Array : Uint16Array;
      g.setIndex(new THREE.BufferAttribute(new Index(bytes, offset, part.indices), 1));
      offset += Math.ceil(part.indices * Index.BYTES_PER_ELEMENT / 4) * 4;
      if (!m.map) g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, m);
      mesh.castShadow = mesh.receiveShadow = true;
      if (!groups.has(part.link)) {
        // The MJCF calls the URDF's base_link "robot_root".
        const grp = new THREE.Group(), body = mj.mj_name2id(model, mj.mjtObj.mjOBJ_BODY.value, part.link === "base_link" ? "robot_root" : part.link);
        if (body < 0) throw new Error("robot link not in the model: " + part.link);
        grp.matrixAutoUpdate = false;
        grp.userData.body = body;
        scene.add(grp);
        groups.set(part.link, grp);
      }
      groups.get(part.link).add(mesh);
    }
    if (offset !== bytes.byteLength) throw new Error("mismatched robot geometry");
    const q = new THREE.Quaternion(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    isaac = (xpos, xquat) => {
      for (const grp of groups.values()) {
        const b = grp.userData.body;
        q.set(xquat[4 * b + 1], xquat[4 * b + 2], xquat[4 * b + 3], xquat[4 * b]);
        p.set(xpos[3 * b], xpos[3 * b + 1], xpos[3 * b + 2]);
        grp.matrix.compose(p, q, one);
      }
    };
  }
  let isaac = null;

  // Part meshes of the replay viewer (data/props.bin, indexed by data/site.json "geometry"), one per free body, in
  // the body frame. parts: [{body, mesh, color}]. The body's own geoms move to the collision group (hidden).
  const partGroups = [];
  async function loadParts(base, parts) {
    const [site, bin] = await Promise.all([fetch(base + "site.json").then(r => r.json()), fetch(base + "props.bin").then(r => r.arrayBuffer())]);
    for (const part of parts) {
      const spec = site.geometry[part.mesh], body = mj.mj_name2id(model, mj.mjtObj.mjOBJ_BODY.value, part.body);
      if (!spec || body < 0) throw new Error(`part ${part.body} / ${part.mesh} not found`);
      const buffer = new THREE.InterleavedBuffer(new Float32Array(bin, spec.offset, spec.vertices * 6), 6);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.InterleavedBufferAttribute(buffer, 3, 0));
      geometry.setAttribute("normal", new THREE.InterleavedBufferAttribute(buffer, 3, 3));
      geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(bin, spec.offset + spec.vertices * 24, spec.indices), 1));
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: part.color, roughness: 0.5 }));
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.userData.body = body;
      scene.add(mesh);
      partGroups.push(mesh);
      for (const o of objects) if (model.geom_bodyid[o.userData.geom] === body) { o.userData.group = 3; o.visible = false; }
    }
  }
  const pq = new THREE.Quaternion(), pp = new THREE.Vector3(), pone = new THREE.Vector3(1, 1, 1);
  function poseParts(xpos, xquat) {
    for (const mesh of partGroups) {
      const b = mesh.userData.body;
      pq.set(xquat[4 * b + 1], xquat[4 * b + 2], xquat[4 * b + 3], xquat[4 * b]);
      pp.set(xpos[3 * b], xpos[3 * b + 1], xpos[3 * b + 2]);
      mesh.matrix.compose(pp, pq, pone);
    }
  }

  return {
    renderer, scene, camera, controls, loadRobot, loadParts,
    update(xpos, xmat, bodyXpos, bodyXquat) { update(xpos, xmat); if (bodyXpos) { if (isaac) isaac(bodyXpos, bodyXquat); poseParts(bodyXpos, bodyXquat); } },
    geomMesh: i => byGeom.get(i),
    // Rescale a box geom's drawing to a new full size (the physics geom is resized separately).
    setBoxSize(i, size) {
      const o = byGeom.get(i), s = o.userData.size0;
      o.userData.scale.makeScale(size[0] / (2 * s[0]), size[1] / (2 * s[1]), size[2] / (2 * s[2]));
    },
    showCollision(on) { for (const o of objects) if (o.userData.group === 3) o.visible = on; },
    render() { controls.update(); renderer.render(scene, camera); },
  };
}
