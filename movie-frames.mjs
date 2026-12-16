import { films } from './media/frames/index.mjs?v=axes1';
import { frameControls, frameLayer, paintFrames } from './frames.mjs?v=axes1';

async function track(path, signal) {
  const [width, height, fps, count, axes, version] = films[path];
  const name = path.split('/').at(-1).replace('.mp4', '.bin');
  const response = await fetch(`media/frames/${name}?v=${version}`, {signal});
  if (!response.ok) throw Error(`${path}: projection HTTP ${response.status}`);
  const xy = new Float32Array(await response.arrayBuffer());
  const stride = axes * 8;
  if (xy.length !== count * stride || !xy.every(Number.isFinite)) throw Error(`${path}: invalid frame projections`);
  return {path, width, height, fps, count, stride, xy};
}

function pane(video, controls, unavailable) {
  const layer = frameLayer(video);
  let data, callback, presented, previous, row, refreshDetail;
  const time = () => presented ?? video.currentTime;
  function clear() {
    if (callback !== undefined) video.cancelVideoFrameCallback(callback);
    callback = presented = previous = row = undefined;
    layer.hidden = true;
  }
  function paint(force = false) {
    if (!data || !controls.active || data.path !== video.dataset.clip || video.readyState < 2 ||
        video.seeking || video.error) {
      clear();
      return;
    }
    if (data.width !== video.videoWidth || data.height !== video.videoHeight ||
        !(Math.abs(data.count / data.fps - video.duration) < .001)) {
      unavailable();
      return;
    }
    // mediaTime is the decoder PTS, not the requested playhead or work integral.
    if (!video.paused && !video.ended && video.requestVideoFrameCallback && callback === undefined) {
      const pending = callback = video.requestVideoFrameCallback((_, metadata) => {
        if (callback !== pending) return;
        callback = undefined;
        presented = metadata.mediaTime;
        paint();
        refreshDetail();
      });
    }
    const tick = Math.min(data.count - 1, Math.floor(time() * data.fps + 1e-4));
    if (tick === previous && !force) return;
    previous = tick;
    row = data.xy.subarray(tick * data.stride, (tick + 1) * data.stride);
    const ctx = layer.getContext('2d');
    ctx.clearRect(0, 0, layer.width, layer.height);
    const width = Math.min(video.clientWidth, video.clientHeight * data.width / data.height);
    paintFrames(ctx, row, controls.enabled, data.width / Math.max(300, width));
    layer.hidden = false;
  }
  for (const event of ['emptied','seeking','error']) video.addEventListener(event, clear);
  for (const event of ['loadeddata','seeked','ended']) {
    video.addEventListener(event, () => { clear(); paint(); });
  }
  for (const event of ['timeupdate','playing','pause']) video.addEventListener(event, () => paint());
  if (globalThis.ResizeObserver) new ResizeObserver(() => paint(true)).observe(video);
  return {
    paint, time,
    detail(draw) { refreshDetail = draw; },
    set(next) {
      const redraw = data || next;
      if (next !== data) {
        clear();
        data = next;
        if (data) {
          layer.width = data.width;
          layer.height = data.height;
        }
      }
      paint(true);
      if (redraw) refreshDetail();
    },
    inset(ctx, canvas, left, top, size) {
      if (!row || layer.hidden) return;
      ctx.save();
      ctx.scale(canvas.width / size, canvas.height / size);
      ctx.translate(-left, -top);
      // Shorten the glyphs inside the lens, retaining exact origins and rays.
      paintFrames(ctx, row, controls.enabled, size / Math.max(135, canvas.clientWidth), .64);
      ctx.restore();
    },
  };
}

export function movieFrames(bar, videos, activate) {
  const controls = frameControls(bar, () => {
    if (controls.active) activate?.();
    update();
  });
  const panes = videos.map(video => pane(video, controls, () => select(false)));
  let request, tracks, project, available = false;
  function update() {
    if (project) return project(controls.group.hidden ? null : controls.enabled);
    if (controls.group.hidden || !controls.active || tracks) {
      panes.forEach((p, i) => p.set(tracks?.[i]));
      return;
    }
    if (request) return;
    const {signal} = request = new AbortController();
    Promise.all(videos.map(v => track(v.dataset.clip, signal))).then(rows => {
      if (signal.aborted || rows.some((r, i) => videos[i].dataset.clip !== r.path)) return;
      tracks = rows;
      update();
    }).catch(error => {
      if (signal.aborted) return;
      select(false);
      console.warn('Coordinate frames unavailable:', error);
    });
  }
  function select(open = true) {
    request?.abort();
    request = tracks = undefined;
    available = open && videos.every(v => Object.hasOwn(films, v.dataset.clip));
    controls.group.hidden = !available;
    panes.forEach(p => p.set());
    if (!controls.group.hidden && controls.active) update();
  }
  return {
    panes, select,
    project(draw, recordedFrames) {
      project = draw;
      if (project) {
        request?.abort();
        request = undefined;
        controls.group.hidden = !recordedFrames;
        panes.forEach(p => p.set());
      } else {
        controls.group.hidden = !available || !videos.every(v => Object.hasOwn(films, v.dataset.clip));
      }
      update();
    },
    paint() { if (!project && controls.active) panes.forEach(p => p.paint()); },
  };
}
