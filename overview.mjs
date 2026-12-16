// The page owns the unmodified Figure 2 and its full-resolution link. Coordinates
// below are the v98 source's 300 dpi space (7.16 × 2.62 inches), not CSS pixels.
const W = 2148, H = 786;
const blue = '#1f77b4', red = '#d62728', purple = '#6a3d9a';
const captions = [
  'One policy produces actions for seven arm joints and 22 hand joints in the same rollout.',
  'Both groups get credit for acquiring the object. The arm tracks position. Only the hand gets direct credit for orientation and completion.',
  'One critic estimates two values. Each objective gets a separate advantage: how much better or worse the outcome was than expected.',
  'Each advantage is standardized separately. The columns of C are advantages, and the rows are action groups.',
  'The first row selects only the position advantage for the arm’s PPO update.',
  'The second row selects the full-pose advantage for the hand. Both PPO terms also update the shared policy.',
  'Scalar PPO uses one advantage. All-ones routing sums two separately standardized advantages for both groups.',
  'HARP and pose rewards use the same identity matrix. Giving the arm pose credit too changed hand share from 98% to 37% on in-place turns.',
  'For two objects with separate goals, Galbot repeats the arm–hand block on each side. The routing comparison used the single-arm robot.',
  'Routing is for training. On hardware, the distilled student acts from two RGB views, fingertip touch and joint measurements, without a critic or routing matrix.',
];
const duration = 4400;
const end = captions.length;

// Only transient outlines and traveling points on the paper's existing arrows.
// An idle frame is entirely transparent. No image or text is painted here.
export function trace(ctx, time, reduced = false) {
  const {width, height} = ctx.canvas;
  ctx.setTransform(width / W, 0, 0, height / H, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const step = Math.floor(time), t = time - step;
  if (step < 0 || step >= end - 1) return;
  const opacity = Math.min(1, 7 * t, 7 * (1 - t));
  function halo(color, x, y, w, h, radius = 23) {
    ctx.beginPath();
    ctx.roundRect(x - 4, y - 4, w + 8, h + 8, radius + 4);
    ctx.strokeStyle = color;
    ctx.lineWidth = 16;
    ctx.globalAlpha = opacity * .18;
    ctx.stroke();
    // Trace the perimeter through the step, including panels with no arrows.
    const length = 2 * (w + h);
    if (!reduced) ctx.setLineDash([length * t, length]);
    ctx.lineWidth = 8;
    ctx.globalAlpha = opacity * .92;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  function pulse(color, x0, y0, x1, y1 = y0, bend = 0) {
    const p = (t * 2) % 1;
    const x = x0 + (x1 - x0) * p;
    const y = y0 + (y1 - y0) * p + bend * 4 * p * (1 - p);
    ctx.globalAlpha = opacity * Math.sin(Math.PI * p);
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
  }
  switch (step) {
    case 0:
      halo(blue, 81, 101, 360, 62, 25);
      halo(red, 75, 374, 280, 62, 25);
      break;
    case 1:
      pulse(blue, 441, 132, 646, 153, -12);
      pulse(red, 574, 341, 646, 385, -7);
      halo(blue, 649, 79, 423, 178);
      halo(red, 649, 298, 423, 178);
      break;
    case 2:
      pulse(blue, 1072, 168, 1122);
      pulse(red, 1072, 387, 1122);
      halo(blue, 1122, 100, 229, 136, 18);
      halo(red, 1122, 319, 229, 136, 18);
      break;
    case 3:
      for (const [color, y] of [[blue, 168], [red, 387]]) {
        pulse(color, 1351, y, 1402);
        halo(color, 1402, y - 39, 132, 78, 39);
        pulse(color, 1534, y, 1575);
      }
      halo(purple, 1575, 112, 262, 331, 30);
      break;
    case 4:
    case 5: {
      const arm = step === 4, color = arm ? blue : red, y = arm ? 168 : 387;
      halo(color, arm ? 1669 : 1740, arm ? 216 : 287, 63, 63, 15);
      pulse(color, 1837, y, 1876);
      halo(color, 1876, y - 56, 262, 112);
      break;
    }
    case 6:
      halo(purple, 149, 522, 267, 243, 30);
      halo(purple, 437, 522, 266, 243, 30);
      break;
    case 7:
      halo(purple, 724, 521, 268, 245, 30);
      halo(purple, 1013, 522, 266, 243, 30);
      break;
    case 8:
      halo(purple, 1314, 582, 366, 183, 18);
      halo(purple, 1722, 540, 396, 235, 16);
      break;
  }
  ctx.globalAlpha = 1;
}

export function enhanceOverview(root) {
  const image = root.querySelector('img[src*="framework_objectives"]');
  const link = image?.closest('a');
  if (!link) return;
  const layer = document.createElement('canvas');
  const ctx = layer.getContext('2d');
  if (!ctx?.roundRect) return;
  layer.className = 'ov-trace';
  layer.setAttribute('aria-hidden', 'true');
  const controls = document.createElement('div');
  controls.className = 'ov-guide';
  function add(tag, label) {
    const el = document.createElement(tag);
    el.setAttribute('aria-label', label);
    controls.append(el);
    return el;
  }
  const play = add('button', 'Play figure walkthrough');
  play.type = 'button';
  const slider = add('input', 'Inspect a step of Figure 2');
  slider.type = 'range';
  slider.min = 0;
  slider.max = end;
  slider.step = 'any';
  slider.value = 0;
  const reset = add('button', 'Reset to original figure');
  reset.type = 'button';
  reset.textContent = 'Reset';
  const caption = document.createElement('span');
  controls.append(caption);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let time = 0, playing = false, visible = false, frame, last, current;

  function paint() {
    const index = Math.min(Math.floor(time), end - 1);
    const value = playing || time ? index + 1 : 0;
    slider.valueAsNumber = time;
    if (current !== value) {
      current = value;
      const label = value ? captions[index] : '';
      caption.textContent = label;
      caption.hidden = !value;
      slider.setAttribute('aria-valuetext', value ? `${value} of ${end}. ${label}` : 'Original figure');
    }
    const still = reduced.matches || (!playing && time === index);
    trace(ctx, still && value ? index + .25 : time, still);
  }
  function tick(now) {
    if (last !== undefined) time = Math.min(end, time + (now - last) / duration);
    last = now;
    if (time === end) { playing = false; update(); return; }
    paint();
    frame = requestAnimationFrame(tick);
  }
  function update() {
    cancelAnimationFrame(frame);
    last = undefined;
    if (playing && visible && !document.hidden) frame = requestAnimationFrame(tick);
    const action = playing ? 'Pause' : time === end ? 'Replay' : time ? 'Resume' : 'Play';
    play.textContent = time || playing ? action : 'Play walkthrough';
    play.setAttribute('aria-label', `${action} walkthrough of Figure 2`);
    reset.disabled = !time && !playing;
    caption.setAttribute('aria-live', playing ? 'off' : 'polite');
    paint();
  }
  play.onclick = () => {
    if (time === end) time = 0;
    playing = !playing;
    // A click can arrive before the observer's first delivery or after a scroll.
    if (playing) visible = true;
    update();
  };
  slider.oninput = () => {
    playing = false;
    time = slider.valueAsNumber;
    update();
  };
  reset.onclick = () => { playing = false; time = 0; update(); };

  function attach() {
    // The SVG's 515.52 × 188.64 viewBox can round to integer intrinsic dimensions.
    if (!image.naturalWidth || Math.abs(image.naturalWidth * H / W - image.naturalHeight) > 1.5) return;
    link.classList.add('ov-art');
    link.append(layer);
    link.after(controls);
    caption.hidden = true;
    new ResizeObserver(() => {
      const scale = Math.min(devicePixelRatio, 2);
      layer.width = Math.round(image.clientWidth * scale);
      layer.height = Math.round(image.clientHeight * scale);
      paint();
    }).observe(image);
    // The controls can be on screen while the artwork above them is not.
    new IntersectionObserver(entries => {
      const next = entries.at(-1).isIntersecting;
      if (next === visible) return;
      visible = next;
      update();
    }).observe(root);
    document.addEventListener('visibilitychange', update);
    reduced.addEventListener('change', paint);
    update();
  }
  if (image.complete) attach();
  else image.addEventListener('load', attach, {once: true});
}

if (typeof document !== 'undefined') {
  const root = document.getElementById('overview');
  if (root) enhanceOverview(root);
}
