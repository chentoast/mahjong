// Every tile on the table is one element that lives as long as the tile is visible. After each update we
// compare where it was with where it is now, and slide it across.
export interface Box {
  x: number;
  y: number;
  w: number;
}
export interface Entrance {
  from: Box;
  delay: number;
  time?: number;
  flip?: boolean; // starts face down and turns over on the way
}

const last = new Map<HTMLElement, Box>();
const running = new Map<HTMLElement, Animation>();
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** Position from layout alone, ignoring any animation in progress. */
export function box(el: HTMLElement): Box {
  let x = 0;
  let y = 0;
  for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) {
    x += e.offsetLeft;
    y += e.offsetTop;
  }
  return { x, y, w: el.offsetWidth };
}
function visible(el: HTMLElement): Box {
  const r = el.getBoundingClientRect();
  return { x: r.left + scrollX, y: r.top + scrollY, w: r.width };
}

const midway = new Map<HTMLElement, Box>();
/**
 * Call before changing the layout. Notes where every tile is now, so that only this change is animated and not
 * whatever has moved the page since the last one (a font arriving, a phone's toolbar hiding, the guide opening),
 * and where tiles still in motion are, so they carry on from there.
 */
export function capture() {
  midway.clear();
  for (const el of running.keys()) if (el.isConnected) midway.set(el, visible(el));
  for (const el of last.keys()) if (el.isConnected) last.set(el, box(el));
}

export const lastBox = (el: HTMLElement) => last.get(el);
export const forget = () => last.clear();

/** Slide everything that moved. `entrance` says where a tile that was not on the table before comes from. */
export function settle(tiles: Iterable<HTMLElement>, entrance: ((el: HTMLElement) => Entrance | null) | null, skip?: HTMLElement | null, wait: (el: HTMLElement) => number = () => 0) {
  const now = new Map<HTMLElement, Box>();
  for (const el of tiles) if (el.isConnected) now.set(el, box(el));
  // Read everything first and animate afterwards, so the browser lays the page out once.
  const moves: [HTMLElement, Box, Box, Entrance | null][] = [];
  for (const [el, to] of now) {
    const was = last.get(el);
    if (el === skip) continue;
    if (!was) {
      const e = entrance?.(el);
      if (e) moves.push([el, e.from, to, e]);
    } else if (Math.abs(was.x - to.x) > 1 || Math.abs(was.y - to.y) > 1) moves.push([el, (running.has(el) && midway.get(el)) || was, to, null]);
  }
  last.clear();
  for (const [el, b] of now) last.set(el, b);
  if (calm.matches || !entrance) return;
  for (const [el, from, to, e] of moves) fly(el, from, to, e, e ? e.delay : wait(el));
}

// Tiles crossing the table travel slowly enough to follow; tiles closing a gap move a little quicker.
export const CROSS = 640;
export const SHIFT = 460;
export const CLAIM = 400; // a claimed tile snaps across
const SNAP = 'cubic-bezier(.2, .7, .2, 1)';
let rate = 1;
/** Play everything this many times faster: for catching up on moves that were missed. */
export const hurry = (times: number) => (rate = times);

export function fly(el: HTMLElement, from: Box, to: Box, e: Entrance | null = null, delay = 0) {
  running.get(el)?.cancel();
  const claimed = el.dataset.at === 'set';
  const time: KeyframeAnimationOptions = { duration: (e?.time ?? (claimed ? CLAIM : el.dataset.at === 'river' ? CROSS : SHIFT)) / rate, delay: delay / rate, easing: claimed ? SNAP : 'cubic-bezier(.4, 0, .2, 1)', fill: 'backwards' };
  const start = `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${to.w ? from.w / to.w : 1})`;
  const a = el.animate(e ? [{ transform: start, opacity: 0 }, { transform: start, opacity: 1, offset: 0.02 }, { transform: 'none', opacity: 1 }] : [{ transform: start }, { transform: 'none' }], time);
  if (e?.flip) el.animate([{ opacity: 1 }, { opacity: 1, offset: 0.3 }, { opacity: 0, offset: 0.65 }, { opacity: 0 }], { ...time, easing: 'linear', pseudoElement: '::before' });
  running.set(el, a);
  el.classList.add('fly');
  const done = () => {
    if (running.get(el) !== a) return;
    running.delete(el);
    el.classList.remove('fly');
  };
  a.onfinish = done;
  a.oncancel = done;
}
