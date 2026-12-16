import { projectFrames, stageFrames } from './frames.mjs?v=axes1';

// Each independently loaded pair contains one reset, followed by two first attempts.
// A sample is 29 joint angles, object xyz + xyzw, 29 velocities, 29 measured torques.
const POSE = 36, STRIDE = 94;
export const framing = { center: [.30, 0, .62], radius: .83 };
const asset = file => new URL(`media/work/${file}`, import.meta.url);
const seconds = value => `${value.toFixed(2)} s`;
const number = n => String(n).padStart(2, '0');
const actions = { 'acquire L': 'Pick up', 'rot L': 'Turn', 'rot R': 'Turn', 'carry to R': 'Carry →', 'carry to L': 'Carry ←' };

export function decode(pair, bytes, hz) {
  const samples = new Float32Array(bytes);
  let offset = POSE;
  const trials = pair.trials.map(trial => {
    const start = offset;
    const curves = Array.from({ length: 3 }, () => new Float64Array(trial.ticks + 1));
    const [total, arm, hand] = curves;
    for (let tick = 1; tick <= trial.ticks; ++tick) {
      const velocity = offset + POSE;
      let a = 0, h = 0;
      for (let j = 0; j < 29; ++j) {
        const power = Math.abs(samples[velocity + j] * samples[velocity + j + 29]);
        if (j < 7) a += power;
        else h += power;
      }
      arm[tick] = arm[tick - 1] + a / hz;
      hand[tick] = hand[tick - 1] + h / hz;
      total[tick] = arm[tick] + hand[tick];
      offset += STRIDE;
    }
    if (!trial.joules.every((v, i) => Math.abs(curves[i + 1].at(-1) - v) < 1e-7)) {
      throw Error('Joint work differs from the frozen attempt score');
    }
    return { ...trial, curves, pose(tick) {
      const at = tick ? start + (tick - 1) * STRIDE : 0;
      return samples.subarray(at, at + POSE);
    } };
  });
  if (offset !== samples.length) throw Error('Unexpected paired trajectory length');
  return trials;
}

export function atTick(trial, clock) {
  const tick = Math.min(clock, trial.ticks);
  // The credited sample still displays the goal it earned, not the next target.
  let target = 0;
  while (target < trial.hits.length && trial.hits[target] < tick) ++target;
  const credits = target + Number(trial.hits[target] === tick);
  return {
    tick, target, credits, elapsed: tick - (target ? trial.hits[target - 1] : 0),
    ended: tick === trial.ticks, pose: trial.pose(tick),
  };
}

export function cohort(manifest) {
  return manifest.policies.map(({ name }, side) => {
    const trials = manifest.pairs.map(p => p.trials[side]);
    const successes = trials.filter(t => t.outcome === 'Success');
    const goals = trials.reduce((sum, t) => sum + t.hits.length, 0);
    const times = successes.map(t => t.ticks / manifest.hz).sort((a, b) => a - b);
    const mid = times.length >> 1;
    const median = times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2;
    return { name, attempts: trials.length, completed: successes.length, goals, median };
  });
}

async function load(file, type = 'arrayBuffer', signal) {
  const response = await fetch(asset(file), { signal });
  if (!response.ok) throw Error(`${file}: HTTP ${response.status}`);
  return response[type]();
}

// Both views share a single rig, renderer and camera. Only the pose is changed
// between scissor passes. Local link geometry is decimated from the site's USD.
export async function createViews(canvas, robot, bytes) {
  const T = await import('./three.mjs');
  const gl = canvas.getContext('webgl2', { antialias: true });
  const renderer = gl && new T.WebGLRenderer({ canvas, context: gl, antialias: true });
  const scene = new T.Scene(), camera = new T.OrthographicCamera();
  const nodes = { base_link: new T.Group() };
  for (const { name } of robot.links) nodes[name] = new T.Group();
  scene.add(nodes.base_link);
  const motors = [];
  for (const link of robot.links) {
    const node = nodes[link.name];
    nodes[link.parent].add(node);
    node.position.fromArray(link.position);
    node.quaternion.fromArray(link.rotation);
    if (link.axis) motors[link.joint] = {
      node, base: node.quaternion.clone(), axis: new T.Vector3().fromArray(link.axis),
    };
  }
  const shell = new T.MeshPhongMaterial({ vertexColors: true, specular: 0x494b51, shininess: 32 });
  const light = new T.MeshBasicMaterial({ color: 0x64f0fc });
  let offset = 0;
  for (const { link, vertices, indices, ring } of robot.meshes) {
    const shape = new T.BufferGeometry();
    shape.setAttribute('position', new T.BufferAttribute(new Float32Array(bytes, offset, 3 * vertices), 3));
    offset += vertices * 12;
    shape.setAttribute('color', new T.BufferAttribute(new Uint8Array(bytes, offset, 4 * vertices), 4, true));
    offset += vertices * 4;
    shape.setIndex(new T.BufferAttribute(new Uint16Array(bytes, offset, indices), 1));
    offset += Math.ceil(indices / 2) * 4;
    shape.computeVertexNormals();
    const mesh = new T.Mesh(shape, ring ? light : shell);
    nodes[link].add(mesh);
  }
  if (offset !== bytes.byteLength) throw Error('Mismatched robot geometry');
  scene.add(new T.HemisphereLight(0xffffff, 0xc9d6eb, 1.42));
  for (const [x, y, z, intensity] of [[3, -3, 5, 2.1], [-2, 2, 1, 1.65], [1, 1, -2, .65]]) {
    const source = new T.DirectionalLight(0xfff7ee, intensity);
    source.position.set(x, y, z);
    scene.add(source);
  }
  const grid = new T.GridHelper(2, 20, 0xafc2ce, 0xcfdae0);
  grid.rotateX(Math.PI / 2);
  scene.add(grid);
  const object = new T.Group(), goal = new T.Group();
  scene.add(object, goal);
  const paint = new T.MeshPhongMaterial({ vertexColors: true, shininess: 18 });
  const wire = new T.LineBasicMaterial({ color: 0x156f75, transparent: true, opacity: .8, depthWrite: false });
  const cream = new T.Color(0xfff1b0), vermilion = new T.Color(0xff581c);
  let radius;
  function setShape([kind, size]) {
    let geometry;
    if (kind === 'cuboid') geometry = new T.BoxGeometry(...size.size, 30, 30, 30);
    else if (kind === 'capsule') geometry = new T.CapsuleGeometry(size.radius, size.height, 15, 48).rotateX(Math.PI / 2);
    else if (kind === 'sphere') geometry = new T.SphereGeometry(size.radius, 48, 32);
    else throw Error(`Unknown object ${kind}`);
    for (const node of [object, goal]) {
      for (const child of node.children) child.geometry.dispose();
      node.clear();
    }
    geometry.computeBoundingSphere();
    radius = geometry.boundingSphere.radius;
    const p = geometry.attributes.position;
    const color = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; ++i) {
      const stripe = Math.abs(p.getZ(i)) < radius * .065 || (Math.abs(p.getY(i)) < radius * .065 && p.getZ(i) > 0);
      (stripe ? cream : vermilion).toArray(color, i * 3);
    }
    geometry.setAttribute('color', new T.BufferAttribute(color, 3));
    object.add(new T.Mesh(geometry, paint));
    if (kind === 'cuboid') goal.add(new T.LineSegments(new T.EdgesGeometry(geometry), wire));
    else {
      // Meridians of the requested pose. Capsule height excludes its hemispheres.
      for (const angle of [0, Math.PI / 2]) {
        const points = [];
        for (let i = 0; i < 64; ++i) {
          const t = i * Math.PI / 32;
          const h = kind === 'capsule' ? (i < 32 ? 1 : -1) * size.height / 2 : 0;
          points.push(new T.Vector3(size.radius * Math.cos(t), 0, size.radius * Math.sin(t) + h));
        }
        const line = new T.LineLoop(new T.BufferGeometry().setFromPoints(points), wire);
        line.rotation.z = angle;
        goal.add(line);
      }
    }
  }
  const vector = new T.Vector3(), turn = new T.Quaternion();
  const target = new T.Vector3(...framing.center), direction = new T.Vector3();
  function orient(dx, dy, aspect) {
    const yaw = dx + .97;
    const pitch = Math.max(-1.54, Math.min(1.54, dy + .31));
    direction.set(Math.cos(yaw) * Math.cos(pitch), Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch));
    camera.up.set(0, 0, 1);
    // One bounding sphere for both complete recordings, unchanged by orbit or time.
    const half = framing.radius / Math.min(1, aspect);
    Object.assign(camera, { left: -half * aspect, right: half * aspect, top: half, bottom: -half, near: .01, far: 5 });
    camera.position.copy(target).addScaledVector(direction, 2);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  // A projected joint drawing stays synchronized on devices without WebGL 2.
  const ctx = !gl && canvas.getContext('2d');
  const point = new T.Vector3();
  function sketch(x, w, h) {
    const project = v => {
      vector.copy(v).project(camera);
      return [(vector.x + 1) * w / 2, (1 - vector.y) * h / 2];
    };
    const scale = h / (2 * camera.top);
    ctx.save();
    ctx.translate(x, 0);
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    ctx.fillStyle = '#e9eff2';
    ctx.fillRect(0, 0, w, h);
    ctx.lineCap = 'round';
    scene.updateMatrixWorld();
    for (const { name, parent } of robot.links) {
      if (/^r_palm_ctrl|wrist_camera/.test(name)) continue;
      const arm = name.startsWith('link');
      ctx.lineWidth = (arm ? .06 : .015) * scale;
      ctx.strokeStyle = arm ? '#647686' : '#334452';
      ctx.beginPath();
      ctx.moveTo(...project(point.setFromMatrixPosition(nodes[parent].matrixWorld)));
      ctx.lineTo(...project(point.setFromMatrixPosition(nodes[name].matrixWorld)));
      ctx.stroke();
    }
    for (const node of [goal, object]) {
      const center = project(node.position);
      ctx.beginPath();
      ctx.arc(...center, radius * scale, 0, Math.PI * 2);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#156f75';
      if (node === object) { ctx.fillStyle = '#f65b1f'; ctx.fill(); ctx.strokeStyle = '#fff1b0'; }
      ctx.moveTo(...center);
      ctx.lineTo(...project(new T.Vector3(0, 0, radius).applyQuaternion(node.quaternion).add(node.position)));
      ctx.stroke();
    }
    ctx.restore();
  }
  function draw(states, goals, dx, dy, overlay) {
    const { width, height } = canvas;
    const split = Math.floor(width / 2);
    states.forEach(({ pose, target: stage }, side) => {
      motors.forEach(({ node, base, axis }, j) => {
        node.quaternion.copy(base).multiply(turn.setFromAxisAngle(axis, pose[j]));
      });
      object.position.fromArray(pose, 29);
      object.quaternion.fromArray(pose, 32).normalize();
      goal.position.fromArray(goals[stage]);
      goal.quaternion.fromArray(goals[stage], 3).normalize();
      const x = side * split, w = side ? width - split : split;
      orient(dx, dy, w / height);
      if (renderer) {
        renderer.setScissorTest(true);
        renderer.setViewport(x, 0, w, height);
        renderer.setScissor(x, 0, w, height);
        renderer.setClearColor(0xe9eff2);
        renderer.render(scene, camera);
      } else sketch(x, w, height);
      overlay?.(projectFrames(camera, object, goal, w, height, .135), x, 0, w, height);
    });
  }
  return { draw, setShape, schematic: !gl, resize(width, height) {
    if (renderer) renderer.setSize(width, height, false);
    else { canvas.width = width; canvas.height = height; }
  } };
}

// Cache the full measured curves once per size and metric. The playhead reveals
// them by clipping, without downsampling abrupt changes or joining across a stop.
function plot(canvas, trials, metric, hz, scale) {
  const { clientWidth: w, clientHeight: h } = canvas;
  const style = getComputedStyle(canvas.parentElement);
  const left = parseFloat(style.getPropertyValue('--wk-left'));
  const right = w - parseFloat(style.getPropertyValue('--wk-right'));
  const colors = ['--wk-a', '--wk-h'].map(k => style.getPropertyValue(k).trim());
  const last = Math.max(...trials.map(t => t.ticks));
  const peak = Math.max(...trials.map(t => t.curves[metric].at(-1)));
  const unit = 10 ** Math.floor(Math.log10(peak / 4)) / 4;
  const interval = Math.ceil(peak / (4 * unit)) * unit;
  const x = tick => left + tick / last * (right - left);
  const y = value => h - 27 - value / (4 * interval) * (h - 39);
  const layer = document.createElement('canvas');
  canvas.width = layer.width = Math.round(w * scale);
  canvas.height = layer.height = Math.round(h * scale);
  const pen = layer.getContext('2d'), ctx = canvas.getContext('2d');
  pen.scale(scale, scale);
  ctx.scale(scale, scale);
  function dot(context, a, b, size, color) {
    context.beginPath();
    context.arc(a, b, size, 0, 2 * Math.PI);
    context.fillStyle = color;
    context.fill();
  }
  for (const [side, trial] of trials.entries()) {
    const curve = trial.curves[metric];
    pen.strokeStyle = colors[side];
    pen.lineWidth = 2.4;
    pen.setLineDash(side ? [] : [6, 4]);
    pen.lineJoin = 'round';
    pen.beginPath();
    curve.forEach((value, tick) => pen.lineTo(x(tick), y(value)));
    pen.stroke();
    for (const tick of trial.hits) dot(pen, x(tick), y(curve[tick]), 3, colors[side]);
  }
  return clock => {
    ctx.clearRect(0, 0, w, h);
    ctx.font = '11px Inter, sans-serif';
    ctx.fillStyle = style.getPropertyValue('--wk-soft');
    ctx.textAlign = 'right';
    ctx.strokeStyle = style.getPropertyValue('--wk-line');
    ctx.lineWidth = .8;
    for (let i = 0; i <= 4; ++i) {
      const value = i * interval;
      ctx.fillText(`${+value.toFixed(2)}`, left - 10, y(value) + 4);
      ctx.beginPath();
      ctx.moveTo(left, y(value));
      ctx.lineTo(right, y(value));
      ctx.stroke();
    }
    const secondsPerLabel = last / hz * 75 / (right - left);
    const step = [.25, .5, 1, 2, 5, 10, 15, 20, 30, 60, 120, 180].find(n => n >= secondsPerLabel);
    for (let t = 0; t * hz <= last; t += step) {
      const mark = x(t * hz);
      ctx.textAlign = mark > right - 20 ? 'right' : t ? 'center' : 'left';
      ctx.fillText(`${t} s`, mark, h - 5);
    }
    ctx.save();
    ctx.globalAlpha = .24;
    ctx.drawImage(layer, 0, 0, w, h);
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.rect(0, 0, x(clock), h);
    ctx.clip();
    ctx.drawImage(layer, 0, 0, w, h);
    ctx.restore();
    ctx.fillStyle = '#404d58';
    ctx.fillRect(x(clock) - .65, 4, 1.3, h - 26);
    for (const [side, trial] of trials.entries()) {
      const tick = Math.min(clock, trial.ticks);
      const height = y(trial.curves[metric][tick]);
      dot(ctx, x(tick), height, 5.6, 'white');
      dot(ctx, x(tick), height, 4.2, colors[side]);
    }
  };
}

function splits(holder, trials, manifest, jump) {
  holder.replaceChildren();
  const buttons = [[], []];
  let group;
  manifest.targets.forEach((target, index) => {
    if (index % 6 === 0) {
      group = document.createElement('div');
      holder.append(group);
      for (const text of ['Target', ...manifest.policies.map(p => p.name)]) {
        const heading = document.createElement('b');
        heading.textContent = text;
        group.append(heading);
      }
    }
    const label = document.createElement('span');
    label.textContent = `${number(index + 1)}  ${actions[target]}`;
    group.append(label);
    trials.forEach(({ hits, ticks }, side) => {
      const button = document.createElement('button');
      const start = index ? hits[index - 1] : 0;
      const end = hits[index];
      const available = start !== undefined && start < ticks;
      button.disabled = !available;
      const duration = ((end ?? ticks) - start) / manifest.hz;
      button.textContent = available ? `${duration.toFixed(2)}${end ? '' : ' ×'}` : '—';
      if (available) {
        button.setAttribute('aria-label', `${manifest.policies[side].name}, target ${index + 1}, ${seconds(duration)}${end ? '' : ', incomplete'}. Play from here.`);
        button.onclick = () => jump(start);
      }
      buttons[side].push(button);
      group.append(button);
    });
  });
  return buttons;
}

function fillContext(root, manifest) {
  const [a, h] = cohort(manifest);
  root.querySelector('.wk-context').textContent = [a, h].map(p =>
    `${p.name}: ${p.completed}/${p.attempts} complete, ${seconds(p.median)} median on successes, ` +
    `${p.goals}/${p.attempts * manifest.targets.length} targets reached.`).join(' ');
  const selector = root.querySelector('.wk-start');
  manifest.pairs.forEach(({ id, trials, shape }) => {
    const [a, h] = trials.map(t => t.outcome === 'Success');
    const result = a && h ? 'both finish' : a ? 'ADEPT finishes' : h ? 'HARP finishes' : 'neither finishes';
    const option = document.createElement('option');
    option.value = id;
    option.textContent = `${number(id)} · ${shape[0]} · ${result}`;
    selector.append(option);
  });
  selector.value = manifest.opening;
  root.querySelector('.wk-manifest').href = asset('pairs.json');
}

export async function mountWork(root) {
  root.classList.add('work-replay');
  root.setAttribute('aria-label', 'Paired mechanical work replay');
  root.textContent = 'Loading comparison…';
  const [html, manifest, rig] = await Promise.all([load('replay.html?v=matched&copy=1', 'text'), load('pairs.json', 'json'), load('rig.bin')]);
  root.innerHTML = html;
  const get = selector => root.querySelector(selector);
  const { hz, policies, targets } = manifest;
  const selector = get('.wk-start'), slider = get('.wk-plot input');
  const toggle = get('.wk-play'), speed = get('.wk-speed'), clock = get('.wk-clock');
  const panel = get('.wk-player'), status = get('.wk-status'), canvas = get('.wk-stage canvas');
  const prefix = get('.wk-prefix');
  selector.disabled = true;
  const stage = await createViews(canvas, manifest.robot, rig);
  const beginFrames = stageFrames(get('.wk-stage'), get('.wk-toolbar'), draw);
  if (stage.schematic) get('.wk-help').textContent = 'Joint schematic · Circles mark object centers. ';
  fillContext(root, manifest);
  const panes = policies.map(({ name }) => {
    const clone = selector => get('template').content.querySelector(selector).cloneNode(true);
    const title = clone('.wk-title'), event = clone('.wk-event'), values = clone('.wk-values');
    title.querySelector('b').textContent = name === 'ADEPT' ? 'ADEPT (reproduction)' : name;
    get('.wk-titles').append(title);
    get('.wk-events').append(event);
    get('.wk-readings').append(values);
    return {
      crossing: title.querySelector('.wk-crossing'), power: event.querySelector('.wk-power'),
      outcome: title.querySelector('span'), action: event.querySelector('span'),
      elapsed: event.querySelector('b'), readings: values.querySelectorAll('b'),
    };
  });
  let pair, trials, buttons, cursor, last, request, previous, pending;
  let frame = 0, metric = 0, yaw = 0, pitch = 0;
  function compare(states) {
    const credits = Math.min(states[0].credits, states[1].credits);
    let label = `From reset to target ${credits}/${targets.length} · last reached by both`;
    if (credits === targets.length) label = `Both finished · all ${credits} targets from reset`;
    if (!credits) label = states.some(s => s.ended && !s.credits)
      ? 'No shared target · pickup incomplete' : 'Waiting for both policies to finish pickup';
    if (prefix.textContent === label) return;
    prefix.textContent = label;
    trials.forEach((trial, i) => {
      // Compare first credits, not the shared clock or either trial's terminal time.
      const hit = credits && trial.hits[credits - 1];
      panes[i].crossing.textContent = hit
        ? `${trial.curves[0][hit].toFixed(2)} J in ${seconds(hit / hz)}`
        : '—';
    });
  }
  function draw() {
    if (panel.hidden || !cursor) return;
    const tick = Math.floor(frame);
    const states = trials.map(t => atTick(t, tick));
    compare(states);
    stage.draw(states, pair.goals, yaw, pitch, beginFrames());
    slider.value = tick;
    const stamp = seconds(tick / hz);
    clock.textContent = `${stamp} / ${seconds(last / hz)}`;
    const accessible = [stamp, prefix.textContent];
    states.forEach(({ tick, elapsed, target, ended }, side) => {
      const pane = panes[side], trial = trials[side];
      const event = `Target ${target + 1}/${targets.length} · ${actions[targets[target]]}`;
      pane.action.textContent = ended ? `${trial.outcome} · ${trial.hits.length}/${targets.length}` : event;
      pane.elapsed.textContent = seconds((ended ? tick : elapsed) / hz);
      const watts = tick ? `${(trial.curves[0][tick] * hz / tick).toFixed(2)} W` : '—';
      pane.power.textContent = `Mean power ${watts}`;
      pane.readings.forEach((node, i) => {
        node.textContent = `${trial.curves[i][tick].toFixed(2)} J`;
      });
      accessible.push(`${policies[side].name} at shared target: ${pane.crossing.textContent}. Now: ${pane.action.textContent}, ${pane.elapsed.textContent}, ${pane.readings[metric].textContent}, ${pane.power.textContent}`);
      if (pane.active !== buttons[side][target]) {
        pane.active?.removeAttribute('aria-current');
        pane.active = buttons[side][target];
        pane.active.setAttribute('aria-current', 'true');
      }
    });
    slider.setAttribute('aria-valuetext', accessible.join('. '));
    cursor(tick);
  }
  function resize() {
    if (panel.hidden || !canvas.clientWidth) return;
    const scale = Math.min(devicePixelRatio, 2);
    stage.resize(Math.round(canvas.clientWidth * scale), Math.round(canvas.clientHeight * scale));
    cursor = plot(get('.wk-plot canvas'), trials, metric, hz, scale);
    draw();
  }
  function pause() {
    cancelAnimationFrame(request);
    request = undefined;
    delete toggle.dataset.playing;
    toggle.textContent = frame >= last ? 'Replay' : 'Play';
  }
  function step(now) {
    const elapsed = Math.max(0, now - previous);
    previous += elapsed;
    const prior = Math.floor(frame);
    frame = Math.min(last, frame + elapsed * hz * Number(speed.value) / 1000);
    if (Math.floor(frame) !== prior) draw();
    if (frame >= last) pause();
    else request = requestAnimationFrame(step);
  }
  function play() {
    if (frame >= last) seek(0);
    previous = performance.now();
    toggle.dataset.playing = '';
    toggle.textContent = 'Pause';
    request = requestAnimationFrame(step);
  }
  function seek(tick) {
    frame = Math.max(0, Math.min(last, tick));
    pause();
    draw();
  }
  const switchPlay = () => request === undefined ? play() : pause();
  toggle.onclick = switchPlay;
  slider.oninput = () => seek(Number(slider.value));
  slider.onkeydown = event => {
    const delta = event.shiftKey ? hz : 1;
    if (event.key === 'ArrowLeft') seek(Math.floor(frame) - delta);
    else if (event.key === 'ArrowRight') seek(Math.floor(frame) + delta);
    else if (event.key === 'Home') seek(0);
    else if (event.key === 'End') seek(last);
    else if (event.key === ' ') switchPlay();
    else return;
    event.preventDefault();
  };
  function reset() { yaw = pitch = 0; draw(); }
  get('.wk-reset').onclick = reset;
  canvas.ondblclick = reset;
  const arrows = { ArrowLeft: [-.12, 0], ArrowRight: [.12, 0], ArrowDown: [0, -.12], ArrowUp: [0, .12] };
  function orbit(dx, dy) {
    yaw += dx;
    pitch = Math.max(-2.5, Math.min(1.3, pitch + dy));
    draw();
  }
  canvas.onkeydown = event => {
    if (event.key === ' ') switchPlay();
    else if (event.key === 'Home') reset();
    else if (arrows[event.key]) orbit(...arrows[event.key]);
    else return;
    event.preventDefault();
  };
  let x, y;
  canvas.onpointerdown = event => {
    canvas.setPointerCapture(event.pointerId);
    x = event.clientX; y = event.clientY;
  };
  canvas.onpointermove = event => {
    if (!canvas.hasPointerCapture(event.pointerId)) return;
    orbit((x - event.clientX) / 100, (event.clientY - y) / 100);
    x = event.clientX; y = event.clientY;
  };
  const metrics = root.querySelectorAll('.wk-metrics button');
  metrics.forEach((button, i) => {
    button.onclick = () => {
      metrics.forEach(item => item.setAttribute('aria-pressed', item === button));
      metric = i;
      resize();
    };
  });
  async function select() {
    pause();
    pending?.abort();
    pending = new AbortController();
    const { signal } = pending;
    const selected = manifest.pairs[Number(selector.value)];
    status.textContent = `Loading start ${number(selected.id)}…`;
    status.style.minHeight = `${panel.clientHeight}px`;
    status.hidden = false;
    panel.hidden = true;
    get('.wk-raw').hidden = true;
    try {
      const bytes = await load(selected.file, 'arrayBuffer', signal);
      // SHA-256 is available on HTTPS and loopback previews. The work check
      // in decode also runs on HTTP previews without the secure-context API.
      if (globalThis.crypto?.subtle) {
        const hash = await crypto.subtle.digest('SHA-256', bytes);
        const hex = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
        if (hex !== selected.sha256) throw Error('Raw samples do not match the recording');
      }
      if (signal.aborted) return;
      trials = decode(selected, bytes, hz);
      pair = selected;
      frame = 0;
      last = Math.max(...trials.map(t => t.ticks));
      slider.max = last;
      stage.setShape(pair.shape);
      trials.forEach((trial, side) => {
        const outcome = `${trial.outcome} · ${seconds(trial.ticks / hz)}`;
        panes[side].outcome.textContent = `Final: ${trial.hits.length}/${targets.length} · ${outcome}`;
      });
      get('.wk-result').textContent = selected.id === manifest.opening
        ? `Only start ${selected.id} succeeded for both policies.`
        : 'Failed trials stop early; their times are not success times.';
      buttons = splits(get('.wk-ledger'), trials, manifest, start => {
        seek(start);
        if (canvas.getBoundingClientRect().top < 0) canvas.scrollIntoView({ block: 'center' });
        play();
      });
      get('.wk-raw').href = asset(pair.file);
      get('.wk-raw').textContent = `Start ${number(pair.id)} · raw joint samples`;
      get('.wk-raw').hidden = false;
      status.hidden = true;
      panel.hidden = false;
      pause();
      resize();
    } catch (error) {
      if (signal.aborted) return;
      panel.hidden = true;
      status.hidden = false;
      status.textContent = `Cannot show start ${number(selected.id)}: ${error.message}. Choose another start or reload.`;
    }
  }
  selector.disabled = false;
  selector.onchange = select;
  root.closest('details')?.addEventListener('toggle', event => { if (!event.target.open) pause(); });
  canvas.addEventListener('webglcontextlost', () => {
    pause();
    pending?.abort();
    selector.disabled = true;
    panel.hidden = true;
    status.hidden = false;
    status.textContent = 'The 3D view was interrupted. Reload to restore the replay.';
  });
  new ResizeObserver(resize).observe(root);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  await select();
  let first = true;
  new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) { pause(); return; }
    if (!first || entry.intersectionRatio < .5 || panel.hidden) return;
    first = false;
    if (frame === 0 && request === undefined && !document.hidden && !navigator.connection?.saveData &&
        !matchMedia('(prefers-reduced-motion: reduce)').matches) play();
  }, { threshold: [0, .5] }).observe(canvas);
}

const mount = globalThis.document?.querySelector('#work [data-work-replay]');
if (mount) {
  const details = mount.closest('details');
  function open() {
    if (!details.open) return;
    details.removeEventListener('toggle', open);
    mountWork(mount).catch(error => { mount.textContent = `Could not load the work replay: ${error.message}. Reload to retry.`; });
  }
  details.addEventListener('toggle', open);
  open();
}
