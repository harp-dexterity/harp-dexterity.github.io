import traces from './media/inline-work/joules.mjs?v=wide60b';
import angularRates from './media/inline-work/angular-velocity.mjs?v=1';
import { movieFrames } from './movie-frames.mjs?v=axes1&orbit=4';
import { orbitControls } from './orbit.mjs?v=20';

// One sample per completed 60 Hz action, with the origin at the left boundary.
// For paired plots both axes are shared, even when one movie finishes first.
const hz = 60;
const total = ([arm, hand]) => arm + hand;
const definition = 'Work sums |torque × angular velocity| / 60 per step. Mean power is total work divided by time in this recording, excluding any hold after it ends. Neither measures electrical use or efficiency.';

function chart(doc, name, samples, scales = [samples]) {
  const last = samples.length - 1;
  const timeMax = Math.max(...scales.map(values => values.length - 1));
  const workMax = Math.max(...scales.map(values => total(values.at(-1))));
  const root = doc.createElement('div');
  root.className = 'joint-work';
  root.title = definition;
  root.setAttribute('role','group');
  root.setAttribute('aria-label','Cumulative absolute mechanical work in joules and mean mechanical power in watts');
  root.innerHTML = `
    <div class="work-rate">Mean power <strong></strong> <span class="work-elapsed"></span></div>
    <svg viewBox="0 0 600 80" preserveAspectRatio="none" aria-hidden="true">
      <defs><clipPath id="trace-${name}"><rect width="0" height="80"/></clipPath></defs>
      <path class="work-grid" d="M0 4H600M0 40H600M0 76H600"/>
      <g clip-path="url(#trace-${name})"><polyline/><polyline/><polyline/></g>
      <line y1="0" y2="80"/>
    </svg>
    <div class="work-values">
      <span>Arm <b></b></span><span>Hand <b></b></span><span>Total <b></b></span>
    </div>`;
  const warning = doc.createElement('span');
  warning.className = 'work-mismatch';
  warning.textContent = 'Replay length differs from recording. Work unavailable.';
  const rect = root.querySelector('rect');
  const cursor = root.querySelector('line');
  const labels = root.querySelectorAll('b');
  const mean = root.querySelector('.work-rate strong');
  const elapsed = root.querySelector('.work-elapsed');
  const values = samples.map(pair => [...pair,total(pair)]);
  root.querySelectorAll('polyline').forEach((path,j) => {
    path.setAttribute('points',values.map((v,i) =>
      `${(600*i/timeMax).toFixed(2)},${(76-72*v[j]/workMax).toFixed(2)}`).join(' '));
  });
  let previous;
  function update(seconds, duration) {
    const mismatch = Number.isFinite(duration) && Math.abs(duration - last/hz) > 0.001;
    const tick = Math.floor(seconds * hz + 0.0001);
    if (mismatch || !Number.isFinite(tick) || tick < 0 || seconds > last/hz + 0.001) {
      root.hidden = true;
      warning.hidden = false;
      return;
    }
    root.hidden = false;
    warning.hidden = true;
    if (previous === tick) return;
    previous = tick;
    const x = 600 * tick / timeMax;
    rect.setAttribute('width',x);
    cursor.setAttribute('x1',x);
    cursor.setAttribute('x2',x);
    // Use the same completed intervals as the curve, including stationary ones.
    mean.textContent = tick ? `${(values[tick][2] * hz / tick).toFixed(2)} W` : '—';
    elapsed.textContent = `${(tick / hz).toFixed(2)} s elapsed`;
    labels.forEach((label,j) => { label.textContent = `${values[tick][j].toFixed(2)} J`; });
  }
  return {root, warning, update};
}

// Keep zero and the vertical scale fixed across both policies and both cuts.
const rateLimit = Math.ceil(Math.max(...Object.values(angularRates).flat(2).map(Math.abs)));
function signedRate(value) {
  const magnitude = Math.abs(value).toFixed(2);
  return magnitude === '0.00' ? magnitude : (value > 0 ? '+' : '−') + magnitude;
}

function velocityChart(video) {
  const root = video.ownerDocument.createElement('div');
  root.className = 'angular-velocity';
  root.title = 'Angular velocity about the vertical axis, estimated from successive 60 Hz poses. Positive is counterclockwise viewed from above.';
  root.setAttribute('role','group');
  root.setAttribute('aria-label',root.title);
  root.innerHTML = `
    <div class="spin-plot">
      <svg viewBox="0 0 600 80" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 40H600"/>
        <polyline/><polyline/>
        <line y1="0" y2="80"/>
      </svg>
      <span class="spin-peak" role="img"><span></span></span>
      <span class="spin-peak" role="img"><span></span></span>
    </div>
    <div class="spin-values">
      <small>Angular velocity (rad/s)</small>
      <span>Tabletop <b></b></span><span>Leg <b></b></span>
    </div>`;
  video.after(root);
  const labels = root.querySelectorAll('b');
  const peaks = root.querySelectorAll('.spin-peak');
  const cursor = root.querySelector('line');
  let rates, timeMax, previous;
  function select(pair) {
    rates = angularRates[video.dataset.clip];
    timeMax = 1 + Math.max(...pair.map(({src}) => angularRates[src].length));
    previous = undefined;
    root.querySelectorAll('polyline').forEach((line,j) => {
      // Clockwise turns are negative. Find the fastest turn, retaining its direction.
      let fastest = 0;
      const points = rates.map((v,i) => {
        if (Math.abs(v[j]) > Math.abs(rates[fastest][j])) fastest = i;
        return [(i+1)/timeMax, .5-.45*v[j]/rateLimit];
      });
      line.setAttribute('points',points.map(([x,y]) => `${(600*x).toFixed(2)},${(80*y).toFixed(2)}`).join(' '));
      const peak = peaks[j], [x,y] = points[fastest];
      const value = signedRate(rates[fastest][j]);
      peak.style.left = `${100*x}%`;
      peak.style.top = `${100*y}%`;
      peak.classList.toggle('at-end',x > .75);
      peak.firstElementChild.textContent = `Peak ${value}`;
      peak.title = `Fastest ${j ? 'leg' : 'tabletop'} turn: ${value} rad/s at ${((fastest+1)/hz).toFixed(2)} s`;
      peak.setAttribute('aria-label',peak.title);
    });
  }
  function update(playhead) {
    const seconds = video.readyState ? video.currentTime : playhead;
    const mismatch = Number.isFinite(video.duration) && Math.abs(video.duration-(rates.length+1)/hz) > .001;
    root.hidden = mismatch;
    // Rate i−1 ends at pose i. No preceding pose exists for the first frame.
    const tick = Math.min(rates.length, Math.floor(seconds*hz+.0001));
    if (mismatch || tick === previous) return;
    previous = tick;
    const x = 600*tick/timeMax;
    cursor.setAttribute('x1',x);
    cursor.setAttribute('x2',x);
    labels.forEach((label,j) => {
      if (!tick) { label.textContent = '—'; return; }
      label.textContent = signedRate(rates[tick-1][j]);
    });
  }
  return {select,update};
}

// Movie-specific framing, including image keyframes for the two archive cuts.
function focusFile(path) {
  if (path === 'media/films/hammer.mp4') return 'media/longhorizon-3d/hammer-focus.json';
  if (path?.startsWith('media/students/')) return path.replace('/right.mp4','/focus.json?v=students1');
  const wide = /^media\/inline-work\/(?:plate|leg)-(?:shared|harp)-wide\.mp4$/;
  const carry = /^media\/showcase\/reposing\/carry-(?:fastpp|pingpong)-\d+-\d+\.mp4$/;
  const downstream = /^media\/showcase\/downstream\/(?:[a-z]+-motion|assembly-camera)-\d+\.mp4$/;
  const tabletop = /^media\/(?:leg-wide-(?:shared|harp)|right|thread|assembly)\.mp4$/;
  if (!wide.test(path) && !carry.test(path) && !downstream.test(path) && !tabletop.test(path)) return;
  return `media/inline-work/focus/${path.split('/').pop().replace('.mp4','.json')}?v=socket2`;
}

// The inset samples each existing decoder, never a second video or clock.
function detailView(figure, videos, bar, activate) {
  const doc = figure.ownerDocument;
  const button = doc.createElement('button');
  button.className = 'detail-toggle';
  button.textContent = 'Close-up';
  button.setAttribute('aria-pressed','false');
  bar.append(button);
  const frames = figure.closest('#method,#reposing,#library') && movieFrames(bar,videos,activate);
  let open = false, projected;
  const panes = videos.map((video,i) => {
    const axes = frames?.panes[i];
    const canvas = doc.createElement('canvas');
    canvas.className = 'frame-detail';
    canvas.width = canvas.height = 384;
    canvas.hidden = true;
    canvas.tabIndex = 0;
    canvas.title = 'Drag or use arrow keys to pan. Tap or press Enter to switch sides. Home resets.';
    canvas.setAttribute('aria-label',`Close-up: ${videos.length === 1 ? 'selected episode' : video.getAttribute('aria-label')}. ${canvas.title}`);
    video.after(canvas);
    let path, track, request, context, last, dx, dy, x, y, moved, pinned;
    function clear() {
      canvas.hidden = true;
      last = undefined;
      context?.clearRect(0,0,canvas.width,canvas.height);
    }
    function reset() {
      dx = dy = 0;
      pinned = false;
      canvas.classList.remove('dock-right');
      last = undefined;
    }
    function close() {
      clear();
      request?.abort();
      request = path = track = null;
    }
    async function load(url) {
      const controller = request = new AbortController();
      const timer = setTimeout(() => controller.abort(),2500);
      try {
        const response = await fetch(url,{signal:controller.signal});
        if (!response.ok) throw Error(response.status);
        const data = await response.json();
        if (request === controller && data.size > 0 && Array.isArray(data.points)) track = data;
      } catch {
        // Manual panning still works if the projection is unavailable.
      } finally {
        clearTimeout(timer);
        if (request === controller) {
          request = null;
          draw();
        }
      }
    }
    function draw() {
      if (!open || projected) return;
      if (path !== video.dataset.clip) {
        close();
        reset();
        path = video.dataset.clip;
        const url = focusFile(path);
        if (url) load(url);
      }
      if (request) return;
      const w = video.videoWidth, h = video.videoHeight;
      if (!w || !h || video.readyState < 2 || video.seeking || video.error) {
        clear();
        return;
      }
      const time = axes?.time() ?? video.currentTime;
      if (last === time) return;
      last = time;
      let focus;
      if (track && track.dimensions?.[0] === w && track.dimensions[1] === h &&
          Math.abs(track.points.length/track.fps - video.duration) < .001) {
        const tick = Math.floor(last * track.fps + 1e-4);
        focus = track.points[Math.min(tick,track.points.length-1)];
      }
      const size = focus ? track.size : Math.round(h * .37);
      const [cx,cy] = focus ?? [w*.5,h*(path?.includes('leg-') ? .72 : .52)];
      const left = Math.max(0,Math.min(w-size,Math.round(cx+(dx-.5)*size)));
      const top = Math.max(0,Math.min(h-size,Math.round(cy+(dy-.5)*size)));
      // Hold the comparison layout fixed. In the library the grasp can cross
      // the whole table; move aside only when it would enter the inset.
      if (!pinned && videos.length === 1 && (cx < w*.38 || cx > w*.62)) {
        canvas.classList.toggle('dock-right',cx < w*.38);
      }
      context ??= canvas.getContext('2d');
      if (!context) return;
      try {
        context.drawImage(video,left,top,size,size,0,0,canvas.width,canvas.height);
        axes?.inset(context,canvas,left,top,size);
        if (canvas.hidden) canvas.hidden = false;
      } catch (error) {
        // A decoder can discard the current image between readyState and drawImage.
        if (error.name !== 'InvalidStateError') throw error;
        clear();
      }
    }
    function pan(a,b) {
      dx = Math.max(-3,Math.min(3,dx+a));
      dy = Math.max(-3,Math.min(3,dy+b));
      last = undefined;
      draw();
    }
    function switchSide() {
      pinned = true;
      canvas.classList.toggle('dock-right');
    }
    canvas.addEventListener('pointerdown', event => {
      canvas.setPointerCapture(event.pointerId);
      moved = false;
      x = event.clientX;
      y = event.clientY;
    });
    canvas.addEventListener('pointermove', event => {
      if (!canvas.hasPointerCapture(event.pointerId)) return;
      if (!moved && Math.hypot(x-event.clientX,y-event.clientY)<4) return;
      moved = true;
      pan((x-event.clientX)/canvas.clientWidth,(y-event.clientY)/canvas.clientHeight);
      x = event.clientX;
      y = event.clientY;
    });
    canvas.addEventListener('pointerup', event => {
      if (!moved && canvas.hasPointerCapture(event.pointerId)) switchSide();
    });
    canvas.onkeydown = event => {
      if (event.key === 'Enter') { event.preventDefault(); switchSide(); return; }
      if (event.key === 'Home') { event.preventDefault(); reset(); draw(); return; }
      const step = {ArrowLeft:[-.1,0],ArrowRight:[.1,0],ArrowUp:[0,-.1],ArrowDown:[0,.1]}[event.key];
      if (step) { event.preventDefault(); pan(...step); }
    };
    for (const event of ['loadeddata','seeked','ended','pause','timeupdate','playing']) video.addEventListener(event,draw);
    for (const event of ['emptied','seeking','error']) video.addEventListener(event,clear);
    axes?.detail(() => { last = undefined; draw(); });
    return {draw,close,clear};
  });
  function show(value) {
    open = value;
    button.setAttribute('aria-pressed',String(open));
    figure.classList.toggle('with-detail',open);
    for (const pane of panes) open ? pane.draw() : pane.close();
  }
  button.onclick = () => {
    if (projected) return projected();
    show(!open);
    if (open) activate?.();
  };
  return {
    button,
    project(draw, togglePalm, recordedFrames) {
      projected = draw && togglePalm;
      button.setAttribute('aria-pressed',String(open));
      frames?.project(draw, recordedFrames);
      if (open) panes.forEach(pane => projected ? pane.clear() : pane.draw());
    },
    paint() { frames?.paint(); if (open) panes.forEach(pane => pane.draw()); },
    select:frames?.select, close:() => show(false),
  };
}

export function comparisonWork(figure, videos, restart, activate) {
  if (figure.closest('#replay')) {
    const [,wrist] = videos;
    const options = figure.ownerDocument.createElement('div');
    options.className = 'camera-options';
    const button = figure.ownerDocument.createElement('button');
    button.className = 'detail-toggle';
    button.textContent = 'Wrist camera';
    options.append(button);
    figure.querySelector('.labels b:nth-child(2)').replaceWith(options);
    function showWrist(value) {
      wrist.hidden = !value;
      figure.classList.toggle('with-wrist',value);
      button.setAttribute('aria-pressed',String(value));
    }
    showWrist(false);
    button.onclick = () => showWrist(wrist.hidden);
  }
  const options = figure.querySelector('.camera-options');
  if (options) {
    const [external] = videos;
    const detail = detailView(figure,[external],options,activate);
    const orbit = orbitControls(figure,[external],options,activate,detail);
    return {
      select(open = true) {
        orbit.select(open);
        detail.select?.(open);
      },
      paint(time) {
        detail.paint();
        orbit.paint([external.readyState ? external.currentTime : time]);
      },
    };
  }
  const kind = figure.closest('#assembly') ? 'leg' : 'plate';
  const recorded = videos.map(video => ({src:video.dataset.clip, poster:video.getAttribute('poster')}));
  const original = videos.map(({dataset:{original:src}}) => ({src,poster:src?.replace('.mp4','.jpg')}));
  if (!recorded.every((movie,i) => original[i].src && traces[movie.src])) return;
  const doc = figure.ownerDocument;
  const caption = figure.querySelector('figcaption');
  const description = kind === 'leg'
    ? 'Unpaired attempts. Work and time stop with each film.'
    : 'The two trials use the same targets but different physics.';
  const data = recorded.map(file => traces[file.src]);
  const plots = videos.map((video,i) => {
    const plot = chart(doc,`${kind}-${i}`,data[i],data);
    video.after(plot.root, plot.warning);
    for (const event of ['seeked','ended','pause','timeupdate']) {
      video.addEventListener(event,() => { if (video.readyState) paint(); });
    }
    return plot;
  });
  const velocities = kind === 'leg' ? videos.map(velocityChart) : [];
  const mode = doc.createElement('div');
  mode.className = 'work-mode';
  mode.innerHTML = '<span>Original films · no matching torque record</span><button></button>';
  const button = mode.querySelector('button');
  const detail = detailView(figure, videos, mode, activate);
  const orbit = orbitControls(figure, videos, mode, activate, detail, paint);
  figure.querySelector('.pair').before(mode);
  let measured = true, playhead = 0;
  function select() {
    mode.firstChild.hidden = measured;
    button.textContent = measured ? 'Original films' : 'Watch with work';
    caption.hidden = measured;
    if (measured) figure.setAttribute('aria-description',description);
    else figure.removeAttribute('aria-description');
    const movies = measured ? recorded : original;
    videos.forEach((video,i) => {
      const movie = movies[i];
      video.dataset.clip = movie.src;
      video.poster = movie.poster;
      velocities[i]?.select(movies);
      plots[i].root.hidden = !measured;
      plots[i].warning.hidden = true;
    });
    orbit?.select();
    detail.select?.();
  }
  function paint(pendingTime = playhead) {
    playhead = pendingTime;
    detail.paint();
    velocities.forEach(plot => plot.update(playhead));
    if (!measured) return;
    // Use each decoder's time for both the pose and its work, including holds.
    const times = videos.map((v,i) => v.readyState ? v.currentTime : Math.min(playhead,(data[i].length-1)/hz));
    videos.forEach((v,i) => plots[i].update(times[i], v.duration));
    orbit?.paint(times);
  }
  button.onclick = () => { measured = !measured; select(); restart(); };
  select();
  return {paint, duration:() => measured ? Math.max(...data.map(v => v.length-1))/hz : 0};
}

// Both the USD and library controllers publish each displayed sample to their
// native range. Observe that update, not a second independently running timer.
export function replayWork(doc) {
  const {MutationObserver} = doc.defaultView;
  const carry = doc.querySelector('#carry figure');
  const samples = traces.carry;
  const plot = chart(doc,'carry',samples);
  plot.root.setAttribute('aria-description','Work and time start at the first frame shown.');
  carry.querySelector('.legend').after(plot.root,plot.warning);
  function drawCarry() {
    const range = carry.querySelector('.timeline input');
    if (range && !range.disabled) plot.update(Number(range.value)/hz, Number(range.max)/hz);
    else plot.update(0);
  }
  drawCarry();
  new MutationObserver(drawCarry).observe(carry,{subtree:true,attributeFilter:['aria-valuetext']});
  const dialog = doc.querySelector('#library');
  const player = dialog.querySelector('#player');
  const range = dialog.querySelector('.timeline input');
  const strip = dialog.querySelector('#episodes');
  const slot = doc.createElement('div');
  slot.className = 'work-slot';
  player.after(slot);
  const link = doc.createElement('a');
  const links = dialog.querySelector('.film-links');
  const detail = detailView(dialog.querySelector('.film'),[player],links);
  const orbit = orbitControls(dialog.querySelector('.film'),[player],links,null,detail);
  links.append(link);
  const ids = Object.keys(traces).filter(src => src.startsWith('media/showcase/'))
    .map(src => src.split('/').at(-1).replace('.mp4',''));
  const start = '#watch/carry-pingpong-3-1';
  const entry = doc.createElement('a');
  entry.className = 'work-entry';
  entry.href = start;
  entry.textContent = 'Watch with joint work →';
  doc.querySelector('#gallery .intro p').append(' ',entry);
  const objects = doc.querySelector('#objects');
  const availability = () => { entry.hidden = link.hidden = objects.hidden; };
  availability();
  new MutationObserver(availability).observe(objects,{attributeFilter:['hidden']});
  new MutationObserver(() => {
    for (const id of ids) {
      const row = strip.querySelector(`a[href="#watch/${id}"] small`);
      if (row) row.append(' · Work');
    }
  }).observe(strip,{childList:true});
  let active, film;
  function drawFilm() {
    const path = dialog.open ? player.dataset.clip : null;
    if (path !== active) {
      orbit.select(Boolean(path));
      detail.close();
      detail.select(Boolean(path));
      active = path;
      slot.replaceChildren();
      film = null;
      if (!path) return;
      const data = traces[path];
      if (data) {
        const id = path.split('/').at(-1).replace('.mp4','');
        link.href = `#watch/${ids[(ids.indexOf(id)+1)%ids.length]}`;
        link.textContent = 'Next with work →';
        film = chart(doc,'library',data);
        slot.append(film.root,film.warning);
      } else {
        slot.textContent = 'No matching joint torques for this recording.';
        link.href = start;
        link.textContent = 'Watch with work →';
      }
    }
    film?.update(Number(range.value),player.readyState ? player.duration : Number(range.max));
    orbit.paint([Number(range.value)]);
    detail.paint();
  }
  const observer = new MutationObserver(drawFilm);
  observer.observe(player,{attributeFilter:['data-clip']});
  observer.observe(dialog,{attributeFilter:['open']});
  observer.observe(range,{attributeFilter:['aria-valuetext']});
  drawFilm();
}
