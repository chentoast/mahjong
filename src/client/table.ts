// The table itself: who has what, tiles in motion, claims, and your own hand.
import type { Action, GameView } from '../game.ts';
import type { RoomView } from '../protocol.ts';
import { type Tile, byKind, kindName, kindOf, tileImage, windName } from '../tiles.ts';
import { $, COIN, esc, face, glyph, minus, put, setHtml, span, sync } from './dom.ts';
import { certain, drawFans, fansOpen, spotlight, watchFans } from './fans.ts';
import { type Box, CLAIM, CROSS, type Entrance, box, capture, fly, forget, lastBox, settle } from './motion.ts';

export const PLACE = ['me', 'right', 'top', 'left'];

const icon = (d: string) => `<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="${d}" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>`;
const seat = (p: string) => `<section class="plate ${p}" id="p-${p}"><div class="who"></div><div class="backs"></div><div class="sets"></div></section><div class="river ${p}" id="r-${p}" role="group"></div>`;
export const TABLE = `<main class="table">
  <div class="bar"><b id="t-round"></b>
    <span class="tools"><button class="tool" data-do="fans">Fan guide</button><button class="icon" data-do="pause" aria-label="Pause the game">${icon('M7 4v12M13 4v12')}</button><button class="icon" data-do="menu" aria-label="Menu">${icon('M3 6h14M3 10h14M3 14h14')}</button></span></div>
  <div class="wall" id="t-wall"><span class="pile" aria-hidden="true"><i class="tile down"></i><i class="tile down"></i><i class="tile down"></i></span><span id="t-left"></span></div>
  ${['top', 'left', 'right'].map(seat).join('')}
  <div class="river me" id="r-me" role="group"></div>
  <div id="t-over"></div>
  <div class="mine"><div id="t-toast"></div>
    <section class="plate me" id="p-me"><div class="who"></div><div class="sets"></div></section>
    <div class="hintrow"><div id="t-clock"></div><div id="t-hint" aria-live="polite"></div><button class="text" id="t-sort" data-do="sort" hidden>Sort</button></div>
    <div class="hand" id="t-hand"></div></div>
  <div id="t-paused"></div>
</main>`;

export interface Hooks {
  play(a: Action): void;
  render(): void;
  answered(g: GameView): boolean; // already sent an answer for this step
  note?: string; // said in place of the usual hint, while catching up
}

const tiles = new Map<string, HTMLElement>();
let picked: Tile | null = null;
let dismissed = -1; // step at which I waved away an optional gang or win
let shownHand = -1;
let quietUntil = 0; // a draw waits until the discard before it has landed
// Everyone else's tiles, by seat. Each back keeps its identity, so that a gap closes instead of the row being redrawn.
let backs: string[][] = [[], [], [], []];
let backNo = 0;
let table = ''; // its code
let refocus = -1; // where in my hand the keyboard was when it discarded
/** The layout with everyone round the table; the same test as in the stylesheet. */
const WIDE = matchMedia('(min-width: 560px) and (min-aspect-ratio: 1/1)');
let order: Tile[] = []; // my hand, the way I like it
let manual = false;
let tucked: Tile | null = null; // drawn, and already put in its place by Sort
let loose: Tile | null = null; // drawn and still sitting at the end, not placed by me

export function resetTable() {
  shownMoney.length = 0;
  tiles.clear();
  forget();
  picked = null;
  dismissed = shownHand = -1;
  mark?.el.remove();
  mark = null;
  order = [];
  manual = false;
  drag = null;
}

// Load all the artwork up front and hold on to it, so that no tile ever appears blank.
const art: HTMLImageElement[] = [];
export function preload() {
  if (art.length) return;
  const wide = matchMedia('(min-width: 600px)').matches;
  const names = [...Array(42).keys()].map(tileImage);
  for (const src of [...names.map((n) => (wide ? n : `${n}-small`)), 'back', ...names.map((n) => (wide ? `${n}-small` : n))]) {
    const i = new Image();
    i.src = `/tiles/${src}.webp`;
    i.decode().catch(() => {});
    art.push(i);
  }
}

/** The one element for this tile, wherever it is now. */
function piece(key: string, t: Tile, where: string, owner: number, cls = ''): HTMLElement {
  let el = tiles.get(key);
  if (!el) {
    el = document.createElement('div');
    tiles.set(key, el);
  }
  const hand = where === 'hand';
  const name = `tile ${cls}${t < 0 ? ' down' : ''}${hand ? ' own' : ''}${el.classList.contains('fly') ? ' fly' : ''}`;
  if (el.className !== name) el.className = name;
  if (el.dataset.t !== String(t)) {
    el.dataset.t = String(t);
    el.setAttribute('role', 'img');
    if (t >= 0) {
      const k = kindOf(t);
      el.dataset.k = String(k);
      el.style.cssText = face(k);
      el.setAttribute('aria-label', kindName(k));
    } else el.setAttribute('aria-label', 'Face-down tile');
  }
  if (el.dataset.at !== where) {
    el.dataset.at = where;
    el.setAttribute('role', hand ? 'button' : 'img');
    if (hand) el.tabIndex = 0;
    else el.removeAttribute('tabindex');
    if (!hand) el.removeAttribute('aria-pressed');
  }
  el.dataset.seat = String(owner);
  return el;
}

const groups = new Map<string, HTMLElement>();
function group(key: string, cls: string, members: HTMLElement[]): HTMLElement {
  let el = groups.get(key);
  if (!el) {
    el = document.createElement('span');
    groups.set(key, el);
  }
  el.className = cls;
  sync(el, members);
  return el;
}

/** Fit new tiles into the order I have; a tile just drawn stays at the end until I discard. */
function arrange(g: GameView) {
  // The arrangement is kept in the browser, one hand per table, so it is still there days later.
  const saved = `order-${table}`;
  if (!order.length && g.hand.length) {
    try {
      const o = JSON.parse(localStorage.getItem(saved) ?? 'null');
      if (o?.hand === g.handNo && Array.isArray(o.order)) (order = o.order), (manual = true);
    } catch {
      // Nothing saved, or storage is off.
    }
  }
  if (!manual) order = g.hand.filter((t) => t !== g.drawn || t === tucked).sort(byKind);
  else {
    order = order.filter((t) => g.hand.includes(t) && (t !== loose || t === g.drawn));
    for (const t of g.hand) {
      if (order.includes(t) || t === g.drawn) continue;
      let at = -1;
      order.forEach((x, i) => {
        if (kindOf(x) <= kindOf(t) && (at < 0 || kindOf(x) >= kindOf(order[at]))) at = i;
      });
      order.splice(at < 0 ? order.length : at + 1, 0, t);
    }
  }
  if (g.drawn !== null && !order.includes(g.drawn)) order.push((loose = g.drawn));
  else if (g.drawn === null) loose = null;
  if (manual)
    try {
      localStorage.setItem(saved, JSON.stringify({ hand: g.handNo, order }));
    } catch {
      // The arrangement then lasts until the page is reloaded.
    }
}

/** Late in a long hand the discards may not fit at full size; shrink them just enough that nothing overlaps. */
let scale = 1;
function fit(reset = false) {
  const t = $('.table')!;
  if (reset) scale = 1;
  const crowded = () => {
    const parts = ['#t-wall', '.mine', ...PLACE.filter((p) => p !== 'me').map((p) => `#p-${p}`)].map((s) => {
      const e = $(s)!;
      const b = box(e);
      return [b.x, b.y, b.x + b.w, b.y + e.offsetHeight];
    });
    for (const p of PLACE) {
      const all = [...$(`#r-${p}`)!.children].map((e) => ({ ...box(e as HTMLElement), h: (e as HTMLElement).offsetHeight }));
      if (all.length) parts.push([Math.min(...all.map((b) => b.x)), Math.min(...all.map((b) => b.y)), Math.max(...all.map((b) => b.x + b.w)), Math.max(...all.map((b) => b.y + b.h))]);
    }
    return parts.some((a, i) => parts.some((b, j) => j > i && a[0] < b[2] - 1 && b[0] < a[2] - 1 && a[1] < b[3] - 1 && b[1] < a[3] - 1));
  };
  t.style.setProperty('--fit', String(scale));
  while (scale > 0.6 && crowded()) t.style.setProperty('--fit', String((scale = Math.round((scale - 0.05) * 100) / 100)));
}

/** Where every tile lying face up on the table is: in whose flowers, sets or discards. */
function places(g: GameView): Map<Tile, string> {
  const at = new Map<Tile, string>();
  g.seats.forEach((s, i) => {
    for (const t of s.flowers) at.set(t, `f${i}`);
    for (const m of s.melds) for (const t of m.tiles) at.set(t, `m${i}`);
    for (const t of s.discards) at.set(t, `r${i}`);
  });
  return at;
}

/** Whether the table on screen is this table at this moment of the game. */
export const showing = (code: string, g: GameView) => !!$('#t-hand') && table === code && shown?.handNo === g.handNo && shown.step === g.step;

/** Draw the table. With `since`, the table as it was last seen, every tile that has moved since is marked;
 *  `still` puts everything straight where it belongs. */
export function drawTable(r: RoomView, receivedAt: number, hooks: Hooks, since: GameView | null = null, still = false) {
  const g = r.game!;
  const was = since && places(since);
  const moved = (t: Tile, at: string) => (was && t >= 0 && was.get(t) !== at ? ' missed' : '');
  shown = g;
  table = r.code;
  capture();
  preload();
  const first = shownHand < 0;
  const newHand = shownHand !== g.handNo;
  if (newHand) {
    tiles.clear();
    groups.clear();
    forget();
    backs = [[], [], [], []];
    order = [];
    manual = false;
    picked = null;
    shownHand = g.handNo;
  }
  const dealing = newHand && g.phase !== 'over' && g.seats.every((s) => !s.discards.length && !s.melds.length);

  if (picked !== null && !g.hand.includes(picked)) picked = null;
  if (drag && !g.hand.includes(drag.tile)) endDrag(false);

  const left: Box[][] = [[], [], [], []]; // where tiles have just left someone's hand

  put($('#t-round')!, `${windName(g.roundWind)} round`);
  put($('#t-left')!, `<b>${g.wall}</b> left`);

  for (let i = 0; i < 4; i++) {
    const place = PLACE[(i - g.you + 4) % 4];
    const s = g.seats[i];
    const p = r.seats[i]!;
    const mine = i === g.you;
    const plate = $(`#p-${place}`)!;
    const turn = g.phase === 'turn' && g.turn === i;
    plate.classList.toggle('turn', turn);
    plate.classList.toggle('thinking', turn && !mine && !r.paused);
    const fan = mine && g.phase !== 'over' ? certain(g).reduce((n, l) => n + l.fan, 0) : 0;
    put(
      plate.querySelector('.who')!,
      `<span class="seal">${glyph('w' + s.wind)}<span class="sr">${windName(s.wind)}</span></span><span class="id"><span class="name">${mine ? 'You' : esc(p.name)}<i class="dots"><i></i><i></i><i></i></i></span><span class="sub"><span class="money">${COIN}<b data-money="${i}"></b></span>${s.wind === 0 ? '<span>Dealer</span>' : ''}${p.away === null ? '' : `<em>Away ${span(p.away)}</em>`}</span></span>${mine && g.phase !== 'over' ? `<button class="tool sure" data-do="fans">${fan} fan so far</button>` : ''}`,
    );

    const won = g.result?.winner === i ? g.result.tile : null;
    const sets: HTMLElement[] = [];
    if (s.flowers.length) sets.push(group(`f${i}`, 'set flowers', s.flowers.map((t) => piece(String(t), t, 'flower', i, moved(t, `f${i}`)))));
    s.melds.forEach((m, n) => {
      const down = (j: number) => m.concealed && (m.tiles[j] < 0 || (mine && g.phase !== 'over' && (j === 0 || j === 3)));
      sets.push(group(`m${i}-${n}`, 'set', m.tiles.map((t, j) => piece(t < 0 ? `g${i}-${n}-${j}` : String(t), down(j) ? -1 : t, 'set', i, (g.claimed?.seat === i && t === g.claimed.tile ? 'hot' : '') + moved(t, `m${i}`)))));
    });
    if (!mine) {
      if (g.result) sync(plate.querySelector('.backs')!, []);
      if (g.result) sets.push(group(`h${i}`, 'set reveal', [...g.result.hands[i], ...(won === null ? [] : [won])].map((t) => piece(String(t), t, 'set', i, t === won ? 'hot' : ''))));
      else {
        const row = backs[i];
        while (row.length > s.count) {
          const [id] = row.splice(Math.floor(Math.random() * row.length), 1);
          const e = tiles.get(id)!;
          const b = lastBox(e);
          if (b) left[i].push(b);
          tiles.delete(id);
        }
        while (row.length < s.count) row.push(`b${backNo++}`);
        const drawn = s.count % 3 === 2;
        sync(plate.querySelector('.backs')!, row.map((id, n) => piece(id, -1, 'back', i, drawn && n === s.count - 1 ? 'fresh' : '')));
      }
    }
    // My own hand stays below, so the tile that won it goes with my sets.
    if (won !== null && mine && !g.hand.includes(won)) sets.push(group(`w${i}`, 'set', [piece(String(won), won, 'set', i, 'hot')]));
    sync(plate.querySelector('.sets')!, sets);
    const river = $(`#r-${place}`)!;
    river.setAttribute('aria-label', `${mine ? 'Your' : p.name + '’s'} discards`);
    sync(river, s.discards.map((t) => piece(String(t), t, 'river', i, (g.lastDiscard?.tile === t ? 'hot' : '') + moved(t, `r${i}`))));
  }

  drawMoney(g, first);
  if (!drag) drawHand(g);
  if (g.phase === 'over') drag = null;

  fit(newHand);

  // Where newcomers come from. When a discard and the next draw arrive together, show them one after the other.
  const wall = box($('#t-wall .pile .tile')!);
  const now = performance.now();
  const last = g.lastDiscard && tiles.get(String(g.lastDiscard.tile));
  if (last && last.dataset.was !== 'river' && last.dataset.at === 'river') quietUntil = now + CROSS + 260;
  const pause = Math.max(0, quietUntil - now);
  const flowered = [...tiles.values()].some((e) => e.isConnected && e.dataset.at === 'flower' && !lastBox(e));
  const middle = (who: number): Box => {
    const b = box($(`#p-${PLACE[(who - g.you + 4) % 4]}`)!);
    return { x: b.x + b.w / 2, y: b.y, w: 24 };
  };
  const entrance = (el: HTMLElement): Entrance | null => {
    const at = el.dataset.at!;
    const who = Number(el.dataset.seat);
    if (dealing) {
      const turnOrder = (who - g.dealer + 4) % 4;
      const n = Math.max(0, Array.prototype.indexOf.call(el.parentElement!.children, el));
      const round = Math.min(3, Math.floor(n / 4));
      const delay = at === 'flower' ? 2150 + n * 120 : n === 13 ? 2700 : (round * 4 + turnOrder) * 130 + (n % 4) * 25;
      return { from: wall, delay, flip: at !== 'back' };
    }
    if (at === 'flower') return { from: wall, delay: pause, flip: true };
    if (at === 'hand' || at === 'back') return { from: wall, delay: pause + (flowered ? 420 : 0), time: 560, flip: at === 'hand' };
    return { from: left[who].shift() ?? middle(who), delay: 0, time: at === 'set' ? CLAIM : CROSS, flip: true };
  };
  // A hand makes room for a new tile only when that tile sets off.
  const drawer = [...tiles.values()].find((e) => e.isConnected && (e.dataset.at === 'hand' || e.dataset.at === 'back') && !lastBox(e))?.dataset.seat;
  const wait = (el: HTMLElement) => (el.dataset.seat === drawer && (el.dataset.at === 'hand' || el.dataset.at === 'back') ? pause : 0);
  settle(tiles.values(), still || (first && !dealing) ? null : entrance, drag?.el, wait);
  for (const e of tiles.values()) e.dataset.was = e.dataset.at;

  drawPrompts(r, g, receivedAt, hooks);
  highlight();
  if (fansOpen()) drawFans(g, r.settings.minFan, r.settings.discarderPaysAll);
  put(
    $('#t-paused')!,
    r.paused ? `<div class="paused" role="alertdialog" aria-label="Paused"><h2>Paused</h2>${r.paused === r.seats[g.you]!.name ? '' : `<p>${esc(r.paused)} paused the game.</p>`}<button class="btn" data-do="resume">Resume</button></div>` : '',
  );

  drawMark(r, g, first);
}

/** A new game starts from sorted hands, even in a browser that has played at this table before. */
export function forgetOrder(code: string) {
  try {
    localStorage.removeItem(`order-${code}`);
  } catch {
    // Storage is off; there was nothing to forget.
  }
}

function drawHand(g: GameView) {
  arrange(g);
  sync(
    $('#t-hand')!,
    order.map((t) => {
      const el = piece(String(t), t, 'hand', g.you, `${t === picked ? 'up' : ''}${t === g.drawn && order.at(-1) === t && t !== tucked ? ' drawn' : ''}`);
      el.style.order = '';
      el.setAttribute('aria-pressed', String(t === picked));
      return el;
    }),
  );
  if (refocus >= 0 && document.activeElement === document.body) {
    // The tile that had the focus has gone to the table; stay in the hand.
    tiles.get(String(order[Math.min(refocus, order.length - 1)]))?.focus();
    refocus = -1;
  }
  $('#t-sort')!.hidden = g.phase === 'over' || order.every((t, i) => !i || kindOf(order[i - 1]) <= kindOf(t));
}

const shownMoney: number[] = [];
/** Money rolls up or down to its new amount, with the change floating beside it. */
function drawMoney(g: GameView, first: boolean) {
  g.seats.forEach((s, i) => {
    const show = (n: number) => document.querySelectorAll(`[data-money="${i}"]`).forEach((e) => (e.textContent = minus(Math.round(n))));
    const from = shownMoney[i] ?? s.score;
    shownMoney[i] = s.score;
    if (first || from === s.score) return show(from);
    const d = s.score - from;
    for (const e of document.querySelectorAll(`[data-money="${i}"]`)) {
      const c = document.createElement('i');
      c.className = d > 0 ? 'change up-pts' : 'change down-pts';
      c.textContent = d > 0 ? `+${d}` : minus(d);
      e.parentElement!.append(c);
      setTimeout(() => c.remove(), 2600);
    }
    const t0 = performance.now() + 500;
    const tick = (t: number) => {
      if (shownMoney[i] !== s.score) return; // overtaken by a newer amount
      const k = Math.min(1, Math.max(0, (t - t0) / 900));
      show(from + d * (1 - (1 - k) ** 3));
      if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

function clock(r: RoomView, receivedAt: number, last = Infinity): string {
  if (!r.timer) return '';
  const left = Math.max(0, r.timer.left - (performance.now() - receivedAt));
  const total = Math.min(last, r.timer.total);
  return `<div class="clock"><i style="animation-duration:${total}ms;animation-delay:${Math.round(left - total)}ms"></i></div>`;
}

function drawPrompts(r: RoomView, g: GameView, receivedAt: number, hooks: Hooks) {
  const sent = hooks.answered(g) || !!r.paused;
  const myTurn = g.phase === 'turn' && g.turn === g.you && !sent;
  const o = sent ? null : g.options;
  let choices = '';
  const choice = (id: string, name: string, act: Action, html: string, win = false) =>
    `<button class="choice${win ? ' win' : ''}" data-act="${esc(JSON.stringify(act))}"><span>${glyph(id)}${name}</span>${html}</button>`;
  if (o) {
    const t = g.offered!.tile;
    const like = g.hand.filter((x) => kindOf(x) === kindOf(t));
    if (o.hu) choices += choice('hu', 'Hu', { t: 'claim', claim: 'hu' }, setHtml([t]), true);
    if (o.gang) choices += choice('gang', 'Gang', { t: 'claim', claim: 'gang' }, setHtml([...like, t], t));
    if (o.peng) choices += choice('peng', 'Peng', { t: 'claim', claim: 'peng' }, setHtml([...like.slice(0, 2), t], t));
    for (const w of o.chi) choices += choice('chi', 'Chi', { t: 'claim', claim: 'chi', with: w }, setHtml([...w, t].sort((a, b) => a - b), t));
    choices += `<button class="choice pass" data-act='{"t":"claim","claim":"pass"}'>Pass</button>`;
  } else if (myTurn && dismissed !== g.step && (g.canZimo || g.gangs.length)) {
    if (g.canZimo) choices += choice('hu', 'Hu', { t: 'zimo' }, setHtml([g.drawn!]), true);
    for (const k of g.gangs) choices += choice('gang', 'Gang', { t: 'gang', kind: k }, setHtml([0, 1, 2, 3].map((i) => k * 4 + i)));
    choices += '<button class="choice pass" data-do="dismiss">Not now</button>';
  }
  put($('#t-toast')!, choices && `<div class="toast" role="group" aria-label="${o ? 'You can claim this tile' : 'You can do this now'}"><div class="choices">${choices}</div>${o ? clock(r, receivedAt) : ''}</div>`, `${choices}${g.step}${r.timer?.total}`);
  // The turn clock stays out of sight until the last twenty seconds.
  put($('#t-clock')!, myTurn ? clock(r, receivedAt, 20_000) : '', `${myTurn}${g.step}${r.timer?.total}`);

  let hint = '';
  if (myTurn && g.short) hint = `A complete hand, but only ${g.short.fan} fan. You need ${r.settings.minFan}.`;
  else if (myTurn) hint = picked === null ? 'Your turn to discard' : `Tap the ${kindName(kindOf(picked)).toLowerCase()} again to discard it`;
  else hint = waitingFor(r, g, hooks.answered(g));
  put($('#t-hint')!, hooks.note ?? hint);
}

/**
 * The other people the table is waiting for: their names, or 'someone' while a discard can be claimed, since who
 * could claim it stays their secret. Null when it is waiting for nobody else, or only for bots.
 */
export function awaited(r: RoomView): string[] | 'someone' | null {
  const g = r.game;
  if (!g || g.finished) return null;
  const people = [0, 1, 2, 3].filter((i) => i !== g.you && !r.seats[i]!.bot);
  const names = (seats: number[]) => (seats.length ? seats.map((i) => r.seats[i]!.name) : null);
  if (g.phase === 'turn') return names(people.filter((i) => i === g.turn));
  if (g.phase === 'claim') return people.length ? 'someone' : null;
  return names(people.filter((i) => !r.seats[i]!.ready));
}

/** Says who the table is waiting for, with a way to tell them, whenever it isn't me. */
function waitingFor(r: RoomView, g: GameView, answered: boolean): string {
  const who = awaited(r);
  if (!who || (g.phase === 'claim' && g.options && !answered) || (g.phase === 'over' && !r.seats[g.you]!.ready)) return '';
  const nudge = ' <button class="text" data-do="nudge">Nudge</button>';
  if (who === 'someone') return `Waiting for an answer to this discard.${nudge}`;
  const p = r.seats[g.turn]!;
  const long = g.phase === 'turn' && p.away !== null ? span(p.away) : '';
  return `Waiting for ${who.map(esc).join(' and ')}${long && `, away ${long}`}.${nudge}`;
}

let shown: GameView | null = null;
/** Outline every tile matching the one picked up, and pick out the tiles for the fan being pointed at. */
function highlight() {
  const k = picked === null ? '' : String(kindOf(picked));
  const g = shown;
  const fits = g && g.phase !== 'over' ? spotlight(g) : null;
  for (const e of tiles.values()) {
    e.classList.toggle('same', e.dataset.at !== 'hand' && e.dataset.k === k && !e.classList.contains('down'));
    const mine = fits !== null && Number(e.dataset.seat) === g!.you && e.dataset.at !== 'river';
    e.classList.toggle('fits', mine && fits.has(Number(e.dataset.t)));
    e.classList.toggle('unfit', mine && !fits.has(Number(e.dataset.t)));
  }
}

let mark: { key: string; seat: number | null; el: HTMLElement } | null = null;
/** One brush character by the player who claimed or won; a win adds its fan. It stays until that player discards,
 *  or until the next hand after a win. The words are for screen readers. */
function drawMark(r: RoomView, g: GameView, first: boolean) {
  const w = g.phase === 'over' ? g.result : null;
  const c = g.claimed;
  const key = w ? `win-${g.handNo}` : c ? `claim-${g.handNo}-${c.n}` : '';
  if (mark && mark.key !== key) {
    const old = mark.el;
    mark = null;
    old.classList.add('going');
    setTimeout(() => old.remove(), 150);
  }
  if (!key) return;
  if (!mark) {
    const seat = w ? w.winner : c!.seat;
    const name = seat === null ? '' : seat === g.you ? 'You' : esc(r.seats[seat]!.name);
    const el = document.createElement('div');
    el.setAttribute('role', 'status');
    el.className = 'call';
    if (!w) el.innerHTML = `${glyph(c!.what)}<span class="sr">${name}: ${c!.what}</span>`;
    else if (w.winner === null) {
      el.classList.add('win', 'two');
      el.innerHTML = `${glyph('liu')}${glyph('ju')}<span class="sr">The wall ran out</span>`;
    } else {
      el.classList.add('win');
      if (w.from === null) el.classList.add('two');
      const digits = w.fan > 10 ? ['n10', `n${w.fan - 10}`] : [`n${w.fan}`];
      el.innerHTML = `${w.from === null ? glyph('zi') + glyph('mo') : glyph('hu')}${w.fan ? `<span class="fan">${[...digits, 'fan'].map(glyph).join('')}</span>` : ''}<span class="sr">${name} won with ${w.fan} fan</span>`;
    }
    // After a reload it is simply there.
    if (first) el.classList.add('still');
    $('.table')!.append(el);
    mark = { key, seat, el };
  }
  placeMark(g);
}

/** Beside that player's discards, in the open part of the table: it stays a while, so it should hide as little as it can. */
export function placeMark(g: GameView) {
  if (!mark) return;
  const { el, seat } = mark;
  const [W, H] = [el.offsetWidth, el.offsetHeight];
  // Settled positions, not where tiles in flight happen to be.
  const t = box($('.table')!);
  const top = (e: Element) => box(e as HTMLElement).y;
  const bottom = (e: Element) => top(e) + (e as HTMLElement).offsetHeight;
  let x = innerWidth / 2;
  let y = innerHeight * 0.45 - H / 2;
  if (seat !== null) {
    const place = PLACE[(seat - g.you + 4) % 4];
    const river = $(`#r-${place}`)!;
    const b = box(river);
    const mine = $('#r-me')!;
    const above = mine.firstElementChild ? Math.min(...[...mine.children].map(top)) : top($('#p-me')!);
    x = b.x + b.w / 2;
    if (place === 'me') y = above - H - 4;
    else {
      const floor = place === 'top' || !WIDE.matches ? above : top($('.mine')!);
      y = Math.max(b.y + 4, Math.min(Math.max(b.y, ...[...river.children].map(bottom)) + 6, floor - H - 4));
    }
  }
  el.style.left = `${Math.max(6, Math.min(innerWidth - W - 6, x - W / 2)) - t.x}px`;
  el.style.top = `${y - t.y}px`;
}

export function dismiss(step: number) {
  dismissed = step;
}
export function sortHand() {
  manual = false;
  tucked = shown?.drawn ?? null;
  try {
    localStorage.removeItem(`order-${table}`);
  } catch {
    // Storage is off; there was nothing to forget.
  }
}
export function unpick(): boolean {
  if (picked === null) return false;
  picked = null;
  return true;
}

// ---------------------------------------------------------------- picking up and rearranging

let drag: { tile: Tile; el: HTMLElement; dx: number; dy: number; home: Box } | null = null;
let press: { tile: Tile; el: HTMLElement; x: number; y: number; id: number } | null = null;
let justDragged = false;

function endDrag(keep: boolean) {
  const d = drag;
  if (!d) return;
  drag = null;
  const r = d.el.getBoundingClientRect();
  d.el.classList.remove('drag');
  d.el.style.translate = '';
  for (const t of order) tiles.get(String(t))!.style.order = '';
  if (keep) {
    sync($('#t-hand')!, order.map((t) => tiles.get(String(t))!));
    fly(d.el, { x: r.left + scrollX, y: r.top + scrollY, w: d.el.offsetWidth }, box(d.el));
  }
}

function follow(x: number, y: number) {
  const d = drag!;
  const left = x - d.dx;
  const top = y - d.dy;
  const cx = left + d.home.w / 2;
  const cy = top + d.el.offsetHeight / 2;
  // The slot whose centre is nearest the tile's own centre.
  let at = 0;
  let near = Infinity;
  order.forEach((t, i) => {
    const e = tiles.get(String(t))!;
    const b = box(e);
    const dist = Math.hypot(b.x + b.w / 2 - cx, (b.y + e.offsetHeight / 2 - cy) * 1.5);
    if (dist < near) (near = dist), (at = i);
  });
  const from = order.indexOf(d.tile);
  if (at !== from) {
    capture();
    order.splice(from, 1);
    order.splice(at, 0, d.tile);
    // Reorder with CSS alone while the finger is down: moving the element itself would drop the touch.
    order.forEach((t, i) => (tiles.get(String(t))!.style.order = String(i)));
    settle(tiles.values(), () => null, d.el);
  }
  const b = box(d.el);
  d.el.style.translate = `${left - b.x}px ${top - b.y}px`;
}

export function listen(getRoom: () => RoomView | null, hooks: Hooks) {
  watchFans(highlight);
  const own = (e: Event) => (e.target as Element).closest?.<HTMLElement>('#t-hand .own') ?? null;

  document.addEventListener('pointerdown', (e) => {
    justDragged = false;
    const el = own(e);
    if (!el || e.button || getRoom()?.game?.phase === 'over') return;
    press = { tile: Number(el.dataset.t), el, x: e.clientX, y: e.clientY, id: e.pointerId };
  });
  document.addEventListener('pointermove', (e) => {
    if (!press || e.pointerId !== press.id) return;
    if (!drag) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 7) return;
      const home = box(press.el);
      const r = press.el.getBoundingClientRect();
      drag = { tile: press.tile, el: press.el, dx: press.x - r.left, dy: press.y - r.top, home };
      picked = null;
      manual = true;
      if (loose === press.tile) loose = null;
      for (const t of order) tiles.get(String(t))!.classList.remove('up', 'drawn');
      press.el.classList.add('drag');
      highlight();
    }
    follow(e.clientX, e.clientY);
  });
  const release = (e: PointerEvent) => {
    if (!press || e.pointerId !== press.id) return;
    press = null;
    if (!drag) return;
    justDragged = true;
    endDrag(true);
    hooks.render();
  };
  document.addEventListener('pointerup', release);
  document.addEventListener('pointercancel', release);

  const choose = (el: HTMLElement) => {
    const g = getRoom()!.game!;
    if (g.phase === 'over') return;
    const t = Number(el.dataset.t);
    if (t === picked && g.phase === 'turn' && g.turn === g.you) return hooks.play({ t: 'discard', tile: t });
    picked = t === picked ? null : t;
    hooks.render();
  };
  document.addEventListener('click', (e) => {
    if (justDragged) {
      justDragged = false;
      return;
    }
    const el = own(e);
    if (el) choose(el);
    else if (!(e.target as Element).closest?.('button, #fans, dialog') && unpick()) hooks.render();
  });
  document.addEventListener('keydown', (e) => {
    const el = own(e);
    if (el && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      if (Number(el.dataset.t) === picked) refocus = order.indexOf(picked);
      choose(el);
    } else if (el && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const next = e.key === 'ArrowLeft' ? el.previousElementSibling : el.nextElementSibling;
      (next as HTMLElement | null)?.focus();
    } else if (e.key === 'Escape' && unpick()) hooks.render();
  });
  // After a change of size everything is simply somewhere else; do not animate it.
  addEventListener('resize', () => {
    if (!getRoom()?.game || !$('#t-hand')) return;
    fit(true);
    settle(tiles.values(), null);
    placeMark(getRoom()!.game!);
  });
}

