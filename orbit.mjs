import { paintFrames } from './frames.mjs?v=axes1';
import { rigBytes } from './rig.mjs';
import { timestamp } from './timeline.mjs?v=library1';
import longHorizon from './media/longhorizon-3d/recordings.mjs?v=3';
import hammer from './media/longhorizon-3d/hammer.mjs';
import { clips as reposingClips } from './media/reposing-3d/clips.mjs?v=2';

// Only a supported recording can own a prepared scene. Never build the
// gallery in advance or retain a queue of unused WebGL contexts.
let discardWarm;
const plates = () => import('./plate-3d.mjs?v=5');
const tabletop = () => import('./tabletop-3d.mjs?v=4');
const sequence = () => import('./longhorizon-3d.mjs?v=9');
const reposing = () => import('./reposing-3d.mjs?v=5');
// First sample of each goals_completed count for env 0, after the respective
// movie trims (0 and 1). These are credits, not inferred insertion angles.
const legGoals = {
  'media/inline-work/leg-shared-wide.mp4':[75,87,99,109,119,130,145,182,202],
  'media/inline-work/leg-harp-wide.mp4':[77,101,126,153,184,213,239,267,304],
};
const loaders = new Map([
  ['media/inline-work/plate-shared-wide.mp4', plates],
  ['media/inline-work/plate-harp-wide.mp4', plates],
  ...Object.keys(legGoals).map(src => [src, tabletop]),
  ...Object.keys(longHorizon).map(src => [src, sequence]),
  [hammer.src, sequence],
  ...Object.keys(reposingClips).map(src => [src, reposing]),
]);

function navigation(canvas, move, scale, reset) {
  const pointers = new Map();
  const span = () => {
    const [a,b] = pointers.values();
    return Math.hypot(a.clientX-b.clientX, a.clientY-b.clientY);
  };
  canvas.onpointerdown = event => {
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, event);
  };
  canvas.onpointermove = event => {
    const last = pointers.get(event.pointerId);
    if (!last) return;
    const before = pointers.size === 2 && span();
    pointers.set(event.pointerId, event);
    if (before) scale(span()/before);
    else if (pointers.size === 1) move((last.clientX-event.clientX)*.009, (event.clientY-last.clientY)*.009);
  };
  canvas.onlostpointercapture = event => pointers.delete(event.pointerId);
  canvas.ondblclick = reset;
  canvas.onwheel = event => {
    // Default 3D should not capture a scroll through the paper.
    if (canvas.ownerDocument.activeElement !== canvas && !event.ctrlKey) return;
    event.preventDefault();
    scale(Math.exp(-Math.sign(event.deltaY) * .12));
  };
  canvas.onkeydown = event => {
    const delta = {ArrowLeft:[-.1,0], ArrowRight:[.1,0], ArrowUp:[0,.1], ArrowDown:[0,-.1]}[event.key];
    if (delta) move(...delta);
    else if (event.key === 'Home') reset();
    else if (event.key === '+' || event.key === '=') scale(1.25);
    else if (event.key === '-') scale(.8);
    else return;
    event.preventDefault();
  };
}

// The two policies earn their targets on different ticks. Jump through the
// original shared transport, without pretending their phase boundaries match.
function milestones(figure, phases, video, index, duration) {
  const hits = legGoals[video.dataset.clip];
  if (hits) phases = [0,...hits].map((tick,i) => ({
    start:tick/60, label:i ? `${i}/9` : 'Start',
  }));
  const reposing = Object.hasOwn(reposingClips,video.dataset.clip);
  if (!phases && !reposing) return;
  const doc = figure.ownerDocument;
  const row = doc.createElement('div');
  row.className = 'orbit-steps';
  row.setAttribute('role','group');
  row.setAttribute('aria-label',reposing ? 'In-palm rotation' : video.getAttribute('aria-label') + ' phases');
  const angle = doc.createElement('output');
  angle.title = 'Object rotation relative to the palm since the previous target';
  angle.setAttribute('aria-live','off');
  const ticks = doc.createElement('span');
  ticks.className = 'orbit-ticks';
  ticks.dataset.side = index;
  ticks.setAttribute('aria-hidden','true');
  const buttons = phases?.map(({label,start}) => {
    const button = doc.createElement('button');
    button.textContent = label;
    const time = doc.createElement('small');
    time.textContent = timestamp(start);
    button.append(time);
    button.title = `Play from ${time.textContent} · ${label}${hits && start ? ' goals reached' : ''}`;
    button.setAttribute('aria-label',button.title);
    if (start) {
      const mark = doc.createElement('i');
      mark.style.left = `${100*start/duration}%`;
      ticks.append(mark);
    }
    button.onclick = () => {
      const range = figure.querySelector('.transport input');
      range.value = start;
      range.oninput();
      figure.querySelector('.transport button').click();
    };
    row.append(button);
    return button;
  });
  if (!hits) row.append(angle);
  if (reposing) (figure.querySelector('.film-links') ?? figure.querySelector('figcaption')).append(row);
  else {
    video.after(row);
    figure.querySelector('.track').append(ticks);
  }
  let current = -1;
  return {dispose() { row.remove(); ticks.remove(); }, update(time, degrees) {
    const i = phases?.findLastIndex(({start}) => start <= time+1e-6) ?? -1;
    if (current !== i) {
      current = i;
      buttons.forEach((button,j) => button.setAttribute('aria-pressed',String(j===i)));
    }
    if (Number.isFinite(degrees)) angle.textContent = `In palm · ${degrees.toFixed(1)}°`;
  }};
}

export function orbitControls(figure, videos, bar, activate, detail, repaint) {
  const paths = () => videos.map(v => v.dataset.clip);
  const doc = figure.ownerDocument;
  const pair = figure.querySelector('.pair') ?? figure;
  const group = doc.createElement('div');
  group.className = 'orbit-controls';
  group.innerHTML = `
    <div class="orbit-mode" role="group" aria-label="Replay view">
      <button type="button" aria-pressed="true">Video</button>
      <button type="button" aria-pressed="false">3D</button>
    </div>
    <div class="orbit-tools" hidden>
      <button type="button" aria-label="Zoom out">−</button>
      <button type="button" aria-label="Zoom in">+</button>
      <button type="button" title="Reset both cameras">Reset views</button>
    </div>`;
  bar.append(group);
  const [film, space, minus, plus, home] = group.querySelectorAll('button');
  const tools = group.lastElementChild;
  let load, cameras, request, stage, observer, panes, cells, steps, specs;
  let expiry, preferVideo = false;
  let times = videos.map(() => 0), enabled, palm = false;
  const toggle = detail.button;
  const tick = seconds => Math.floor(seconds*60+.0001);
  function showPalm(value) {
    palm = value;
    figure.classList.toggle('with-palm',palm);
    toggle.setAttribute('aria-pressed',String(palm));
    for (const sides of panes) sides[1].hidden = !palm;
  }
  function choose(active) {
    figure.classList.toggle('in-orbit',active);
    film.setAttribute('aria-pressed', String(!active));
    space.setAttribute('aria-pressed', String(active));
  }
  function mode(active) {
    choose(active);
    tools.hidden = !active;
    space.removeAttribute('aria-busy');
    space.textContent = '3D';
    detail.project(active ? value => { enabled = value; draw(); } : null, () => {
      showPalm(!palm);
      resize();
    }, load === plates || load === reposing);
    if (active) {
      toggle.hidden = !stage.palm;
      showPalm(stage.palm && figure.classList.contains('with-detail'));
    } else {
      figure.classList.remove('with-palm');
      toggle.hidden = false;
    }
    repaint?.();
    if (figure.classList.contains('orbit-starting')) {
      figure.classList.remove('orbit-starting');
      figure.dispatchEvent(new doc.defaultView.Event('orbitready'));
    }
  }
  function close(keepReady = false) {
    clearTimeout(expiry);
    if (!request) return;
    const {canvas,controller,view,selected} = request;
    observer?.disconnect();
    canvas.remove();
    panes?.flat().forEach(p => p.remove());
    steps?.forEach(item => item?.dispose());
    if (keepReady && stage) {
      // Only a completed Video ↔ 3D toggle can reuse the GPU uploads. Share
      // the existing single warm slot; no hidden render loop or gallery queue.
      discardWarm?.();
      discardWarm = close;
      request.selected = false;
      expiry = setTimeout(close,20000);
      expiry.unref?.();
    } else {
      request = null;
      if (discardWarm === close) discardWarm = null;
      controller.abort();
      view?.dispose();
    }
    stage = panes = steps = cells = observer = specs = null;
    if (selected) mode(false);
  }
  function unavailable(error, retry = false) {
    close();
    space.textContent = retry ? 'Retry 3D' : '3D unavailable';
    space.title = error.message;
    space.disabled = !retry;
    console.warn('3D unavailable; continuing video:', error);
  }
  function checkSource() {
    // A reduced-motion visit can enter 3D before the movie metadata arrives.
    const mismatch = videos.find((v,i) => !specs[i] || Math.abs(v.duration-specs[i].duration) > .001);
    if (mismatch) unavailable(Error(`3D source mismatch: ${mismatch.dataset.clip}`));
    return !mismatch;
  }
  for (const video of videos) video.addEventListener('loadedmetadata', () => {
    if (specs) checkSource();
  });
  function draw() {
    if (!stage || !cells) return;
    try {
      const axes = enabled && (enabled.object || enabled.goal);
      for (const pane of panes.flat()) {
        if (!pane.hidden) pane.getContext('2d').clearRect(0, 0, pane.width, pane.height);
      }
      stage.render(times, cells, cameras, axes && ((i, side, xy) => {
        const pane = panes[i][side];
        if (side) {
          // The workspace axes live above WebGL, including its hand viewport.
          const [main, inset] = cells[i];
          panes[i][0].getContext('2d').clearRect(inset.x-main.x, inset.y-main.y, inset.width, inset.height);
        }
        paintFrames(pane.getContext('2d'), xy, enabled, pane.width / Math.max(300, pane.clientWidth));
      }), (i,t,degrees) => steps[i]?.update(t,degrees));
    } catch (error) {
      unavailable(error);
    }
  }
  function resize() {
    if (!stage) return;
    const rect = pair.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const scale = Math.min(Math.max(2,devicePixelRatio), 3, Math.sqrt(2_000_000/(rect.width*rect.height)));
    const px = value => Math.round(value * scale);
    const width = px(rect.width), height = px(rect.height);
    // ResizeObserver fires on attachment too. Don't clear and draw the same
    // first frame twice if the canvas and all camera cells still match.
    const canvas = request.canvas;
    const resized = !cells || canvas.width !== width || canvas.height !== height;
    let changed = resized || cells[0].length !== (palm ? 2 : 1);
    const next = panes.map((sides,i) => sides.filter(p => !p.hidden).map((pane,side) => {
      const box = (side ? pane : videos[i]).getBoundingClientRect();
      const cell = {x:px(box.left-rect.left), y:px(box.top-rect.top), width:px(box.width), height:px(box.height)};
      changed ||= Object.keys(cell).some(key => cell[key] !== cells[i][side][key]);
      return cell;
    }));
    if (!changed) return;
    if (resized) stage.resize(width,height);
    cells = next;
    cells.forEach((row,i) => row.forEach(({width,height},j) => {
      const pane = panes[i][j];
      if (pane.width !== width) pane.width = width;
      if (pane.height !== height) pane.height = height;
    }));
    draw();
  }
  function rotate(side, dx, dy) {
    const camera = cameras[side];
    camera.yaw += dx;
    camera.pitch = Math.max(-1.5, Math.min(1.5, camera.pitch+dy));
    draw();
  }
  function zoom(side, factor) {
    const camera = cameras[side];
    camera.zoom = Math.min(6, Math.max(.6, camera.zoom*factor));
    draw();
  }
  const reset = () => { cameras = stage.defaults(); draw(); };
  minus.onclick = () => zoom(0,.8);
  plus.onclick = () => zoom(0,1.25);
  home.onclick = reset;
  film.onclick = () => {
    preferVideo = true;
    close(true);
  };

  function progress(entry, percent) {
    entry.percent = percent;
    if (entry.selected && request === entry) {
      space.textContent = percent === 100 ? 'Starting…' : `3D ${percent}%`;
    }
  }
  function failed(entry, error) {
    if (request !== entry) return;
    if (entry.selected) unavailable(error,entry.supported && !stage);
    else {
      close();
      console.warn('3D preparation failed; retry on selection:',error);
    }
  }
  async function prepare(entry) {
    const {canvas,controller,sources} = entry;
    canvas.className = 'orbit-scene';
    canvas.setAttribute('aria-hidden','true');
    canvas.addEventListener('webglcontextlost', () => {
      failed(entry,Error('WebGL context lost'));
    }, {once:true});
    const context = canvas.getContext('webgl2', {alpha:true, antialias:true});
    if (!context) throw Error('WebGL 2 unavailable');
    entry.supported = true;
    // The two mounts and any other visible player join this same stream.
    rigBytes(controller.signal, percent => progress(entry,percent)).catch(error => failed(entry,error));
    const [{createStage}, content] = await Promise.all([import('./orbit-view.mjs?v=9'), load()]);
    if (request !== entry) return;
    entry.specs = sources.map(src => content.clips[src]);
    const view = await createStage(canvas, context, sources, content, controller.signal);
    if (request !== entry) { view.dispose(); return; }
    entry.view = view;
    if (!entry.selected) {
      // Upload meshes, compile shaders and build shadows offscreen. The
      // visible draw always resizes to the real viewport and latest pose.
      const cells = sources.map(() => [{x:0,y:0,width:1,height:1}]);
      view.render(times,cells,view.defaults());
    }
  }
  function begin(selected) {
    space.removeAttribute('title');
    const entry = request = {
      canvas:doc.createElement('canvas'), controller:new AbortController(),
      sources:paths(), selected, percent:0,
    };
    entry.ready = prepare(entry).catch(error => failed(entry,error));
    return entry;
  }
  function canLoad() {
    return !group.hidden && !space.disabled && !doc.hidden && !navigator.connection?.saveData &&
      !new URLSearchParams(doc.location.search).has('fixed');
  }
  function warm() {
    if (request || !canLoad()) return;
    discardWarm?.();
    discardWarm = close;
    begin(false);
  }
  space.addEventListener('pointerenter',warm);
  space.addEventListener('focus',warm);
  // Visibility controls playback and parked views, not scene initialization.
  function startDefault() {
    if (!preferVideo && !request?.selected && canLoad()) openScene(true);
  }
  const visibility = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting && discardWarm === close) close();
  }, {rootMargin:'360px 0px'});
  visibility.observe(pair);
  doc.addEventListener('visibilitychange',() => {
    if (doc.hidden && discardWarm === close) close();
    else startDefault();
  });

  space.onclick = () => {
    preferVideo = false;
    return openScene(false);
  };
  async function openScene(automatic) {
    if (request?.selected) return;
    clearTimeout(expiry);
    if (discardWarm === close) discardWarm = null;
    const entry = request ?? begin(true);
    entry.selected = true;
    if (automatic) {
      choose(true);
      figure.classList.add('orbit-starting');
    }
    space.setAttribute('aria-busy','true');
    progress(entry,entry.percent);
    await entry.ready;
    if (request !== entry) return;
    try {
      specs = entry.specs;
      if (!checkSource()) return;
      stage = entry.view;
      cameras = stage.defaults();
      pair.append(entry.canvas);
      const duration = Math.max(...specs.map(spec => spec.duration));
      steps = videos.map((video,i) => milestones(figure,stage.phases[i],video,i,duration));
      panes = videos.map(video => [0,1].map(side => {
        const pane = doc.createElement('canvas');
        pane.className = side ? 'orbit-palm' : 'orbit-pane';
        if (side && video.parentElement.querySelector('.frame-detail.dock-right:not([hidden])')) {
          pane.classList.add('dock-right');
        }
        pane.tabIndex = 0;
        pane.title = 'Drag or use arrows to orbit. Click to enable scroll zoom, pinch or use +/−. Home resets.';
        pane.setAttribute('aria-label', `${video.getAttribute('aria-label')}, ${side ? 'palm' : 'workspace'}. ${pane.title}`);
        navigation(pane, (dx,dy) => rotate(side,dx,dy), factor => zoom(side,factor), reset);
        video.after(pane);
        return pane;
      }));
      mode(true);
      observer = new ResizeObserver(resize);
      for (const target of [pair, ...videos, ...panes.map(sides => sides[1])]) observer.observe(target);
      resize();
      if (!automatic) activate?.();
    } catch (error) {
      failed(entry,error);
    }
  }
  return {
    select(open = true) {
      close();
      load = loaders.get(paths()[0]);
      group.hidden = !open || !load || !paths().every(src => loaders.get(src) === load);
      space.disabled = false;
      space.textContent = '3D';
      space.removeAttribute('title');
      startDefault();
    },
    paint(seconds) {
      const changed = stage && seconds.some((t,i) => tick(t) !== tick(times[i]));
      times = seconds;
      if (changed) draw();
    },
  };
}
