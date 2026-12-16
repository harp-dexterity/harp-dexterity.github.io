// A pair is [object, goal], each with four xy points: origin, +X, +Y, +Z.
// The longer, open-ended target remains visible even at exact coincidence.
const colors = ['#ed3540', '#00ac68', '#1679ff'];

export function paintFrames(ctx, xy, enabled, unit, lengthScale = 1) {
  ctx.save();
  ctx.scale(unit, unit);
  ctx.lineCap = 'round';
  for (let offset = 0; offset < xy.length; offset += 8) {
    const goal = offset % 16 === 8;
    if (!enabled[goal ? 'goal' : 'object']) continue;
    const x = xy[offset] / unit, y = xy[offset + 1] / unit;
    for (const [i, color] of colors.entries()) {
      const u = x + (xy[offset + 2 + i * 2] / unit - x) * lengthScale;
      const v = y + (xy[offset + 3 + i * 2] / unit - y) * lengthScale;
      const d = Math.hypot(u - x, v - y);
      if (d < 1) continue;
      const r = goal ? 2.7 : 2.25;
      const end = Math.max(0, 1 - r / d);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (u - x) * end, y + (v - y) * end);
      ctx.setLineDash(goal ? [3.4, 4.5] : []);
      ctx.strokeStyle = '#ffffffd9';
      ctx.lineWidth = goal ? 3.2 : 4;
      ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = goal ? 1.9 : 2.5;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(u, v, r, 0, 2 * Math.PI);
      ctx.lineWidth = goal ? 3.2 : 2;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle = color;
      ctx.lineWidth = 1.8;
      if (goal) ctx.stroke();
      else ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(x, y, goal ? 3.7 : 2, 0, 2 * Math.PI);
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#192836';
    ctx.lineWidth = 1.2;
    if (!goal) ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

export function frameControls(bar, change) {
  const group = bar.ownerDocument.createElement('div');
  group.className = 'frame-controls';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Coordinate frames: red X, green Y, blue Z');
  const enabled = {object:false, goal:false};
  for (const [key, label, style] of [['object', 'Object', 'Solid'], ['goal', 'Goal', 'Dashed']]) {
    const button = bar.ownerDocument.createElement('button');
    button.type = 'button';
    button.dataset.frame = key;
    button.textContent = `${label} frame`;
    button.title = `${style} · X red, Y green, Z blue`;
    button.setAttribute('aria-pressed', 'false');
    button.onclick = () => {
      enabled[key] = !enabled[key];
      button.setAttribute('aria-pressed', String(enabled[key]));
      change();
    };
    group.append(button);
  }
  bar.append(group);
  return {group, enabled, get active() { return enabled.object || enabled.goal; }};
}

export function frameLayer(target) {
  const layer = target.ownerDocument.createElement('canvas');
  layer.className = 'coordinate-frames';
  layer.setAttribute('aria-hidden', 'true');
  layer.hidden = true;
  target.after(layer);
  return layer;
}

// Use the actual render camera and world orientations. A palm camera changes
// each tick even with no user input. Do not recenter an offscreen goal.
export function projectFrames(camera, object, goal, w, h, length) {
  const xy = [];
  const point = object.position.clone();
  for (const node of [object, goal]) {
    const size = node === goal ? length * 1.42 : length;
    for (let i = 0; i < 4; ++i) {
      point.set(0, 0, 0);
      if (i) point.setComponent(i - 1, size);
      point.applyQuaternion(node.quaternion).add(node.position).project(camera);
      xy.push((1 + point.x) * w / 2, (1 - point.y) * h / 2);
    }
  }
  return xy;
}

// One transparent, input-inert surface per player. Clip to each scissor or
// fitted sheet cell so even a distant target cannot enter the other view.
export function stageFrames(stage, bar, redraw) {
  let layer;
  const controls = frameControls(bar, redraw);
  return function begin() {
    if (!controls.active) {
      if (layer) layer.hidden = true;
      return;
    }
    const source = stage.querySelector('canvas');
    layer ??= frameLayer(source);
    layer.hidden = false;
    if (layer.width !== source.width) layer.width = source.width;
    if (layer.height !== source.height) layer.height = source.height;
    const ctx = layer.getContext('2d');
    ctx.clearRect(0, 0, layer.width, layer.height);
    return (xy, x, y, w, h, sourceWidth = w) => {
      // A palm viewport may cover axes already painted for the workspace.
      ctx.clearRect(x, y, w, h);
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      ctx.translate(x, y);
      ctx.scale(w / sourceWidth, w / sourceWidth);
      const cssWidth = w * source.clientWidth / layer.width;
      paintFrames(ctx, xy, controls.enabled, sourceWidth / Math.max(cssWidth, 252));
      ctx.restore();
    };
  };
}
