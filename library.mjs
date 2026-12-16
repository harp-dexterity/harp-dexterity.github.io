import { videoBlob } from './media.mjs?v=library1';
import { timeline, timestamp } from './timeline.mjs?v=parts3';

const linkFor = episode => `#watch/${encodeURIComponent(episode.id)}`;

async function manifest(group, names) {
  const path = `media/showcase/${group}/index.json`;
  try {
    const response = await fetch(path, {cache:'no-store', signal:AbortSignal.timeout?.(8000)});
    if (response.status === 404) return []; // The two collections ship independently.
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    const rows = await response.json();
    if (!Array.isArray(rows)) throw Error('Expected an array of episodes');
    return rows.filter(row => {
      const valid = names.has(row?.task) && Number.isFinite(row.duration) && row.duration > 0 &&
        ['id','title','description','src','poster'].every(key => typeof row[key] === 'string' && row[key].trim()) &&
        Array.isArray(row.stages) && row.stages.every((stage, i) =>
          typeof stage?.label === 'string' && stage.label.trim() && Number.isFinite(stage.time) &&
          stage.time >= 0 && stage.time < row.duration && (!i || stage.time > row.stages[i-1].time));
      if (!valid) console.warn(`${path}: invalid episode`, row?.id);
      return valid;
    });
  } catch (error) {
    console.warn(`${path}: ${error.message}`);
    return [];
  }
}

// Only the selected film owns a decoder and a blob. Seeking, including while
// the download is in flight, uses the same time base as its stage annotations.
export function filmPlayer(figure, onFrame) {
  const video = figure.querySelector('video');
  const caption = figure.querySelector('#description, [data-description]');
  const controls = timeline(figure);
  const {toggle, slider, speed} = controls;
  controls.enable();
  let episode, download, url, request, raf, playing = false, time = 0;
  let lastProgress, restarted, retry, pendingMetadata;
  const duration = () => episode.duration ?? (video.duration || 0);
  function display() {
    const position = Math.min(time, duration());
    controls.display(position, duration());
    onFrame?.(episode, position);
  }

  function pause() {
    playing = false;
    request = null;
    cancelAnimationFrame(raf);
    video.pause();
    controls.state(duration() && time >= duration() ? 'Replay' : 'Play');
  }
  function dispose() {
    if (!episode) return;
    pause();
    download?.abort();
    download = null;
    video.removeAttribute('aria-busy');
    video.removeAttribute('src');
    video.removeAttribute('poster');
    video.load();
    if (url) URL.revokeObjectURL(url);
    url = null;
    episode = null;
  }
  function fail(error) {
    pause();
    retry = true;
    video.removeAttribute('aria-busy');
    controls.state('Retry');
    caption.textContent = `Playback failed: ${error.message || 'media decode error'}. Retry this episode or choose another.`;
  }
  function seek(seconds) {
    time = seconds;
    if (!pendingMetadata && !video.error) video.currentTime = Math.min(time, video.duration);
    display();
  }
  function tick(now) {
    if (!playing) return;
    // readyState can advance a frame before the queued metadata event. Do not
    // replace a pending chapter jump with the decoder's initial zero.
    if (!pendingMetadata && !video.seeking && video.currentTime !== time) {
      time = video.currentTime;
      display();
      lastProgress = now;
      restarted = false;
    }
    if (video.ended) { time = duration(); display(); pause(); return; }
    if (now - lastProgress > 4000) {
      if (restarted || pendingMetadata) { fail(Error('Playback stalled')); return; }
      pause();
      seek(time);
      play(true);
      return;
    }
    raf = requestAnimationFrame(tick);
  }
  function play(restart = false) {
    if (document.hidden) return;
    if (retry) { load(episode, time); return; }
    if (duration() && time >= duration()) seek(0);
    playing = true;
    controls.state('Pause');
    if (!download) { fetchMovie(); return; }
    if (!url || figure.classList.contains('orbit-starting')) return;
    lastProgress = performance.now();
    restarted = restart;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
    const attempt = video.play();
    request = attempt;
    attempt.catch(error => {
      if (attempt !== request) return;
      if (error.name === 'NotAllowedError') {
        pause();
        video.removeAttribute('aria-busy');
        caption.textContent = `${episode.description} Press Play to start.`;
      } else fail(error);
    });
  }
  function load(next, position = 0, autoplay = true) {
    dispose();
    episode = next;
    retry = false;
    pendingMetadata = true;
    time = position;
    video.dataset.clip = episode.src;
    video.poster = episode.poster;
    caption.textContent = episode.description;
    const parts = episode.stages.map(({time, label, part}) => ({
      start:time, label, part, detail:[part,label].filter(Boolean).join(' · '),
    }));
    if (parts[0]?.start > 0) parts.unshift({start:0, label:'Start', detail:episode.title});
    controls.chapters(parts, episode.duration, 1, start => { seek(start); play(); });
    display();
    controls.state('Play');
    if (autoplay) play();
  }
  async function fetchMovie() {
    video.setAttribute('aria-busy','true');
    const controller = new AbortController();
    download = controller;
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const blob = await videoBlob(episode.src, controller.signal);
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      video.preload = 'auto';
      video.src = url;
      if (playing) play();
    } catch (error) {
      if (controller === download && episode) fail(controller.signal.aborted ? Error('Download timed out') : error);
    } finally {
      clearTimeout(timeout);
    }
  }
  video.onloadedmetadata = () => {
    if (!url) return;
    pendingMetadata = false;
    video.playbackRate = Number(speed.value);
    if (time) seek(time);
    else display();
  };
  video.onloadeddata = () => { if (!pendingMetadata) video.removeAttribute('aria-busy'); };
  video.onerror = () => { if (url && video.error) fail(video.error); };
  video.onplaying = () => {
    if (playing) {
      video.removeAttribute('aria-busy');
      caption.textContent = episode.description;
    }
  };
  video.onended = () => { if (url && video.ended) { time = duration(); display(); pause(); } };
  video.onclick = toggle.onclick = () => playing ? pause() : play();
  video.onkeydown = event => {
    if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); toggle.click(); }
  };
  speed.onchange = () => { video.playbackRate = Number(speed.value); };
  slider.oninput = () => { seek(Number(slider.value)); if (!retry) pause(); };
  figure.addEventListener('orbitready', () => { if (playing) play(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && playing) pause(); });
  return {load, dispose, play, pause, seek};
}

export function episodeLibrary(tasks, previews, touch, feature) {
  const gallery = document.querySelector('#gallery');
  const dialog = gallery.querySelector('#library');
  const player = filmPlayer(dialog.querySelector('.film'));
  const filter = dialog.querySelector('#task-filter');
  const list = dialog.querySelector('#episodes');
  const link = dialog.querySelector('#episode-link');
  const browse = gallery.querySelector('#browse');
  const objects = gallery.querySelector('#objects');
  const notice = gallery.querySelector('#library-notice');
  const tiles = [...gallery.querySelectorAll('.take')];
  const win = gallery.ownerDocument.defaultView;
  const names = new Map(tasks.map(([id,title]) => [id,title]));
  names.set('reposing','Object reposing');
  // The flip preview belongs to the two-camera touch replay, not a standalone MP4.
  const originals = tasks.filter(([id]) => id !== 'flip').map(([task,title,description]) => ({
    id:`original-${task}`, task, title, description, stages:[],
    src:`media/${task}.mp4`, poster:`media/${task}.jpg`,
  }));
  let episodes = originals, group = [], selected, opener;
  const byTask = task => task ? episodes.filter(item => item.task === task) : episodes;

  function options() {
    filter.replaceChildren();
    for (const [id,title] of [['','All tasks'], ...names]) {
      const count = byTask(id).length;
      if (!count) continue;
      const option = document.createElement('option');
      option.value = id;
      option.textContent = `${title} · ${count}`;
      filter.append(option);
    }
    for (const tile of tiles) {
      const count = byTask(tile.dataset.task).length;
      tile.title = count ? `Watch ${count} ${count === 1 ? 'replay' : 'replays'}` : 'Open touch replay';
    }
    browse.textContent = `Browse ${episodes.length} replays →`;
    objects.hidden = !byTask('reposing').length;
  }
  function populate(task) {
    filter.value = task;
    group = byTask(task);
    list.replaceChildren();
    for (const item of group) {
      const row = document.createElement('div');
      row.setAttribute('role','listitem');
      const anchor = document.createElement('a');
      anchor.href = linkFor(item);
      anchor.tabIndex = -1;
      const image = document.createElement('img');
      image.setAttribute('loading','lazy');
      image.decoding = 'async';
      image.alt = '';
      image.src = item.poster;
      const text = document.createElement('span');
      text.textContent = item.title;
      const sub = document.createElement('small');
      sub.textContent = item.duration ? timestamp(item.duration) : 'Original clip';
      text.append(sub);
      anchor.append(image, text);
      anchor.onclick = event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (item !== selected) show(item);
      };
      row.append(anchor);
      list.append(row);
    }
  }
  list.onkeydown = event => {
    const row = event.target.closest('[role=listitem]');
    if (!row) return;
    const destination = {
      Home:list.firstElementChild, End:list.lastElementChild,
      ArrowUp:row.previousElementSibling, ArrowLeft:row.previousElementSibling,
      ArrowDown:row.nextElementSibling, ArrowRight:row.nextElementSibling,
    }[event.key];
    if (destination) { event.preventDefault(); destination.firstChild.focus(); }
  };
  function highlight() {
    const index = group.indexOf(selected);
    const previous = list.querySelector('[aria-current]');
    if (previous) {
      previous.removeAttribute('aria-current');
      previous.tabIndex = -1;
    }
    const row = list.children[index];
    row.firstChild.setAttribute('aria-current','true');
    row.firstChild.tabIndex = 0;
    list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
    list.scrollLeft = row.offsetLeft - (list.clientWidth - row.offsetWidth) / 2;
    dialog.querySelector('#counter').textContent = `${index+1} / ${group.length}`;
    dialog.querySelector('.advance').hidden = group.length < 2;
  }
  function show(item, task) {
    notice.textContent = '';
    if (task !== undefined) populate(task);
    selected = item;
    dialog.querySelector('#task').textContent = item.title;
    if (!dialog.open) {
      opener = gallery.querySelector(':focus') ?? browse;
      dialog.show();
      previews();
    }
    for (const tile of tiles) {
      if (tile.dataset.task === item.task) tile.setAttribute('aria-pressed','true');
      else tile.removeAttribute('aria-pressed');
    }
    dialog.querySelector('#other-attempt').hidden = !['assembly','flip'].includes(item.task);
    link.href = linkFor(item);
    link.textContent = 'Copy link';
    if (win.location.hash !== link.hash) {
      const method = win.location.hash.startsWith('#watch/') ? 'replaceState' : 'pushState';
      win.history[method](null, '', link.hash);
    }
    player.load(item);
    highlight();
    if (task !== undefined) dialog.scrollIntoView({block:'start', behavior:'instant'});
  }
  function openTouch() {
    if (dialog.open) dialog.close();
    touch();
  }
  function openTask(task) {
    const item = byTask(task)[0];
    if (!item && task === 'flip') { openTouch(); return; }
    show(item,task);
  }
  for (const tile of tiles) tile.onclick = () => openTask(tile.dataset.task);
  filter.onchange = () => {
    if (!filter.value || filter.value === selected.task) { populate(filter.value); highlight(); }
    else openTask(filter.value);
  };
  browse.onclick = () => openTask('');
  objects.onclick = () => openTask('reposing');
  dialog.querySelector('#other-attempt').onclick = openTouch;
  for (const [button, delta] of [['#previous',-1],['#next',1]]) {
    dialog.querySelector(button).onclick = () => show(group[(group.indexOf(selected)+delta+group.length)%group.length]);
  }
  link.onclick = async event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const href = link.href;
    try {
      await win.navigator.clipboard.writeText(href);
      if (href === link.href) link.textContent = 'Link copied';
    } catch {
      if (href === link.href) link.textContent = 'Copy from address bar';
    }
  };
  dialog.querySelector('#close').onclick = () => dialog.close();
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && dialog.open) dialog.close();
  });
  dialog.onclose = () => {
    if (dialog.open) return;
    player.dispose();
    selected = null;
    if (win.location.hash.startsWith('#watch/')) win.history.replaceState(null, '', '#gallery');
    list.replaceChildren();
    tiles.forEach(tile => tile.removeAttribute('aria-pressed'));
    opener.focus({preventScroll:true});
    previews();
  };
  new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting && dialog.open) dialog.close();
  }).observe(gallery.querySelector('.screen'));
  const collections = ['reposing','downstream'];
  let pending = collections.length;
  function followLink() {
    notice.textContent = '';
    if (!win.location.hash.startsWith('#watch/')) {
      if (dialog.open) dialog.close();
      return;
    }
    const item = episodes.find(entry => linkFor(entry) === win.location.hash);
    if (item) {
      if (item !== selected) show(item,item.task);
    } else if (!pending) {
      if (dialog.open) dialog.close();
      notice.textContent = 'This replay is not available. Select a task to watch another recording.';
    }
  }
  options();
  win.addEventListener('hashchange', followLink);
  followLink();
  const ids = new Set(originals.map(item => item.id));
  const available = [];
  // Keep the curator's ordering even when the second manifest arrives first.
  return Promise.all(collections.map(async (name,index) => {
    const rows = await manifest(name,names);
    available[index] = rows.filter(item => {
      if (ids.has(item.id)) {
        console.warn(`Duplicate replay id: ${item.id}`);
        return false;
      }
      ids.add(item.id);
      return true;
    });
    // Apply the featured posters before opening a direct gallery link.
    feature(name,available[index]);
    pending--;
    episodes = [...available.flat(), ...originals];
    const task = filter.value;
    options();
    if (dialog.open) { populate(task); highlight(); }
    followLink();
  }));
}
