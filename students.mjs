import clips from './media/students/clips.mjs?v=students2';

export function taskTabs(section, change) {
  const win = section.ownerDocument.defaultView;
  const tabs = [...section.querySelectorAll('[role=tab]')];
  const panels = section.querySelectorAll('[role=tabpanel]');
  const first = `#${section.id}`;
  let current;
  function select(tab) {
    if (current === tab) return;
    current = tab;
    for (const item of tabs) {
      item.tabIndex = item === tab ? 0 : -1;
      item.setAttribute('aria-selected', String(item === tab));
    }
    for (const panel of panels) {
      panel.hidden = panel.id !== tab.getAttribute('aria-controls');
      if (!panel.hidden) panel.setAttribute('aria-labelledby',tab.id);
    }
    change(tab);
  }
  for (const tab of tabs) {
    tab.onclick = event => {
      if (tab.href && (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) return;
      event.preventDefault();
      select(tab);
      const hash = tab === tabs[0] ? first : `#${tab.id}`;
      if (win.location.hash !== hash) win.history.replaceState(win.history.state,'',hash);
    };
    // Manual activation lets keyboard users inspect tabs without fetching movies.
    tab.onkeydown = event => {
      if (tab.href && event.key === ' ') { event.preventDefault(); tab.click(); return; }
      const shown = tabs.filter(item => item.offsetParent), here = shown.indexOf(tab);
      const target = {ArrowLeft:here-1, ArrowRight:here+1, ArrowUp:here-1, ArrowDown:here+1, Home:0, End:shown.length-1}[event.key];
      if (target === undefined) return;
      event.preventDefault();
      shown[(target + shown.length) % shown.length].focus();
    };
  }
  function follow() {
    const hash = win.location.hash;
    const tab = hash === first ? tabs[0] : tabs.find(item =>
      `#${item.id}` === hash || `#${item.getAttribute('aria-controls')}` === hash);
    if (!tab) return;
    select(tab);
    // Side thumbnails can be a full player-height below the camera controls.
    if (hash !== first && (panels.length > 1 || section.id === 'downstream')) section.scrollIntoView({behavior:'instant'});
  }
  follow();
  if (!current) select(tabs[0]);
  win.addEventListener('hashchange', follow);
  return (tab = tabs[0]) => select(tab);
}

// The assembly replay has event-specific cue buttons. Restore its full
// timeline when returning from another student task.
export function studentTabs(section, assembly, change) {
  const panel = section.querySelector('[role=tabpanel]');
  const source = section.querySelector('#student-source');
  const original = source.textContent;
  return taskTabs(section, tab => {
    const task = tab.id.slice('replay-'.length);
    for (const note of panel.querySelectorAll('.student-take p')) note.hidden = note.dataset.task !== task;
    const film = task === 'assembly' ? assembly : clips[task];
    panel.classList.toggle('camera-only', !film.touch);
    section.querySelector('#touch-key').hidden = !film.touch;
    if (task === 'assembly') {
      source.textContent = original;
      change(assembly);
      return;
    }
    source.textContent = task === 'peg' ? 'Multitask student' : 'Single-task student';
    change({
      folder:`media/students/${task}`, touch:film.touch, end:film.frames/30,
      stages:film.chapters.map(([start,label]) => ({start,label,detail:label}))
    });
  });
}
