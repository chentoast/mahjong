// The page: a welcome screen, a waiting room and the table. State comes whole from the server;
// each region of the screen is redrawn only when its HTML changes.
import type { Action, GameView } from '../game.ts';
import { CODE_LENGTH, type RoomView, type Seen, type ToClient, type ToServer } from '../protocol.ts';
import { $, CLOSE, COIN, esc, glyph, minus, put, setHtml, setLettering, span } from './dom.ts';
import { hurry } from './motion.ts';
import { drawFans, fansOpen, toggleFans } from './fans.ts';
import { type Hooks, TABLE, awaited, dismiss, drawTable, forgetOrder, listen, preload, resetTable, showing, sortHand } from './table.ts';

const app = $('#app')!;
const sheet = $<HTMLDialogElement>('#sheet')!;
const notice = $('#notice')!;

const store = {
  get(k: string) {
    try {
      return localStorage.getItem(k) ?? '';
    } catch {
      return '';
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(k, v);
    } catch {
      // Private browsing: the seat is then only kept until the page closes.
    }
  },
};
// ?as=2 plays as a second person in the same browser, for trying things out on localhost.
const as = location.hostname === 'localhost' ? new URLSearchParams(location.search).get('as') ?? '' : '';
let pid = store.get('pid' + as);
if (!pid) {
  pid = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  store.set('pid' + as, pid);
}

const CODE = `[A-Za-z]{${CODE_LENGTH}}`;
let code = location.pathname.match(new RegExp(`^/t/(${CODE})/?$`))?.[1].toUpperCase() ?? '';
const pidFor = (c: string) => store.get(`seat-${c}${as}`) || pid;

/** The last moment of this table's game that this browser showed someone looking at it. */
function seen(): Seen | undefined {
  const [hand, step] = store.get(`seen-${code}${as}`).split('.').map(Number);
  return Number.isInteger(hand) && Number.isInteger(step) ? { hand, step } : undefined;
}

// The tables this browser has a seat at, most recent first, for the welcome screen.
interface Kept {
  code: string;
  at: number;
  with: string[];
}
function tables(): Kept[] {
  try {
    const all: Kept[] = JSON.parse(store.get('tables' + as) || '[]');
    return all.filter((t) => new RegExp(`^[A-Z]{${CODE_LENGTH}}$`).test(t.code) && Array.isArray(t.with));
  } catch {
    return [];
  }
}
function keep(r: RoomView) {
  const others = r.seats.flatMap((s, i) => (s && !s.bot && i !== r.you ? [s.name] : []));
  store.set('tables' + as, JSON.stringify([{ code: r.code, at: Date.now(), with: others }, ...tables().filter((t) => t.code !== r.code)].slice(0, 6)));
}
const drop = (c: string) => store.set('tables' + as, JSON.stringify(tables().filter((t) => t.code !== c)));

let ws: WebSocket | null = null;
let room: RoomView | null = null;
let gone = false;
let sent = -1; // step I have already answered
let shownResult = -1; // hand whose result sheet has been opened
let opened = -1; // hand whose result has been announced, so its buttons may show
let resultTimer = 0;
let sheetKind: '' | 'menu' | 'result' = '';

// ---------------------------------------------------------------- connection

let retry = 0;
let lastHeard = 0;
function connect() {
  const s = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/rooms/${code}/ws`);
  ws = s;
  s.onopen = () => {
    lastHeard = Date.now();
    send({ t: 'hello', pid: pidFor(code), seen: seen() });
    say('');
  };
  s.onmessage = (e) => {
    if (ws !== s) return; // a table this page has already left
    lastHeard = Date.now();
    if (e.data === 'pong') return;
    const m = JSON.parse(e.data) as ToClient;
    if (m.t === 'gone') {
      gone = true;
      room = null;
      drop(code);
      render();
    } else if (m.t === 'error' || m.t === 'note') say(m.message, 4000);
    // Carrying on in a seat from another device: this is its id at this table from now on.
    else if (m.t === 'seat') /^[0-9a-f]{32}$/.test(m.pid) && store.set(`seat-${code}${as}`, m.pid);
    else {
      retry = 0;
      if (m.room.game?.step !== room?.game?.step) sent = -1;
      room = m.room;
      receivedAt = performance.now();
      if (room.you !== null) keep(room);
      if (m.missed && room.game && !replay && document.visibilityState === 'visible') catchUp(m.missed);
      else render();
    }
  };
  s.onclose = () => {
    if (ws !== s) return;
    ws = null;
    if (gone || !code) return;
    if (retry > 0) say('Reconnecting…');
    setTimeout(() => !ws && code && connect(), Math.min(5000, 300 * 2 ** retry++));
  };
}
function send(m: ToServer) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
}
setInterval(() => {
  if (ws?.readyState !== WebSocket.OPEN) return;
  if (Date.now() - lastHeard > 40000) probe();
  else ws.send('ping');
}, 15000);
/** After a silence (a sleeping phone, a hidden tab), ask before giving up on the connection. */
function probe() {
  const s = ws;
  const asked = Date.now();
  // A page someone is looking at says hello, which also tells the server they are back.
  if (document.visibilityState === 'visible') send({ t: 'hello', pid: pidFor(code), seen: seen() });
  else s?.send('ping');
  setTimeout(() => s === ws && lastHeard < asked && s?.close(), 6000);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (ws?.readyState === WebSocket.OPEN) probe();
  keepAwake();
});

/** Hold the screen on during a game. The browser lets go whenever the page is hidden, and may refuse until a tap. */
let awake: WakeLockSentinel | null = null;
let asking = false;
async function keepAwake() {
  if (!room?.game) {
    awake?.release();
    awake = null;
  } else if (!asking && (!awake || awake.released) && document.visibilityState === 'visible' && navigator.wakeLock) {
    asking = true;
    awake = await navigator.wakeLock.request('screen').catch(() => null);
    asking = false;
  }
}
document.addEventListener('pointerdown', keepAwake);

let noticeTimer = 0;
function say(text: string, ms = 0) {
  clearTimeout(noticeTimer);
  notice.textContent = text;
  if (ms) noticeTimer = window.setTimeout(() => (notice.textContent = ''), ms);
}

let receivedAt = 0;
function screen(name: string, html: string) {
  if (app.dataset.screen === name) return;
  app.dataset.screen = name;
  app.innerHTML = html;
  if (name === 'table') resetTable();
}

// ---------------------------------------------------------------- screens

function render() {
  const g = room?.game ?? null;
  if (!g) stopReplay(); // the game being caught up on has ended
  document.body.classList.toggle('playing', !!g);
  if (!code || gone) home();
  else if (!room) screen('loading', '<main class="page"><p class="soft">Finding your table…</p></main>');
  else if (room.you === null) join();
  else if (!g) waiting();
  else if (!replay) table(g);
  // The final scores stay up until each person puts them away, even once someone has gone back to the waiting room.
  // Not the scores of a hand in a game that someone has since ended by withdrawing.
  if (!g && sheetKind && !(sheetKind === 'result' && room?.you != null && !room.ended)) closeSheet();
  if (!awake || !g) keepAwake();
  document.title = g && sent !== g.step && (g.options || (g.phase === 'turn' && g.turn === g.you)) ? 'Your turn · Mahjong' : 'Mahjong';
}

const nameField = () => `<label>Your name<input type="text" name="name" maxlength="14" autocomplete="nickname" required value="${esc(store.get('name' + as))}"></label>`;
const LOGO = `<h1 class="logo" aria-label="Mahjong">${glyph('ma')}${glyph('jiang')}</h1>`;

function home() {
  const mine = tables();
  const ago = (t: number) => (span(t) ? `${span(t)} ago` : 'just now');
  screen(
    gone ? 'gone' : 'home',
    `<main class="page home"><header>${LOGO}</header>
    <div class="panel">
      ${gone ? `<p>We couldn’t find table ${esc(code)}. Check the code, or start a new table.</p>` : ''}
      ${mine.length ? `<div class="tables"><p class="soft">Your tables</p>${mine.map((t) => `<button class="tablerow" data-do="open" data-code="${t.code}"><b>${t.code}</b><span>${t.with.length ? `with ${esc(t.with.join(', '))}` : 'just you so far'}</span><span class="end">${ago(t.at)}</span></button>`).join('')}</div>` : ''}
      <button class="btn" data-do="create">Start a table</button>
      <div class="or">or join one</div>
      <form class="join" data-form="code"><input type="text" name="code" maxlength="${CODE_LENGTH}" required pattern="${CODE}" autocapitalize="characters" autocomplete="off" spellcheck="false" aria-label="Table code" placeholder="${CODE_LENGTH}-letter code"><button class="btn quiet">Join</button></form>
    </div></main>`,
  );
}

function join() {
  const r = room!;
  const here = r.seats.filter((s) => s && !s.bot).map((s) => esc(s!.name));
  screen(
    `join-${r.canSit}`,
    `<main class="page home"><header>${LOGO}</header>
    <div class="panel"><div id="j-who"></div>
      ${r.canSit ? `<form data-form="sit" class="panel" style="padding:0;box-shadow:none;background:none">${nameField()}<button class="btn">Sit down</button></form>` : '<p>All four seats are taken.</p><button class="btn quiet" data-do="home">Back</button>'}
    </div></main>`,
  );
  // Kept apart from the form, so that someone sitting down doesn't clear a half-typed name. Anyone already at the
  // table, here on another device, carries on by picking their name.
  put($('#j-who')!, `<p>Table <b>${r.code}</b></p>${here.length ? `<p class="soft">Already playing here? Carry on as</p><p class="names">${here.map((n) => `<button class="tool" data-do="carry" data-name="${n}">${n}</button>`).join('')}</p>${r.canSit ? '<p class="soft">or take a seat</p>' : ''}` : ''}`);
}

const SETTINGS: [keyof RoomView['settings'], string, [string, string][]][] = [
  ['minFan', 'Minimum to win', [['0', 'Any hand'], ['1', '1 fan'], ['3', '3 fan']]],
  ['rounds', 'Length', [['1', 'East round'], ['2', 'Two rounds'], ['4', 'Four rounds']]],
  ['discarderPaysAll', 'Whoever discards', [['false', 'Pays double'], ['true', 'Pays for all']]],
  ['pace', 'Time limit', [['none', 'None'], ['relaxed', 'Relaxed'], ['normal', 'Brisk'], ['quick', 'Fast']]],
];

function waiting() {
  const r = room!;
  forgetOrder(r.code);
  store.set(`seen-${code}${as}`, ''); // and nothing of the next game has been seen
  preload();
  screen('waiting', '<main class="page waiting"><div id="w-code" class="panel"></div><div id="w-seats" class="panel"></div><div id="w-set" class="panel"></div><div id="w-go"></div></main>');
  put($('#w-code')!, `<div><p class="soft">Table code</p><p class="code">${r.code}</p></div><button class="btn quiet" data-do="share">Share the link</button>`);
  put(
    $('#w-seats')!,
    `${r.ended ? `<p><b>${esc(r.ended)}</b> withdrew, so the last game ended early. Everyone keeps the money they had.</p>` : ''}<ol class="seats">${r.seats
      .map((s, i) => `<li>${glyph('w' + i)}${s ? `<span>${esc(s.name)}${i === r.you ? ' <span class="soft">(you)</span>' : ''}</span><span class="end">${s.away === null ? (s.host ? 'Host' : '') : `Away ${span(s.away)}`}</span>` : '<span class="empty">Open seat</span>'}</li>`)
      .join('')}</ol>`,
  );
  put(
    $('#w-set')!,
    r.host
      ? `<div class="options">${SETTINGS.map(([k, label, opts]) => `<label>${label}<select data-set="${k}">${opts.map(([v, t]) => `<option value="${v}"${String(r.settings[k]) === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`).join('')}</div>`
      : `<ul class="facts">${SETTINGS.map(([k, label, opts]) => `<li>${label}: ${opts.find(([v]) => v === String(r.settings[k]))?.[1]}</li>`).join('')}</ul>`,
  );
  const bots = r.seats.filter((s) => !s).length;
  // Going home keeps the seat; withdrawing gives it up.
  const ways = '<p class="ways"><button class="text" data-do="home">Back to home screen</button><button class="text" data-do="withdraw">Withdraw</button></p>';
  put($('#w-go')!, r.host ? `<button class="btn" style="width:100%" data-do="start">${bots ? `Start with ${bots} bot${bots > 1 ? 's' : ''}` : 'Start'}</button>${ways}` : `<p style="text-align:center;margin-bottom:0">Waiting for the host to start</p>${ways}`);
}

const LOOKS = {
  scene: [['clouds', 'Cloudy mountains', 'Cloudy Mountains by Mi Youren, 1130'], ['river', 'River', 'River Landscape by Min Zhen, 1788'], ['autumn', 'Autumn journey', 'Traveling in Autumn Mountains by Zha Shibiao, 1684'], ['cliff', 'Lone tree', 'Landscape after Fan Kuan by Mei Qing, 1690'], ['bamboo', 'Bamboo', 'A Solitary Crane in the Bamboo Grove by Tao Hong, early 1600s']],
  paper: [['neutral', 'Neutral', ''], ['cool', 'Cool', ''], ['warm', 'Warm', '']],
  script: [['light', 'Light brush', ''], ['bold', 'Bold brush', '']],
};
type Look = keyof typeof LOOKS;
const chosen = (k: Look) => LOOKS[k].find(([id]) => id === (new URLSearchParams(location.search).get(k) || store.get(k))) ?? LOOKS[k][0];
function dress() {
  for (const k of ['scene', 'paper'] as const) document.documentElement.dataset[k] = chosen(k)[0];
  setLettering(chosen('script')[0] === 'bold' ? '/glyphs-bold.svg' : '/glyphs.svg');
  $('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--paper').trim());
}
dress();

const hooks: Hooks = { play, render, answered: (g) => sent === g.step };

function table(g: GameView) {
  screen('table', TABLE);
  if (caught && caught.step !== g.step) caught = null; // the game has moved on from what was caught up on
  drawTable(room!, receivedAt, hooks, caught?.frames[0]);
  if (document.visibilityState === 'visible') store.set(`seen-${code}${as}`, `${g.handNo}.${g.step}`);
  if (g.phase === 'over') {
    if (shownResult !== g.handNo) {
      shownResult = g.handNo;
      clearTimeout(resultTimer);
      resultTimer = window.setTimeout(openResult, 1650);
    } else if (sheetKind === 'result') openResult();
  } else {
    clearTimeout(resultTimer);
    if (sheetKind === 'result') closeSheet();
  }
  if (room!.paused && sheetKind === 'result') closeSheet(); // it would hide the Resume button
  drawOver(g);
}

// ---------------------------------------------------------------- catching up

// Someone coming back is shown what they missed: the table as they left it, then each move since, quickly. Every tile
// that has moved stays marked until the game moves on.
const FAST = 2.5;
const STEP = 620; // one move at that speed
let replay: { frames: GameView[]; n: number; timer: number } | null = null;
let caught: { frames: GameView[]; step: number } | null = null; // what was replayed, while its marks are up

function catchUp(frames: GameView[]) {
  // After a short gap (a dropped connection, a glance at another tab) the table on screen is still where the
  // replay starts, so it carries on from there. Otherwise the table is laid out afresh as it was last seen.
  const here = app.dataset.screen === 'table' && showing(code, frames[0]);
  replay = { frames, n: here ? 1 : 0, timer: 0 };
  caught = null;
  clearTimeout(resultTimer);
  if (sheetKind) closeSheet();
  document.body.classList.add('playing');
  screen('table', TABLE);
  if (!here) resetTable();
  hurry(FAST);
  nextFrame();
}
function nextFrame() {
  const p = replay!;
  if (p.n === p.frames.length) return caughtUp();
  // The frames are moments, one more than the moves between them; the last move is the one to the present.
  const note = `Catching up: move ${Math.max(1, p.n)} of ${p.frames.length} <button class="text" data-do="skip">Skip</button>`;
  drawTable({ ...room!, game: p.frames[p.n], timer: null }, receivedAt, { ...hooks, answered: () => true, note }, p.frames[0], p.n === 0);
  p.timer = window.setTimeout(nextFrame, p.n++ ? STEP : 450);
}
function stopReplay() {
  if (replay) clearTimeout(replay.timer);
  replay = caught = null;
  hurry(1);
}
function caughtUp() {
  if (!replay) return;
  clearTimeout(replay.timer);
  caught = room?.game ? { frames: replay.frames, step: room.game.step } : null;
  replay = null;
  render();
  hurry(1);
}

// ---------------------------------------------------------------- sheets

function openSheet(kind: typeof sheetKind, html: string) {
  sheetKind = kind;
  put(sheet, html);
  if (!sheet.open) sheet.showModal();
}
function closeSheet() {
  sheetKind = '';
  sheet.close();
}
sheet.addEventListener('close', () => {
  if (sheet.open) return; // a hidden tab hears of this late, when another sheet may be up
  sheetKind = '';
  if (room?.game) render();
});
sheet.addEventListener('click', (e) => e.target === sheet && sheet.close());

const signed = (n: number) => (n > 0 ? `<span class="up-pts">+${n}</span>` : n < 0 ? `<span class="down-pts">−${-n}</span>` : '0');

/** Between hands, with the score sheet put away: the way back to it, and on to the next round. */
function drawOver(g: GameView) {
  const next = g.finished ? '<button class="btn" data-do="lobby">Back to the waiting room</button>' : room!.seats[g.you]!.ready ? '<button class="btn" disabled>Waiting for the others…</button>' : '<button class="btn" data-do="ready">Next round</button>';
  put($('#t-over')!, g.phase === 'over' && opened === g.handNo ? `<div class="over"><button class="btn quiet" data-do="result">Show result</button>${next}</div>` : '');
  const card = $('#t-over .over');
  const mark = $('.call.win');
  if (!card || !mark) return;
  card.style.top = '';
  const [a, b] = [card.getBoundingClientRect(), mark.getBoundingClientRect()];
  if (a.top > b.bottom || a.bottom < b.top || a.left > b.right || a.right < b.left) return;
  const t = $('.table')!.getBoundingClientRect().top;
  const below = b.bottom + 10 + a.height / 2;
  const fits = below + a.height / 2 < $('.mine')!.getBoundingClientRect().top;
  card.style.top = `${(fits ? below : b.top - 10 - a.height / 2) - t}px`;
}

function openResult() {
  const r = room;
  const g = r?.game;
  if (g?.result) {
    opened = g.handNo;
    drawOver(g);
  }
  if (!r || !g?.result || r.paused || (sheet.open && sheetKind === 'menu')) return;
  const w = g.result;
  const name = (i: number) => (i === g.you ? 'You' : esc(r.seats[i]!.name));
  const order = [0, 1, 2, 3].sort((a, b) => g.seats[b].score - g.seats[a].score);
  let body: string;
  if (w.winner === null) body = `<div class="sheethead"><h2>The wall ran out</h2>${closeIcon('See the table')}</div><p>Nobody won this hand, so the dealer stays.</p>`;
  else {
    const how = w.from === null ? 'on a self-drawn tile' : `on ${w.from === g.you ? 'your' : name(w.from) + '’s'} discard`;
    const s = g.seats[w.winner];
    body = `<div class="sheethead">${glyph('hu')}<div><h2>${name(w.winner)} won</h2><p class="soft">${how}</p></div>${closeIcon('See the table')}</div>
      <div class="won">${s.melds.map((m) => setHtml(m.tiles)).join('')}${setHtml(w.hands[w.winner])}${setHtml([w.tile!], w.tile!)}${s.flowers.length ? setHtml(s.flowers) : ''}</div>
      <table>${w.lines.map((l) => `<tr><td>${l.name}</td><td class="zh" lang="zh-Hant">${l.hanzi}</td><td>${l.fan}</td></tr>`).join('') || '<tr><td>No scoring patterns</td><td></td><td>0</td></tr>'}<tr class="sum"><td>Total</td><td></td><td>${w.fan} fan</td></tr></table>`;
  }
  const scores = `<table class="scores">${order.map((i, n) => `<tr class="${g.finished && n === 0 ? 'first' : ''}"><td>${name(i)}${!g.finished && r.seats[i]!.ready ? ' <span class="soft">ready</span>' : ''}</td><td>${signed(w.delta[i])}</td><td>${COIN}${minus(g.seats[i].score)}</td></tr>`).join('')}</table>`;
  const me = r.seats[g.you]!;
  const next = g.finished
    ? `<h2>${order[0] === g.you ? 'You finish' : `${name(order[0])} finishes`} with the most money</h2><button class="btn" data-do="lobby">Back to the waiting room</button>`
    : me.ready
      ? `<button class="btn" disabled>Waiting for the others…</button>${awaited(r) ? '<button class="text" data-do="nudge">Nudge them</button>' : ''}`
      : '<button class="btn" data-do="ready">Next round</button>';
  openSheet('result', `<div class="sheet">${body}${scores}${next}</div>`);
}
const closeIcon = (label: string) => `<button class="icon" data-do="close" aria-label="${label}">${CLOSE}</button>`;

function openMenu() {
  const r = room!;
  openSheet(
    'menu',
    `<div class="sheet"><div class="sheethead"><h2>Table ${r.code}</h2>${closeIcon('Close')}</div>
    <div class="row"><button class="btn quiet" data-do="share">Share the link</button><button class="btn quiet" data-do="home">Home screen</button></div>
    <div class="row"><button class="btn quiet" data-do="nudge">Nudge</button><button class="btn quiet" data-do="withdraw">Withdraw</button></div>
    ${caught ? '<button class="btn quiet" data-do="again">Watch what you missed again</button>' : ''}
    <p>Four sets and a pair wins. <b>Chi</b> takes a run from the player on your left. <b>Peng</b> and <b>gang</b> take three or four of a kind from anyone.${r.settings.minFan ? ` You need at least ${r.settings.minFan} fan to win.` : ''}</p>
    <button class="btn quiet" data-do="fans">Open the fan guide</button>
    ${(['script', 'scene', 'paper'] as const).map((k) => `<div class="looks" role="group"><p>${{ script: 'Chinese lettering', scene: 'Background painting', paper: 'Paper' }[k]}</p>${LOOKS[k].map(([id, n]) => `<button class="tool" data-do="look" data-kind="${k}" data-id="${id}" aria-pressed="${id === chosen(k)[0]}">${n}</button>`).join('')}</div>`).join('')}
    <p class="soft">${chosen('scene')[2]}. Cleveland Museum of Art.</p></div>`,
  );
}

// ---------------------------------------------------------------- input

function play(a: Action) {
  const g = room?.game;
  if (!g || sent === g.step || room!.paused || replay) return;
  if (ws?.readyState !== WebSocket.OPEN) return say('Reconnecting…', 2000);
  sent = g.step;
  send({ t: 'act', step: g.step, a });
  render();
  // If the answer gets lost, let the player try again.
  setTimeout(() => {
    if (sent === g.step && room?.game?.step === g.step && (room.game.options || (room.game.phase === 'turn' && room.game.turn === g.you))) {
      sent = -1;
      render();
    }
  }, 4000);
}

function enter(c: string) {
  code = c;
  gone = false;
  room = null;
  shownResult = opened = sent = -1;
  stopReplay();
  if (fansOpen()) toggleFans(false);
  history.pushState(null, '', c ? `/t/${c}${location.search}` : `/${location.search}`);
  const old = ws;
  ws = null;
  old?.close();
  say('');
  if (c) connect();
  render();
}

/** Hand a message to the phone's share sheet. On a computer, copy it instead, and say so. */
async function give(text: string, url: string, copy = url, copied = 'Link copied') {
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) return await navigator.share({ title: 'Mahjong', text, url });
    await navigator.clipboard.writeText(copy);
    say(copied, 4000);
  } catch (e) {
    if ((e as Error).name !== 'AbortError') prompt('Copy this', copy);
  }
}
const link = () => `${location.origin}/t/${room!.code}`;

/** Tell whoever the table is waiting for, by whatever the players already use to talk to each other. */
function nudge() {
  const who = awaited(room!);
  const text = !who
    ? 'Come and play at the mahjong table'
    : who === 'someone'
      ? 'The mahjong table is waiting for an answer to a discard. Have a look'
      : room!.game!.phase === 'over'
        ? `${who.join(' and ')}, the hand is over at mahjong. Have a look, then press Next round`
        : `${who.join(' and ')}, it’s your turn at mahjong`;
  if (sheetKind === 'menu') closeSheet();
  give(text, link(), `${text}: ${link()}`, 'Message copied. Paste it wherever you all talk.');
}

const actions: Record<string, (b: HTMLButtonElement) => void> = {
  async create(b) {
    b.disabled = true;
    try {
      const res = await fetch('/api/rooms', { method: 'POST' });
      if (!res.ok) throw new Error();
      enter(((await res.json()) as { code: string }).code);
    } catch {
      say('Couldn’t start a table. Please try again.', 4000);
      b.disabled = false;
    }
  },
  // Going home keeps the seat: the table stays in the list, and the others wait.
  home() {
    if (sheetKind) closeSheet();
    enter('');
  },
  open: (b) => enter(b.dataset.code!),
  share: () => give(`Join my mahjong table: ${room!.code}`, link()),
  nudge,
  carry(b) {
    store.set('name' + as, b.dataset.name!);
    send({ t: 'resume', name: b.dataset.name! });
  },
  skip() {
    resetTable(); // straight to the present, without the moves in between
    caughtUp();
  },
  again: () => caught && catchUp(caught.frames),
  start: () => send({ t: 'start' }),
  // Giving up the seat for good. Nobody takes it over, so it ends a game under way.
  withdraw() {
    const g = room?.game;
    if (ws?.readyState !== WebSocket.OPEN) return say('Reconnecting…', 2000);
    if (g && !g.finished && !confirm('Withdraw from this table for good? Nobody takes over your seat, so the game ends for everyone.')) return;
    send({ t: 'leave' });
    drop(code);
    forgetOrder(code);
    for (const k of ['seat', 'seen']) store.set(`${k}-${code}${as}`, '');
    if (sheetKind) closeSheet();
    enter('');
  },
  menu: openMenu,
  close: closeSheet,
  result: openResult,
  ready: () => send({ t: 'ready' }),
  lobby() {
    send({ t: 'lobby' });
    if (sheetKind) closeSheet();
  },
  dismiss() {
    dismiss(room!.game!.step);
    render();
  },
  sort() {
    sortHand();
    render();
  },
  look(b) {
    store.set(b.dataset.kind!, b.dataset.id!);
    dress();
    render();
    openMenu();
  },
  pause: () => send({ t: 'pause', on: true }),
  resume: () => send({ t: 'pause', on: false }),
  fans() {
    if (sheetKind === 'menu') closeSheet();
    toggleFans();
    if (room?.game) drawFans(room.game, room.settings.minFan, room.settings.discarderPaysAll);
  },
};

document.addEventListener('click', (e) => {
  const b = (e.target as Element).closest?.<HTMLButtonElement>('button');
  if (!b || b.disabled) return;
  if (b.dataset.do) return actions[b.dataset.do](b);
  if (b.dataset.act) return play(JSON.parse(b.dataset.act));
});
listen(() => room, hooks);
document.addEventListener('pointerdown', (e) => {
  // On a phone the guide covers the table, so a tap outside puts it away. Beside the table it stays.
  if (fansOpen() && innerWidth < 900 && !(e.target as Element).closest('#fans, [data-do=fans]')) toggleFans(false);
});
document.addEventListener('keydown', (e) => {
  if ((e.target as Element).closest('input, select') || e.metaKey || e.ctrlKey || e.altKey || !room?.game) return;
  if (e.key === 'f') actions.fans(null!);
  else if (e.key === 'Escape' && fansOpen()) toggleFans(false);
});
document.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target as HTMLFormElement;
  const v = new FormData(f);
  if (f.dataset.form === 'code') enter(String(v.get('code')).toUpperCase());
  else {
    const name = String(v.get('name')).trim();
    store.set('name' + as, name);
    send({ t: 'sit', name });
  }
});
document.addEventListener('change', (e) => {
  const s = e.target as HTMLSelectElement;
  if (s.dataset.set) send({ t: 'settings', settings: { [s.dataset.set]: s.dataset.set === 'pace' ? s.value : JSON.parse(s.value) } });
});
addEventListener('popstate', () => location.reload());
// How long someone has been away is counted from now, so look again every so often.
setInterval(() => document.visibilityState === 'visible' && room && render(), 30_000);

if (code) connect();
render();
