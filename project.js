import { timeline, timestamp } from './timeline.mjs?v=library1';
import { recording, videoBlob } from './media.mjs?v=students1&rig=3';
import { episodeLibrary } from './library.mjs?v=library6';
import { comparisonWork, replayWork } from './inline-work.mjs?v=inset2&copy=1&frames=1&socket=2&students=1&orbit=20&spin=2';
import { studentTabs, taskTabs } from './students.mjs?v=students5';
import hammer from './media/longhorizon-3d/hammer.mjs';

const tasks = [
  ['hero', 'In-hand rotation', 'The fingers shift their grasp to turn the plate relative to the palm.'],
  ['nut', 'Nut screwing', 'The hand aligns the nut with the post and turns it in the grasp.'],
  ['galbot', 'Bimanual reposing', 'Galbot reorients two plates, one in each hand.'],
  ['lateral', 'Lateral insertion', 'The hand approaches the socket from the side to align the peg with the opening.'],
  ['pegs', 'Nine-peg insertion', 'Each seated peg becomes an obstacle as the next peg becomes the target.'],
  ['cylinder', 'Cylinder reposing', 'A pretrained policy carries and reorients a cylinder through a sequence of target poses.'],
  ['thread', 'Leg threading', 'Watch the fingers reposition around a single leg as it turns.'],
  ['assembly', 'Four-leg assembly', 'The policy switches between loose legs. This clip shows placement, not a complete flip and retraction.'],
  ['flip', 'Table flip attempt', '']
];
const dialog = document.querySelector('#library');
const screen = document.querySelector('.screen');
const motion = document.querySelector('#motion');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
let animate = !reduced && !navigator.connection?.saveData;
let resolvingLink = document.defaultView.location.hash.startsWith('#watch/');
const visible = new Set();
// pause() can reject an earlier play() after a new gesture has already succeeded.
const requests = new WeakMap();
// Cache only the fixed previews and comparison pairs, not the episode library.
const files = new Map();
function playbackError(video, error) {
  const detail = video.error || error;
  return `${video.dataset.clip}: ${detail.message || `media error ${detail.code}`}`;
}
function withTimeout(signal, ms) {
  const timeout = AbortSignal.timeout?.(ms);
  return signal && AbortSignal.any ? AbortSignal.any([signal,timeout]) : timeout;
}
function clipFile(path, signal) {
  if (!files.has(path)) {
    const pending = videoBlob(path, withTimeout(signal,15000)).then(file => {
      signal?.throwIfAborted();
      const url = URL.createObjectURL(file);
      signal?.addEventListener('abort',() => URL.revokeObjectURL(url),{once:true});
      return url;
    }).catch(error => {
      if (files.get(path) === pending) files.delete(path);
      throw error;
    });
    files.set(path, pending);
  }
  return files.get(path);
}
function pauseVideo(video) {
  requests.delete(video);
  video.pause();
}
function playVideo(video, failed, signal) {
  const path = video.dataset?.clip;
  const request = path ? clipFile(path,signal).then(url => {
    if (requests.get(video) !== request) return;
    if (video.src !== url) video.src = url;
    return video.play();
  }) : video.play();
  requests.set(video, request);
  request.catch(error => {
    if (requests.get(video) !== request) return;
    requests.delete(video);
    failed(error);
  });
}
function previews() {
  motion.textContent = animate ? 'Pause previews' : 'Play previews';
  motion.setAttribute('aria-pressed', String(animate));
  motion.hidden = dialog.open;
  if (dialog.open) resolvingLink = false;
  for (const clip of visible) {
    if (!animate || dialog.open || document.hidden || resolvingLink) pauseVideo(clip);
    else if (clip.paused && !requests.has(clip)) playVideo(clip, error => {
      if (error.name === 'NotAllowedError') {
        animate = false;
        previews();
      } else console.warn(playbackError(clip, error));
    });
  }
}
previews();
const observer = new IntersectionObserver(entries => {
  for (const {target, isIntersecting} of entries) {
    if (isIntersecting) visible.add(target);
    else { visible.delete(target); pauseVideo(target); }
  }
  previews();
});
for (const [id, title] of tasks) {
  const tile = document.createElement('button');
  tile.className = 'take';
  tile.dataset.task = id;
  const lead = id === 'hero';
  const file = lead ? id : `${id}-loop`;
  tile.innerHTML = `<video muted playsinline loop preload="none" poster="media/${id}.jpg" data-clip="media/${file}.mp4" aria-hidden="true"></video><span>${title}</span>`;
  (lead ? screen : document.querySelector('.gallery')).append(tile);
  observer.observe(tile.firstChild);
}
motion.onclick = () => { animate = !animate; resolvingLink = false; previews(); };
document.addEventListener('visibilitychange', previews);

// Episode 38: rising edges of before/completed_parts, telemetry/flip_stage
// and the first telemetry/flip_board_up_z below -0.9. The last phase is a
// truncated attempt, not a completion. Video and TacMaps sample every other step.
const sourceHz = 60;
const seated = [415, 843, 1601, 2352];
const flip = 2354, turnover = 2918;
let playAssembly;
const replayMoment = step => playAssembly(step / sourceHz - 3);
const assemblyStages = seated.map((step, i) => ({
  label: `Leg ${i + 1}`,
  start: i ? seated[i - 1] / sourceHz : 0,
  detail: `Leg ${i + 1} · seated at ${timestamp(step / sourceHz)}`,
  cue: () => replayMoment(step),
}));
assemblyStages.push(
  {label:'Flip', start:flip / sourceHz, detail:`Flip attempt · turnover at ${timestamp(turnover / sourceHz)}`, cue:() => replayMoment(turnover)},
  {label:'After turnover', start:turnover / sourceHz, detail:'After turnover · no stable landing'},
);

// Samples are ordered thumb to little finger, one 60 × 60 byte map per fingertip.
async function loadTouch({folder,end}, scrub, signal) {
  const timeout = withTimeout(signal,30000);
  const [bytes, forces, hand, { handRenderer }] = await Promise.all([
    recording(`${folder}/contact.bin.gz`,timeout), recording(`${folder}/forces.json`,timeout),
    recording('media/hand.bin.gz?v=2',timeout), import('./hand.mjs?v=2')
  ]);
  signal.throwIfAborted();
  const maps = new Uint8Array(bytes);
  if (maps.length !== forces.length * 18000 || forces.length / 30 !== end) {
    throw Error('Mismatched contact.bin.gz, forces.json or episode length');
  }
  const history = document.querySelector('#history');
  const plot = history.querySelector('svg');
  const render = handRenderer(document.querySelector('#sensors canvas'), hand);
  const colors = ['#73509d', '#ac491b', '#147366', '#295b7a', '#84600b'];
  const fingers = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'].map((name, i) => {
    const panel = document.createElement('div');
    panel.style.color = colors[i];
    const y = 21 + i * 22;
    const points = forces.map((row, k) => `${(900*k/(forces.length-1)).toFixed(1)},${(y-Math.min(50,row[i])*.4).toFixed(1)}`);
    plot.insertAdjacentHTML('beforeend', `<polyline fill="none" stroke="${colors[i]}" stroke-width="1.4" vector-effect="non-scaling-stroke" points="${points.join(' ')}"/>`);
    panel.innerHTML = `<b>${name}</b><span></span>`;
    document.querySelector('#readings').append(panel);
    return panel.lastChild;
  });
  plot.insertAdjacentHTML('beforeend', '<path stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" d="M0 0V110"/>');
  const marker = plot.lastChild;
  const pick = event => {
    const box = plot.getBoundingClientRect();
    scrub(Math.max(0, Math.min(1, (event.clientX-box.left)/box.width)) * end);
  };
  plot.onpointerdown = event => { plot.setPointerCapture(event.pointerId); pick(event); };
  plot.onpointermove = event => { if (plot.hasPointerCapture(event.pointerId)) pick(event); };
  let last;
  return seconds => {
    const frame = Math.min(forces.length - 1, Math.floor(seconds * 30 + 1e-9));
    if (frame === last) return;
    last = frame;
    marker.setAttribute('transform', `translate(${900*frame/(forces.length-1)} 0)`);
    const peaks = render(maps, frame);
    fingers.forEach((label, i) => {
      label.textContent = `${forces[frame][i].toFixed(1)} N · Tac ${peaks[i]}`;
    });
  };
}

function comparison(figure, highlights) {
  const clips = [...figure.querySelectorAll('video')];
  const students = figure.closest('#replay');
  let episode, session;
  const controls = timeline(figure);
  const {toggle, slider, speed} = controls;
  controls.enable();
  const problem = document.createElement('div');
  problem.setAttribute('role', 'status');
  controls.root.after(problem);
  const pendingSeek = new Set();
  let playing = false, t = 0, raf, draw, first = true, autoplay = true;
  let lastTime, lastProgress, restarted;
  const work = comparisonWork(figure, clips, () => {
    stop();
    t = 0;
    pendingSeek.clear();
    for (const video of clips) {
      video.removeAttribute('src');
      video.load();
    }
    display();
    start();
  }, () => {
    // A reduced-motion visit can request detail before the first Play.
    if (!playing && clips.some(video => !video.readyState)) seek(t);
  });
  const duration = () => Math.max(...clips.map(v => v.duration || 0));
  const length = () => {
    if (episode) return episode.end;
    // Make a first scrub possible before download, then trust the actual
    // decoder end time (which can round the final 60 Hz interval).
    if (work && clips.some(v => !v.readyState)) return work.duration() || duration();
    return duration();
  };
  const finished = () => length() > 0 && t >= length();
  const active = v => !v.readyState || (!v.ended && v.currentTime < v.duration && t < v.duration);
  function display() {
    controls.display(Math.min(t, length()), length());
    draw?.(t);
    work?.paint(t);
  }
  function seek(time) {
    autoplay = false;
    t = time;
    for (const v of clips) {
      if (v.readyState) v.currentTime = Math.min(t, v.duration);
      else if (!pendingSeek.has(v)) {
        pendingSeek.add(v);
        // A paused scrub can be the first interaction on a reduced-motion page.
        const path = v.dataset.clip;
        const signal = session?.signal;
        if (!v.src && path) clipFile(path,signal).then(url => {
          if (!signal?.aborted && !v.src && pendingSeek.has(v) && v.dataset.clip === path) {
            v.preload = 'auto';
            v.src = url;
          }
        }).catch(error => { if (!signal?.aborted && v.dataset.clip === path) failed(v,error); });
      }
    }
    if (!playing) controls.state(finished() ? 'Replay' : 'Play');
    display();
  }
  function stop() {
    playing = false;
    cancelAnimationFrame(raf);
    clips.forEach(pauseVideo);
    work?.paint(t);
    if (!toggle.disabled) controls.state(finished() ? 'Replay' : 'Play');
  }
  function failed(v, error) {
    stop();
    controls.state('Retry');
    problem.textContent = playbackError(v, error);
  }
  function resume(v) {
    if (!v.paused || requests.has(v)) return;
    playVideo(v, error => failed(v, error), session?.signal);
  }
  function hold(v) {
    if (!v.paused || requests.has(v)) pauseVideo(v);
    if (v.readyState && !v.ended && v.currentTime < v.duration) v.currentTime = v.duration;
  }
  // Leave buffering videos running. Pausing them can suspend downloads indefinitely.
  function tick(now) {
    if (!playing) return;
    if (document.hidden || dialog.open) { stop(); return; }
    const clock = !pendingSeek.size && clips.every(v => v.readyState) &&
      clips.find(v => v.duration === duration());
    if (clock && !clock.seeking) {
      t = clock.currentTime;
      // A decoder can round the last 2977/30 s down to 99.233333.
      if (episode && clock.ended && Math.abs(episode.end - t) < .001) t = episode.end;
    }
    const waiting = v => pendingSeek.has(v) || v.seeking || v.readyState < 3;
    const stalled = clips.some(v => active(v) && waiting(v));
    for (const v of clips) {
      if (!active(v)) { hold(v); continue; }
      if (stalled && !waiting(v)) {
        if (!v.paused) pauseVideo(v);
        continue;
      }
      if (!stalled && Math.abs(v.currentTime - t) > 0.065) v.currentTime = t;
      resume(v);
    }
    if (clock && !clock.seeking) display();
    else work?.paint(t);
    if (clock && (clock.ended || t >= clock.duration)) { stop(); return; }
    if (lastTime !== t) {
      lastTime = t;
      lastProgress = now;
      restarted = false;
    } else if (now - lastProgress > (clock ? 2500 : 15000)) {
      // A player without metadata cannot be restarted by assigning currentTime.
      // Keep its pending seek and reload the source on the next explicit play.
      if (!clock || restarted) {
        stop();
        controls.state('Retry');
        problem.textContent = `Playback stalled: ${clips.filter(active).map(v => v.dataset.clip).join(', ')}`;
        if (!clock) {
          for (const v of clips) {
            if (v.readyState && !pendingSeek.has(v)) continue;
            pendingSeek.add(v);
            v.removeAttribute('src');
            v.load();
          }
        }
        return;
      }
      restarted = true;
      lastProgress = now;
      for (const v of clips) {
        if (!active(v)) continue;
        pauseVideo(v);
        v.currentTime = t;
        resume(v);
      }
    }
    raf = requestAnimationFrame(tick);
  }
  function start() {
    if (toggle.disabled || document.hidden || dialog.open) return;
    problem.textContent = '';
    for (const v of clips) {
      if (!v.error) continue;
      v.removeAttribute('src');
      v.load();
      pendingSeek.add(v);
    }
    autoplay = false;
    if (finished()) seek(0);
    playing = true;
    lastTime = undefined;
    controls.state('Pause');
    cancelAnimationFrame(raf);
    // The decoders are the pose clocks. Keep the opening motion at frame
    // zero until the interactive view is ready, even on a slow connection.
    if (figure.classList.contains('orbit-starting')) return;
    // Request playback inside the click, even before metadata or seek completion.
    for (const v of clips) {
      v.preload = 'auto';
      if (active(v)) resume(v);
      else hold(v);
    }
    raf = requestAnimationFrame(tick);
  }
  for (const v of clips) {
    v.controls = false;
    v.onloadedmetadata = () => {
      if (pendingSeek.delete(v)) {
        if (t >= v.duration) hold(v);
        else v.currentTime = t;
      }
      v.playbackRate = Number(speed.value);
      display();
    };
    v.onpause = () => {
      if (playing && v.paused && !v.ended && requests.has(v)) stop();
    };
    v.onerror = () => { if (v.error) failed(v, v.error); };
    if (v.error) v.onerror();
  }
  figure.addEventListener('orbitready', () => { if (playing) start(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && playing) stop(); });
  toggle.onclick = () => playing ? stop() : start();
  speed.onchange = () => clips.forEach(v => { v.playbackRate = Number(speed.value); });
  slider.oninput = () => { stop(); seek(Number(slider.value)); };
  function prepareTouch() {
    if (!episode.touch) return;
    const {signal} = session;
    const sensors = figure.querySelector('#sensors');
    loadTouch(episode, time => { stop(); seek(time); }, signal).then(fn => {
      if (signal.aborted) return;
      draw = fn;
      display();
      sensors.style.visibility = '';
    }).catch(error => {
      if (signal.aborted) return;
      sensors.hidden = true;
      const warning = document.createElement('p');
      warning.setAttribute('role', 'status');
      warning.textContent = `Touch replay failed: ${error.message}. Reload to retry.`;
      problem.after(warning);
      signal.addEventListener('abort', () => warning.remove(), {once:true});
    });
  }
  if (students || highlights) {
    function change(next) {
      const resumePlay = playing;
      if (episode) {
        stop();
        pendingSeek.clear();
        session.abort();
        for (const video of clips) files.delete(video.dataset.clip);
      }
      // The carry tab has its own 60 Hz clock and canvas, not a movie.
      if (!next) {
        work.select(false);
        if (episode) {
          clips[0].removeAttribute('src');
          delete clips[0].dataset.clip;
          clips[0].load();
        }
        episode = null;
        return;
      }
      if (students && episode) {
        draw = null;
        figure.querySelector('#readings').replaceChildren();
        const plot = figure.querySelector('#history svg');
        plot.replaceChildren();
        plot.onpointerdown = plot.onpointermove = null;
      }
      for (const [i,video] of clips.entries()) {
        const src = students ? `${next.folder}/${i ? 'wrist' : 'right'}.mp4` : next.src;
        if (video.dataset.clip === src) continue;
        video.removeAttribute('src');
        video.poster = students ? src.replace('.mp4','.jpg') : next.poster;
        video.dataset.clip = src;
        video.load();
      }
      session = new AbortController();
      episode = next;
      work.select();
      t = 0;
      problem.textContent = '';
      if (students) {
        const sensors = figure.querySelector('#sensors');
        sensors.hidden = !next.touch;
        sensors.style.visibility = 'hidden';
      }
      controls.chapters(next.stages,next.end,1,time => { seek(time); start(); });
      controls.state('Play');
      display();
      if (!first) prepareTouch();
      if (resumePlay) start();
      else if (figure.classList.contains('with-detail')) seek(0);
    }
    if (students) {
      const assembly = {folder:'media', touch:true, stages:assemblyStages, end:5954/sourceHz};
      const showAssembly = studentTabs(students,assembly,change);
      playAssembly = time => { showAssembly(); seek(time); start(); };
    } else {
      const caption = figure.querySelector('figcaption span') ?? figure.querySelector('figcaption');
      const defaultCaption = caption.textContent;
      taskTabs(figure.closest('.showcase'),tab => {
        if (figure.parentElement.hidden) return change(null);
        const item = highlights.get(tab.hash);
        clips[0].setAttribute('aria-label',tab.textContent);
        caption.textContent = tab.dataset.caption ?? defaultCaption;
        change({
          src:item.src, poster:item.poster, end:item.duration,
          stages:item.stages.map(({time,label}) => ({start:time,label,detail:label})),
        });
      });
    }
  }
  new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) { if (playing) stop(); return; }
    if (first && episode) prepareTouch();
    if (first && autoplay && !reduced && !navigator.connection?.saveData) start();
    first = false;
  }).observe(figure);
  if (!students && !highlights) display();
}
for (const figure of document.querySelectorAll('.comparison')) comparison(figure);
episodeLibrary(tasks, previews, () => {
  location.hash = 'replay';
  document.querySelector('#replay').scrollIntoView({behavior:'instant'});
  replayMoment(turnover);
}, (collection,episodes) => {
  const section = document.getElementById(collection);
  const panel = section.querySelector('video').closest('[role=tabpanel]');
  const highlights = new Map(episodes.map(item=>[`#watch/${item.id}`,item]));
  // The four hammer trials share the featured 4K clock, not a gallery episode.
  if (collection === 'downstream') highlights.set('#film-hammer', {...hammer});
  const tabs = [...section.querySelectorAll(`.tasks a[aria-controls="${panel.id}"]`)];
  // The thumbnails remain ordinary library links if the collection is missing.
  if (!tabs.every(tab=>highlights.has(tab.hash))) {
    if (collection === 'reposing') document.getElementById('carry').hidden = false;
    return;
  }
  for (const tab of tabs) highlights.get(tab.hash).poster = tab.querySelector('img').getAttribute('src');
  comparison(panel.querySelector('figure'),highlights);
}).then(() => {
  // If the shared episode is missing the home gallery is still usable.
  if (resolvingLink) { resolvingLink = false; previews(); }
});
replayWork(document);
