// Table I, identity routing at 0.1 rad. Totals are rounded separately from the joints.
const policies = [
  {name:'HARP', share:98, arm:7.48, hand:6.86, work:14.34, completed:66.7},
  {name:'Pose rewards', share:37, arm:14.72, hand:6.53, work:21.26, completed:49.1},
  {name:'+ 0.05', share:43, arm:11.38, hand:8.14, work:19.53, completed:35.1},
  {name:'+ 0.5', share:63, arm:5.75, hand:10.43, work:16.18, completed:7.9},
];

const plot = document.querySelector('#tradeoff .scatter');
const x = work => (work - 12) / (24 - 12) * 100;
const y = rate => (1 - rate / 80) * 100;
plot.setAttribute('aria-label', policies.map(p =>
  `${p.name}: ${p.completed}% of sequences completed, ${p.work} joules per target`).join('; '));
plot.querySelector('polyline').setAttribute('points',
  policies.slice(1).map(p => `${x(p.work)},${y(p.completed)}`).join(' '));
for (const tick of [12, 15, 18, 21, 24]) {
  plot.insertAdjacentHTML('beforeend', `<span class="x-tick" style="left:${x(tick)}%">${tick}</span>`);
}
for (const tick of [0, 20, 40, 60, 80]) {
  plot.insertAdjacentHTML('beforeend', `<span class="y-tick" style="top:${y(tick)}%">${tick}%</span>`);
}
for (const p of policies) {
  plot.insertAdjacentHTML('beforeend', `
    <span class="point ${x(p.work) > 50 ? 'west' : 'east'}" style="left:${x(p.work)}%;top:${y(p.completed)}%">
      <span>${p.name} <b>${p.completed}%</b></span>
    </span>`);
}

const measures = document.querySelectorAll('#tradeoff .measure button');
function showMeasure(button) {
  for (const option of measures) option.setAttribute('aria-pressed', option === button);
  const work = button === measures[0];
  const legend = work
    ? '<span class="arm-key">Arm</span><span class="hand-key">Hand</span>Joules per target'
    : '<span class="hand-key">Hand</span>Share of in-place rotation';
  const rows = policies.map(p => {
    const segments = work
      ? `<span class="arm" style="width:${p.arm / 24 * 100}%">${p.arm.toFixed(2)}</span>
         <span class="hand" style="width:${p.hand / 24 * 100}%">${p.hand.toFixed(2)}</span>`
      : `<span class="hand" style="width:${p.share}%"></span>`;
    return `<div class="plot-row">
      <span>${p.name.startsWith('+') ? `Pose rewards ${p.name}` : p.name}</span>
      <b>${work ? `${p.work.toFixed(2)} J` : `${p.share}%`}</b>
      <div class="plot-bar" role="img" aria-label="${work ? `Arm ${p.arm} J, hand ${p.hand} J` : `Hand share ${p.share}%`}">${segments}</div>
    </div>`;
  });
  document.getElementById('breakdown').innerHTML = `<div class="plot-key">${legend}</div>${rows.join('')}`;
}
for (const button of measures) button.onclick = () => showMeasure(button);
showMeasure(measures[0]);
document.getElementById('tradeoff').hidden = false;

// Removing the frame also tears down the simulation workers.
const player = document.getElementById('demo-player');
const standalone = player.querySelector('a');
let active;
function closeDemo(restoreFocus) {
  player.querySelector('iframe').remove();
  player.hidden = true;
  active.removeAttribute('aria-current');
  active.setAttribute('aria-expanded', 'false');
  if (restoreFocus) active.focus();
  active = null;
}
player.querySelector('button').onclick = () => closeDemo(true);

for (const link of document.querySelectorAll('.demo-list a')) {
  link.setAttribute('aria-controls', player.id);
  link.setAttribute('aria-expanded', 'false');
  link.onclick = event => {
    if (event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    if (active === link) return closeDemo(true);
    if (active) closeDemo(false);
    active = link;
    active.setAttribute('aria-current', 'true');
    active.setAttribute('aria-expanded', 'true');
    const name = link.querySelector('b').textContent;
    const frame = document.createElement('iframe');
    frame.title = `Interactive demo · ${name}`;
    frame.src = link.href;
    standalone.href = link.href;
    player.querySelector('[role=status]').textContent = name;
    player.hidden = false;
    player.append(frame);
    player.focus({preventScroll:true});
    player.scrollIntoView({block:'nearest'});
  };
}
