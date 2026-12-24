// Small helpers shared by the page's modules.
import { type Tile, kindName, kindOf, tileImage } from '../tiles.ts';

export const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
let lettering = '/glyphs.svg';
export const glyph = (id: string) => `<svg class="glyph" aria-hidden="true"><use href="${lettering}#${id}"/></svg>`;
/** Switches the brush script, including characters already on screen. */
export function setLettering(file: string) {
  lettering = file;
  for (const u of document.querySelectorAll('.glyph use')) u.setAttribute('href', `${file}#${u.getAttribute('href')!.split('#')[1]}`);
}
export const minus = (n: number) => String(n).replace('-', '−');
export const COIN = '<svg class="coin" viewBox="0 0 16 16" aria-hidden="true"><path fill-rule="evenodd" d="M8 .8a7.2 7.2 0 1 0 0 14.4A7.2 7.2 0 0 0 8 .8ZM5.5 5.5h5v5h-5Z"/></svg>';
export const CLOSE = '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M4 4l10 10M14 4L4 14" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';

/** Two sizes of artwork: the small one has bolder strokes. The stylesheet picks. */
export const face = (k: number) => `--s:url(/tiles/${tileImage(k)}-small.webp);--b:url(/tiles/${tileImage(k)}.webp)`;

export function kindHtml(k: number, cls = ''): string {
  return `<span class="tile ${cls}" role="img" aria-label="${kindName(k)}" style="${face(k)}"></span>`;
}
export function tileHtml(t: Tile, cls = ''): string {
  return t < 0 ? '<span class="tile down" role="img" aria-label="Face-down tile"></span>' : kindHtml(kindOf(t), cls);
}
export const setHtml = (tiles: Tile[], hot?: Tile) => `<span class="set">${tiles.map((t) => tileHtml(t, t === hot ? 'hot' : '')).join('')}</span>`;

const drawnHtml = new WeakMap<Element, string>();
/** Replace an element's contents only when they change. `key` stands in when the HTML always differs, as with a running clock. */
export function put(el: Element, html: string, key = html) {
  if (drawnHtml.get(el) === key) return;
  drawnHtml.set(el, key);
  el.innerHTML = html;
}

/** Make `parent` hold exactly these nodes in this order, moving as few as possible. */
export function sync(parent: Element, nodes: Element[]) {
  let at = parent.firstElementChild;
  for (const n of nodes) {
    if (n === at) at = at.nextElementSibling;
    else parent.insertBefore(n, at);
  }
  while (at) {
    const next = at.nextElementSibling;
    at.remove();
    at = next;
  }
}

/** How long it has been since then, in a word or two; nothing for under a minute. */
export function span(since: number): string {
  const min = Math.floor((Date.now() - since) / 60_000);
  if (min < 1) return '';
  if (min < 60) return `${min} min`;
  return min < 48 * 60 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} days`;
}
