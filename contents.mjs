const nav = document.querySelector('.contents');
const win = document.defaultView;
const chapters = [...nav.querySelectorAll('#chapters > li > a')].map(link => ({
  link, target: document.getElementById(link.hash.slice(1))
}));

let openMenu;
function close() {
  openMenu?.toggle.setAttribute('aria-expanded','false');
  openMenu = null;
}
for (const menu of document.querySelectorAll('.mast-menu')) {
  const toggle = menu.querySelector('button');
  const list = document.getElementById(toggle.getAttribute('aria-controls'));
  toggle.setAttribute('aria-expanded','false');
  toggle.onclick = () => {
    const wasOpen = openMenu?.toggle === toggle;
    close();
    if (wasOpen) return;
    openMenu = {menu, toggle, list};
    toggle.setAttribute('aria-expanded','true');
  };
  list.addEventListener('click', event => {
    if (event.target.closest('a')) close();
  });
}
function dismiss(event) {
  if (openMenu && !openMenu.menu.contains(event.target)) close();
}
document.addEventListener('pointerdown', dismiss);
document.addEventListener('focusin', dismiss);
win.addEventListener('popstate', close);
win.addEventListener('hashchange', close);
win.addEventListener('resize', () => {
  if (openMenu && win.getComputedStyle(openMenu.toggle).display === 'none') close();
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !openMenu) return;
  // The library underneath also handles Escape.
  event.stopImmediatePropagation();
  const {toggle} = openMenu;
  close();
  toggle.focus({preventScroll:true});
}, true);

function currentChapter() {
  const {innerHeight, scrollY, location} = win;
  // Only the in-flow phone menus push the page down.
  const inset = openMenu && win.getComputedStyle(openMenu.list).position === 'static' ? openMenu.list.offsetHeight : 0;
  const end = scrollY + innerHeight + inset >= document.documentElement.scrollHeight - 1;
  let line = inset + Math.max(88, Math.min(110, innerHeight * .2));
  if (end) {
    // A tall viewport may clamp a jump before its target reaches the top.
    const id = location.hash.startsWith('#watch/') ? 'library' : location.hash.slice(1);
    const top = document.getElementById(id)?.getBoundingClientRect().top;
    if (top === undefined || top < inset - 1) return chapters.at(-1);
    line = top;
  }
  return chapters.findLast(c => c.target.getBoundingClientRect().top <= line) ?? chapters[0];
}

let pending = false;
function schedule() {
  if (pending) return;
  pending = true;
  win.requestAnimationFrame(() => {
    pending = false;
    const {link} = currentChapter();
    if (link.hasAttribute('aria-current')) return;
    nav.querySelector('[aria-current]')?.removeAttribute('aria-current');
    link.setAttribute('aria-current', 'location');
  });
}

win.addEventListener('scroll', schedule, {passive:true});
for (const event of ['load', 'pageshow', 'resize', 'hashchange', 'popstate']) {
  win.addEventListener(event, schedule);
}
// Replay expansion, loading posters and reflow can move a heading without scrolling.
const sizes = new ResizeObserver(schedule);
for (const section of document.querySelectorAll('.site-bar, header, main > section, footer')) sizes.observe(section);
schedule();
