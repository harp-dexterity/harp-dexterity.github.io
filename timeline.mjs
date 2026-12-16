export function timestamp(seconds) {
  const ticks = Math.round(seconds * 100);
  return `${Math.floor(ticks / 6000)}:${String(Math.floor(ticks / 100) % 60).padStart(2, '0')}.${String(ticks % 100).padStart(2, '0')}`;
}

// Use the player's native units: integer samples for the USD scene, seconds for video.
export function timeline(figure) {
  const root = document.querySelector('#transport').content.firstElementChild.cloneNode(true);
  figure.querySelector('figcaption').before(root);
  const [toggle, slider, stamp, speed, current] = root.querySelector('.transport').children;
  const bands = root.querySelector('.segments');
  const phases = root.querySelector('.phases');
  const groups = figure.querySelector('[data-parts]');
  if (groups) phases.before(groups);
  const name = figure.getAttribute('aria-label');
  slider.setAttribute('aria-label', `${name} time`);
  speed.setAttribute('aria-label', `${name} playback speed`);
  let stages = [], hz = 1, active = -1;

  function chapters(parts, end, unitsPerSecond, jump) {
    hz = unitsPerSecond;
    stages = parts;
    active = -1;
    current.replaceChildren();
    bands.replaceChildren();
    phases.replaceChildren();
    if (groups) {
      groups.replaceChildren();
      const sections = parts.filter((stage,i) => !i || stage.part !== parts[i-1].part);
      groups.hidden = sections.length < 2;
      const timed = parts.every(stage => !stage.label);
      if (!groups.hidden) sections.forEach(({part,start}, index) => {
        const button = document.createElement('button');
        // Align each part with its entire interval on the scrubber, not just its first action.
        button.style.setProperty('--length', (sections[index+1]?.start ?? end) - start);
        button.textContent = part;
        if (sections.length > 5) button.dataset.number = index + 1;
        if (timed) {
          const time = document.createElement('small');
          time.textContent = timestamp(start / hz);
          button.append(time);
        }
        button.dataset.part = part;
        button.title = `${part} · ${timestamp(start / hz)}`;
        button.setAttribute('aria-label',button.title);
        button.onclick = () => jump(start);
        groups.append(button);
      });
    }
    phases.scrollLeft = 0;
    root.classList.toggle('segmented', stages.length > 0);
    stages.forEach(({ start, label, detail }, i) => {
      const length = (stages[i + 1]?.start ?? end) - start;
      if (!(length > 0)) throw Error(`Invalid ${name} chapter: ${label}`);
      const segment = document.createElement('i');
      const button = document.createElement('button');
      segment.style.setProperty('--length', length);
      button.style.setProperty('--length', length);
      button.textContent = label;
      const time = document.createElement('small');
      time.textContent = timestamp(start / hz);
      button.append(time);
      button.title = `Play from ${time.textContent} · ${detail}`;
      button.setAttribute('aria-label', button.title);
      button.onclick = () => jump(start);
      button.disabled = toggle.disabled;
      bands.append(segment);
      phases.append(button);
    });
  }

  function display(position, duration) {
    slider.disabled = toggle.disabled || !duration;
    slider.max = duration;
    slider.value = position;
    root.style.setProperty('--progress', `${duration ? position * 100 / duration : 0}%`);
    stamp.textContent = `${timestamp(position / hz)} / ${duration ? timestamp(duration / hz) : '–:––.––'}`;
    const index = stages.findLastIndex(part => part.start <= position);
    if (active !== index) {
      active = index;
      const {detail, cue, part} = stages[index];
      if (cue) {
        const replay = document.createElement('button');
        replay.textContent = detail;
        replay.title = 'Replay from three seconds before this milestone';
        replay.setAttribute('aria-label', `${detail}. ${replay.title}`);
        replay.onclick = cue;
        current.replaceChildren(replay);
      } else current.textContent = detail;
      if (groups) {
        phases.hidden = !stages[index].label;
        for (const button of groups.children) {
          button.setAttribute('aria-pressed', String(button.dataset.part === part));
        }
      }
      phases.querySelectorAll('button').forEach((button, i) => {
        if (groups) button.hidden = stages[i].part !== part;
        button.setAttribute('aria-pressed', String(i === index));
      });
      const button = phases.children[index];
      if (phases.scrollWidth > phases.clientWidth) {
        phases.scrollLeft = button.offsetLeft - (phases.clientWidth - button.offsetWidth) / 2;
      }
    }
    slider.setAttribute('aria-valuetext', `${current.textContent} ${stamp.textContent}`.trim());
  }

  slider.step = 'any';
  slider.onkeydown = event => {
    const value = Number(slider.value);
    const delta = event.shiftKey ? hz : hz === 1 ? 1 / 30 : 1;
    let target;
    switch (event.key) {
      case 'Home': target = 0; break;
      case 'End': target = Number(slider.max); break;
      case 'ArrowRight': case 'ArrowUp': target = value + delta; break;
      case 'ArrowLeft': case 'ArrowDown': target = value - delta; break;
      case 'PageDown': target = stages[active + 1]?.start ?? Number(slider.max); break;
      case 'PageUp': target = stages[active - 1]?.start ?? 0; break;
      case ' ': case 'Enter': event.preventDefault(); toggle.click(); return;
      default: return;
    }
    event.preventDefault();
    slider.value = Math.max(0, Math.min(Number(slider.max), target));
    slider.oninput();
  };
  function state(label) {
    toggle.textContent = label;
    toggle.toggleAttribute('data-playing', label === 'Pause');
  }
  function enable() {
    for (const control of root.querySelectorAll('button,input,select')) control.disabled = false;
  }
  return { root, toggle, slider, speed, chapters, display, state, enable };
}
