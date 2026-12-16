import { recording } from './media.mjs?v=film2';
import { rigBytes, rigMetadata } from './rig.mjs';
import { timeline } from './timeline.mjs?v=film2';
import { stageFrames } from './frames.mjs?v=axes2';

const root = document.querySelector('#carry');
let canvas = root.querySelector('canvas');
const status = root.querySelector('[role=status]');
const message = status.querySelector('span');
const controls = timeline(root.querySelector('figure'));
const { toggle, slider, speed } = controls;
const stage = root.querySelector('.stage');
const closeup = document.createElement('button');
closeup.className = 'detail-toggle';
closeup.textContent = 'Close-up';
closeup.setAttribute('aria-pressed', 'false');
closeup.disabled = true;
root.querySelector('.labels b:last-child').replaceWith(closeup);
let detail = false, inset;

async function fixedViews(meta, initialFrame) {
  const layer = stage.querySelector('.coordinate-frames');
  if (layer) layer.hidden = true;
  const { samples, angles, grid, cells: sizes } = await recording('media/carry-frames.json');
  const perSheet = grid ** 2;
  const { default: cells } = await import('./media/frames/fixed.mjs?v=table1').catch(error => {
    console.warn('Fixed view coordinate frames unavailable:', error);
    return {};
  });
  const available = cells?.length === samples.length;
  root.querySelector('.frame-controls').hidden = !available;
  if (!Number.isInteger(grid) || grid < 1 || sizes?.length !== 2 || samples[0] !== 0 ||
      angles.length !== meta.keys[meta.keys.length - 1] + 1) throw Error('Mismatched carry-frames.json');
  // A canvas that acquired WebGL cannot also acquire a 2D context.
  const replacement = canvas.cloneNode(false);
  canvas.replaceWith(replacement);
  canvas = replacement;
  const context = canvas.getContext('2d');
  if (!context) throw Error('Browser could not create a 2D canvas');
  const sheets = new Map();
  let current;
  function sheet(index, side) {
    const key = index * 2 + side;
    if (!sheets.has(key)) {
      const image = new Image();
      const path = `media/carry-${side}-${index}.webp?v=${side ? 'follow1' : 'table1'}`;
      image.src = path;
      const pending = image.decode().then(() => {
        const [w, h] = sizes[side];
        if (image.width !== w * grid || image.height !== h * grid) throw Error('Mismatched frame sheet');
        return image;
      }).catch(error => {
        if (sheets.get(key) === pending) sheets.delete(key);
        throw Error(`${path}: ${error.message}`);
      });
      sheets.set(key, pending);
    }
    return sheets.get(key);
  }
  // On context loss, go straight to the active pose, including an open palm view.
  const sampleAt = frame => samples.findLastIndex(tick => tick <= frame);
  const first = Math.floor(sampleAt(initialFrame) / perSheet);
  await Promise.all(detail ? [sheet(first, 0), sheet(first, 1)] : [sheet(first, 0)]);
  root.querySelector('.legend span').textContent = 'Fixed views · 12 fps';
  canvas.style.cursor = 'default';
  canvas.style.touchAction = 'auto';
  canvas.setAttribute('aria-label', 'Recorded workspace and palm views');
  return {
    resize(w, h) {
      canvas.width = w;
      canvas.height = h;
      context.imageSmoothingQuality = 'high';
      current = undefined;
    },
    draw(frame, views, beginFrames, force) {
      const sample = sampleAt(frame);
      if (force || current?.sample !== sample) {
        const request = { sample };
        current = request;
        const index = Math.floor(sample / perSheet);
        const sides = detail ? [0, 1] : [0];
        for (const key of sheets.keys()) {
          // Retain only the visible sheet and one lookahead per open camera.
          const number = Math.floor(key / 2);
          if ((!detail && key % 2) || number < index || number > index + 1) sheets.delete(key);
        }
        Promise.all(sides.map(side => sheet(index, side)))
          .then((pair) => {
            if (current !== request) return;
            const overlay = available ? beginFrames() : undefined;
            status.hidden = true;
            context.fillStyle = '#f1f2f3';
            context.fillRect(0, 0, canvas.width, canvas.height);
            pair.forEach((image, side) => {
              const [w, h] = sizes[side];
              const cell = side ? inset : {x:0, y:0, width:canvas.width, height:canvas.height};
              const scale = Math.min(cell.width / w, cell.height / h);
              const x = cell.x + (cell.width - w * scale) / 2;
              const y = cell.y + (cell.height - h * scale) / 2;
              context.drawImage(
                image,
                (sample % grid) * w,
                Math.floor((sample % perSheet) / grid) * h,
                w,
                h,
                x, y,
                w * scale,
                h * scale,
              );
              // Fixed projections use a 432 × 352 reference cell at every sheet resolution.
              overlay?.(cells[sample][side], x, y, w * scale, h * scale, 432);
            });
            if ((index + 1) * perSheet < samples.length) {
              sides.forEach(side => sheet(index + 1, side).catch(console.warn));
            }
          })
          .catch(error => {
            if (current === request) showError(error);
          });
      }
      return { angle: angles[frame] };
    },
  };
}

async function viewer() {
  const context = canvas.getContext('webgl2', { antialias: true });
  if (!context) throw Error('WebGL 2 disabled or unsupported');
  message.textContent = 'Loading the textured Rizon–Sharpa model…';
  const [T, { createReplay, defaultViews }, { reposingBench }, wood, meta, bytes] = await Promise.all([
    import('./three.mjs'),
    import('./scene.mjs?v=axes1&studio=2&orbit=5'),
    import('./reposing-3d.mjs?v=5'),
    import('./bench.mjs').then(({woodPixels}) => woodPixels()),
    rigMetadata(), rigBytes(undefined, percent => {
      message.textContent = percent === 100 ? 'Preparing 3D…' : `Loading 3D · ${percent}%`;
    }),
  ]);
  const renderer = new T.WebGLRenderer({ canvas, context, antialias: true });
  renderer.debug.onShaderError = (gl, program) => {
    throw Error(`WebGL shader failed: ${gl.getProgramInfoLog(program)}`);
  };
  const scene = createReplay(meta,bytes,reposingBench(T,wood));
  return {
    defaultViews,
    resize: (w, h) => renderer.setSize(w, h, false),
    draw: (frame, views, beginFrames) => scene.render(renderer, frame, views, detail, beginFrames(), inset),
  };
}

const fixed = new URLSearchParams(globalThis.location?.search).has('fixed');
async function init() {
  const [meta, loaded] = await Promise.all([
    rigMetadata(), fixed ? null : viewer().catch(error => ({error})),
  ]);
  const last = meta.keys[meta.keys.length - 1];
  let scene, views,
    frame = 0, displayed,
    playing = false,
    previous,
    request;
  // scene.pose measures a turn through the key itself. The next phase begins
  // one sample later, both for a jump and when crossing the boundary in play.
  const labels = ['Carry →', 'Turn 1', 'Carry ←', 'Turn 2', 'Carry →'];
  if (meta.keys.length !== labels.length + 1) throw Error('Unexpected carry phase count');
  const stages = labels.map((label, i) => ({
    label, start: meta.keys[i] + (i ? 1 : 0), detail: `${label} · ${i + 1} of ${labels.length}`,
  }));
  controls.chapters(stages, last, meta.hz, start => {
    pause();
    frame = start;
    draw();
    play();
  });
  slider.step = '1';
  const beginFrames = stageFrames(stage, root.querySelector('.labels'), () => { if (scene) draw(true); });
  function draw(force = false) {
    const sample = Math.round(frame);
    const { angle } = scene.draw(sample, views, beginFrames, force);
    displayed = sample;
    root.querySelector('#angle').textContent = `In palm · ${angle.toFixed(1)}°`;
    controls.display(sample, last);
  }
  function pause() {
    cancelAnimationFrame(request);
    playing = false;
    controls.state(frame >= last ? 'Replay' : 'Play');
  }
  function tick(now) {
    // The first animation timestamp may predate the click within the same paint.
    const elapsed = Math.max(0, now - previous);
    frame = Math.min(last, frame + (elapsed * meta.hz * Number(speed.value)) / 1000);
    previous += elapsed;
    // A 120 Hz screen or slow playback often presents the same pose twice.
    if (Math.round(frame) !== displayed) draw();
    if (frame >= last) pause();
    else request = requestAnimationFrame(tick);
  }
  function play() {
    if (playing) return;
    if (frame >= last) frame = 0;
    previous = performance.now();
    playing = true;
    controls.state('Pause');
    request = requestAnimationFrame(tick);
  }
  toggle.onclick = () => (playing ? pause() : play());
  slider.oninput = () => {
    frame = Number(slider.value);
    pause();
    draw();
  };
  const reset = () => {
    views = scene.defaultViews();
    draw();
  };
  function resize(observed = false) {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    // Supersample the USD geometry on ordinary screens, including contexts
    // that report antialiasing but return a single-sample framebuffer.
    const desired = views ? Math.max(2, devicePixelRatio) : devicePixelRatio;
    const scale = Math.min(desired, 3, Math.sqrt(2_000_000 / (w * h)));
    const width = Math.round(w * scale), height = Math.round(h * scale);
    if (observed && displayed !== undefined && canvas.width === width && canvas.height === height) return;
    // Keep the live hand camera, fixed sheets and pointer target in one box.
    const palmWidth = Math.round(width * .29), palmHeight = Math.round(palmWidth * 352/432);
    inset = {x:Math.round(width * .026), y:Math.round((height-palmHeight)/2), width:palmWidth, height:palmHeight};
    stage.style.setProperty('--palm-left', `${100*inset.x/width}%`);
    stage.style.setProperty('--palm-width', `${100*inset.width/width}%`);
    scene.resize(width, height);
    draw();
  }
  async function fallback(error) {
    if (error) console.warn('Switching to recorded views:', error);
    status.hidden = false;
    message.textContent = 'Loading recorded views…';
    status.querySelector('a').hidden = true;
    scene = await fixedViews(meta, Math.round(frame));
    views = undefined;
    if (error) root.querySelector('.legend span').textContent += ` · 3D: ${error.message}`;
    resize();
  }
  if (fixed || loaded.error) {
    await fallback(loaded?.error);
  } else {
    try {
      scene = loaded;
      views = scene.defaultViews();
      resize();
      canvas.addEventListener('webglcontextlost', () => {
        pause();
        fallback(Error('WebGL context lost')).catch(showError);
      }, { once: true });
    } catch (error) {
      await fallback(error);
    }
  }
  if (views) {
    root.querySelector('#reset-view').onclick = reset;
    canvas.ondblclick = reset;
    let side = 0,
      x,
      y;
    function rotate(dx, dy) {
      const view = views[detail ? side : 0];
      view[0] -= dx;
      view[1] = Math.max(-1.5, Math.min(1.5, view[1] + dy));
      draw();
    }
    canvas.onpointerdown = (event) => {
      canvas.setPointerCapture(event.pointerId);
      const u = event.offsetX * canvas.width / canvas.clientWidth;
      const v = event.offsetY * canvas.height / canvas.clientHeight;
      side = Number(detail && u >= inset.x && u < inset.x+inset.width && v >= inset.y && v < inset.y+inset.height);
      x = event.clientX;
      y = event.clientY;
    };
    canvas.onpointermove = (event) => {
      if (!canvas.hasPointerCapture(event.pointerId)) return;
      rotate((event.clientX - x) * 0.01, (event.clientY - y) * 0.01);
      x = event.clientX;
      y = event.clientY;
    };
    canvas.onkeydown = (event) => {
      const moves = { ArrowLeft: [-0.1, 0], ArrowRight: [0.1, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] };
      if (event.key === 'Home') reset();
      else if (moves[event.key]) rotate(...moves[event.key]);
      else return;
      event.preventDefault();
    };
  }
  closeup.disabled = false;
  closeup.onclick = () => {
    detail = !detail;
    closeup.setAttribute('aria-pressed', String(detail));
    stage.classList.toggle('with-detail', detail);
    draw(true);
  };
  new ResizeObserver(() => resize(true)).observe(stage);
  controls.enable();
  status.hidden = true;
  let first = true;
  new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) {
      pause();
      return;
    }
    if (first && !document.hidden && !navigator.connection?.saveData && !matchMedia('(prefers-reduced-motion: reduce)').matches) play();
    first = false;
  }).observe(stage);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
  });
}

function showError(error) {
  console.error(error);
  status.hidden = false;
  message.textContent = `Replay failed: ${error.message}. Reload to retry.`;
}

// The workspace is hidden until the swing tab is selected. Avoid creating a
// second WebGL context for visitors who only watch the other evaluations.
const loader = new IntersectionObserver(([entry]) => {
  if (!entry.isIntersecting) return;
  loader.disconnect();
  init().catch(showError);
}, {rootMargin:'0px 0px 480px'});
loader.observe(stage);
