// The game as a plain state machine: no timers, no network, no randomness beyond the shuffle.
// The server owns one Game, calls act(), and sends each player viewFor(seat).
import { type FanLine, type Meld, type Score, type WinContext, payout, score } from './scoring.ts';
import { TILE_COUNT, type Kind, type Tile, byKind, countKinds, isFlower, kindOf } from './tiles.ts';

export interface Settings {
  minFan: number; // 0, 1 or 3
  rounds: number; // how many winds to play: 1, 2 or 4
  discarderPaysAll: boolean;
  pace: 'none' | 'relaxed' | 'normal' | 'quick'; // how long people get; bots are unaffected
}
export const DEFAULT_SETTINGS: Settings = { minFan: 3, rounds: 1, discarderPaysAll: false, pace: 'none' };

export interface SeatState {
  hand: Tile[];
  melds: Meld[];
  flowers: Tile[];
  discards: Tile[];
  score: number;
}

export interface ClaimOptions {
  hu: boolean;
  gang: boolean;
  peng: boolean;
  chi: [Tile, Tile][]; // the two tiles from hand
}

export type Action =
  | { t: 'discard'; tile: Tile }
  | { t: 'zimo' }
  | { t: 'gang'; kind: Kind } // concealed or added, on your own turn
  | { t: 'claim'; claim: 'hu' | 'gang' | 'peng' | 'pass' }
  | { t: 'claim'; claim: 'chi'; with: [Tile, Tile] };
type Claim = Extract<Action, { t: 'claim' }>;

export interface HandResult {
  winner: number | null; // null: the wall ran out
  from: number | null; // discarder, or null when self-drawn
  tile: Tile | null;
  fan: number;
  lines: FanLine[];
  delta: number[];
  hands: Tile[][];
}

export interface GameEvent {
  n: number;
  seat: number;
  what: 'chi' | 'peng' | 'gang' | 'hu' | 'zimo' | 'flower' | 'draw';
}

/** The set just made, kept until its owner discards, so that anyone who looked away can still see it. */
export interface Claimed {
  n: number; // the event it came from
  seat: number;
  what: 'chi' | 'peng' | 'gang';
  tile: Tile | null; // the tile that completed it; null for a concealed gang
}

export interface Game {
  settings: Settings;
  seats: SeatState[];
  wall: Tile[];
  dealer: number;
  roundWind: number;
  handNo: number; // counts every hand, including repeats
  turn: number;
  phase: 'turn' | 'claim' | 'over';
  step: number; // goes up at every decision point, so late clicks can be ignored
  drawn: Tile | null; // null right after chi/peng, when only a discard is allowed
  afterGang: boolean;
  offered: { tile: Tile; from: number; robbing: boolean } | null;
  options: (ClaimOptions | null)[];
  answers: (Claim | null)[];
  lastDiscard: { seat: number; tile: Tile } | null;
  event: GameEvent | null;
  claimed: Claimed | null;
  result: HandResult | null;
  finished: boolean;
}

export function shuffled(rand: () => number): Tile[] {
  const w = Array.from({ length: TILE_COUNT }, (_, i) => i);
  for (let i = w.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [w[i], w[j]] = [w[j], w[i]];
  }
  return w;
}

export const seatWind = (g: Game, seat: number) => (seat - g.dealer + 4) % 4;

export function newGame(settings: Settings, wall: Tile[], dealer = 0, money = [0, 0, 0, 0]): Game {
  const g: Game = {
    settings,
    seats: money.map((score) => ({ hand: [], melds: [], flowers: [], discards: [], score })),
    wall: [],
    dealer,
    roundWind: 0,
    handNo: 0,
    turn: 0,
    phase: 'over',
    step: 0,
    drawn: null,
    afterGang: false,
    offered: null,
    options: [null, null, null, null],
    answers: [null, null, null, null],
    lastDiscard: null,
    event: null,
    claimed: null,
    result: null,
    finished: false,
  };
  deal(g, wall);
  return g;
}

function emit(g: Game, seat: number, what: GameEvent['what']) {
  g.event = { n: (g.event?.n ?? 0) + 1, seat, what };
}

function deal(g: Game, wall: Tile[]) {
  g.wall = wall.slice();
  g.handNo++;
  g.result = null;
  g.offered = null;
  g.lastDiscard = null;
  g.claimed = null;
  g.afterGang = false;
  g.options = [null, null, null, null];
  g.answers = [null, null, null, null];
  for (const s of g.seats) {
    s.hand = g.wall.splice(0, 13);
    s.melds = [];
    s.flowers = [];
    s.discards = [];
  }
  g.turn = g.dealer;
  for (let i = 0; i < 4; i++) {
    const s = g.seats[(g.dealer + i) % 4];
    for (let f; (f = s.hand.findIndex((t) => isFlower(kindOf(t)))) >= 0; ) {
      s.flowers.push(...s.hand.splice(f, 1));
      s.hand.push(g.wall.pop()!);
    }
    s.hand.sort(byKind);
  }
  draw(g, g.dealer, false);
}

/** Start the next hand after a result. */
export function nextHand(g: Game, wall: Tile[]) {
  if (g.phase !== 'over' || g.finished) return;
  if (dealPasses(g)) {
    g.dealer = (g.dealer + 1) % 4;
    if (g.dealer === 0) g.roundWind++;
  }
  deal(g, wall);
}

function draw(g: Game, seat: number, replacement: boolean) {
  g.turn = seat;
  g.offered = null;
  g.options = [null, null, null, null];
  g.answers = [null, null, null, null];
  g.afterGang = replacement;
  let fromBack = replacement;
  for (;;) {
    if (!g.wall.length) return finishHand(g, null);
    const t = fromBack ? g.wall.pop()! : g.wall.shift()!;
    if (isFlower(kindOf(t))) {
      g.seats[seat].flowers.push(t);
      emit(g, seat, 'flower');
      fromBack = true;
      continue;
    }
    g.seats[seat].hand.push(t);
    g.drawn = t;
    g.phase = 'turn';
    g.step++;
    return;
  }
}

const untouched = (g: Game) => g.seats.every((s) => s.melds.length === 0);

function winContext(g: Game, seat: number, selfDraw: boolean): WinContext {
  const s = g.seats[seat];
  const discards = g.seats.reduce((n, x) => n + x.discards.length, 0);
  const first =
    untouched(g) && selfDraw && seat === g.dealer && discards === 0
      ? 'dealer'
      : untouched(g) && !selfDraw && g.offered?.from === g.dealer && discards === 1
        ? 'other'
        : undefined;
  return {
    selfDraw,
    seatWind: seatWind(g, seat),
    roundWind: g.roundWind,
    flowers: s.flowers,
    lastTile: g.wall.length === 0,
    afterGang: selfDraw && g.afterGang,
    robbingGang: !selfDraw && !!g.offered?.robbing,
    firstTurn: first,
  };
}

/** The winning score if this seat could win now, ignoring the minimum. */
export function winScore(g: Game, seat: number): Score | null {
  const s = g.seats[seat];
  if (g.phase === 'turn' && g.turn === seat && g.drawn !== null) return score(s.hand, s.melds, g.drawn, winContext(g, seat, true));
  if (g.phase === 'claim' && g.offered && g.offered.from !== seat)
    return score([...s.hand, g.offered.tile], s.melds, g.offered.tile, winContext(g, seat, false));
  return null;
}

const canWin = (g: Game, seat: number) => {
  const r = winScore(g, seat);
  return !!r && r.fan >= g.settings.minFan;
};

/** Kinds this seat may gang on its own turn. */
export function ownGangs(g: Game, seat: number): Kind[] {
  if (g.phase !== 'turn' || g.turn !== seat || g.drawn === null || !g.wall.length) return [];
  const s = g.seats[seat];
  const c = countKinds(s.hand);
  const out: Kind[] = [];
  c.forEach((n, k) => {
    if (n === 4 || (n > 0 && s.melds.some((m) => m.type === 'peng' && kindOf(m.tiles[0]) === k))) out.push(k);
  });
  return out;
}

function claimOptions(g: Game, seat: number): ClaimOptions | null {
  const { tile, from, robbing } = g.offered!;
  if (seat === from) return null;
  const k = kindOf(tile);
  const hand = g.seats[seat].hand;
  const n = hand.filter((t) => kindOf(t) === k).length;
  const o: ClaimOptions = { hu: canWin(g, seat), gang: false, peng: false, chi: [] };
  if (!robbing && g.wall.length) {
    o.peng = n >= 2;
    o.gang = n === 3;
    if (seat === (from + 1) % 4 && k < 27) {
      const find = (x: number) => hand.find((t) => kindOf(t) === x);
      for (const [a, b] of [[-2, -1], [-1, 1], [1, 2]]) {
        const r = k % 9;
        if (r + a < 0 || r + b > 8) continue;
        const x = find(k + a);
        const y = find(k + b);
        if (x !== undefined && y !== undefined) o.chi.push([x, y]);
      }
    }
  }
  return o.hu || o.gang || o.peng || o.chi.length ? o : null;
}

/** Offer a tile to the other three. Returns false if nobody can use it. */
function offer(g: Game, tile: Tile, from: number, robbing: boolean): boolean {
  g.offered = { tile, from, robbing };
  g.phase = 'claim';
  g.answers = [null, null, null, null];
  g.options = [0, 1, 2, 3].map((s) => claimOptions(g, s));
  if (g.options.every((o) => !o)) {
    g.offered = null;
    return false;
  }
  g.step++;
  return true;
}

/** Who still has to do something. */
export function waitingOn(g: Game): number[] {
  if (g.phase === 'turn') return [g.turn];
  if (g.phase === 'claim') return [0, 1, 2, 3].filter((s) => g.options[s] && !g.answers[s]);
  return [];
}

const RANK = { hu: 3, gang: 2, peng: 2, chi: 1, pass: 0 };

/** Settle the claim as soon as no unanswered seat could outrank the best answer. */
function settle(g: Game) {
  const { tile, from, robbing } = g.offered!;
  const order = [1, 2, 3].map((i) => (from + i) % 4);
  let best: { seat: number; claim: Claim } | null = null;
  for (const s of order) {
    const a = g.answers[s];
    if (a && a.claim !== 'pass' && (!best || RANK[a.claim] > RANK[best.claim.claim])) best = { seat: s, claim: a };
  }
  for (const s of waitingOn(g)) {
    const o = g.options[s]!;
    const could = o.hu ? 3 : o.peng || o.gang ? 2 : 1;
    if (!best) return;
    const mine = RANK[best.claim.claim];
    if (could > mine || (could === mine && order.indexOf(s) < order.indexOf(best.seat))) return;
  }
  if (!best) {
    if (robbing) return draw(g, from, true);
    return draw(g, (from + 1) % 4, false);
  }

  const { seat, claim } = best;
  const s = g.seats[seat];
  if (claim.claim === 'hu') {
    emit(g, seat, 'hu');
    return finishHand(g, { seat, from, tile });
  }
  g.seats[from].discards.pop();
  const k = kindOf(tile);
  let used: Tile[];
  if (claim.claim === 'chi') used = claim.with;
  else used = s.hand.filter((t) => kindOf(t) === k).slice(0, claim.claim === 'gang' ? 3 : 2);
  s.hand = s.hand.filter((t) => !used.includes(t));
  s.melds.push({ type: claim.claim as Meld['type'], tiles: [...used, tile].sort(byKind), from });
  g.lastDiscard = null;
  emit(g, seat, claim.claim as Claimed['what']);
  g.claimed = { n: g.event!.n, seat, what: claim.claim as Claimed['what'], tile };
  if (claim.claim === 'gang') return draw(g, seat, true);
  g.turn = seat;
  g.phase = 'turn';
  g.drawn = null;
  g.afterGang = false;
  g.offered = null;
  g.options = [null, null, null, null];
  g.step++;
}

function finishHand(g: Game, win: { seat: number; from: number | null; tile: Tile } | null) {
  const hands = g.seats.map((s) => s.hand.slice().sort(byKind));
  let delta = [0, 0, 0, 0];
  let r: Score | null = null;
  if (win) {
    r = winScore(g, win.seat)!;
    delta = payout(r.fan, win.seat, win.from, g.settings.discarderPaysAll);
    if (win.from !== null) {
      // Take the winning tile off the table so it is only shown once, in the winner's hand.
      if (g.offered!.robbing) {
        const m = g.seats[win.from].melds.find((x) => x.tiles.includes(win.tile))!;
        m.tiles = m.tiles.filter((t) => t !== win.tile);
        m.type = 'peng';
      } else g.seats[win.from].discards.pop();
    }
    hands[win.seat] = hands[win.seat].filter((t) => t !== win.tile);
  } else emit(g, g.turn, 'draw');
  g.seats.forEach((s, i) => (s.score += delta[i]));
  g.result = { winner: win?.seat ?? null, from: win?.from ?? null, tile: win?.tile ?? null, fan: r?.fan ?? 0, lines: r?.lines ?? [], delta, hands };
  g.phase = 'over';
  g.claimed = null;
  g.offered = null;
  g.options = [null, null, null, null];
  g.drawn = null;
  g.step++;
  // Seat 0 dealt first, so the last hand is the one after which the deal would return there.
  g.finished = dealPasses(g) && g.dealer === 3 && g.roundWind + 1 >= g.settings.rounds;
}

/** The dealer stays on after winning or after a drawn hand; otherwise the deal moves on. */
const dealPasses = (g: Game) => g.result !== null && g.result.winner !== null && g.result.winner !== g.dealer;

/** Apply a player's action. Returns an error string if it is not allowed; the game is then unchanged. */
export function act(g: Game, seat: number, a: Action): string | null {
  const s = g.seats[seat];
  if (a.t === 'claim') {
    const o = g.options[seat];
    if (g.phase !== 'claim' || !o || g.answers[seat]) return 'Nothing to claim';
    if (a.claim === 'chi') {
      const pair = Array.isArray(a.with) && a.with.length === 2 && o.chi.find(([x, y]) => x === a.with[0] && y === a.with[1]);
      if (!pair) return 'Not a valid chi';
      g.answers[seat] = { t: 'claim', claim: 'chi', with: pair };
    } else {
      if (a.claim !== 'pass' && !((a.claim === 'hu' || a.claim === 'gang' || a.claim === 'peng') && o[a.claim])) return 'Not allowed';
      g.answers[seat] = { t: 'claim', claim: a.claim };
    }
    settle(g);
    return null;
  }

  if (g.phase !== 'turn' || g.turn !== seat) return 'Not your turn';
  if (a.t === 'zimo') {
    if (g.drawn === null || !canWin(g, seat)) return 'Not a winning hand';
    emit(g, seat, 'zimo');
    finishHand(g, { seat, from: null, tile: g.drawn });
    return null;
  }
  if (a.t === 'gang') {
    if (!ownGangs(g, seat).includes(a.kind)) return 'Not a valid gang';
    const mine = s.hand.filter((t) => kindOf(t) === a.kind);
    s.hand = s.hand.filter((t) => kindOf(t) !== a.kind).sort(byKind);
    emit(g, seat, 'gang');
    g.claimed = { n: g.event!.n, seat, what: 'gang', tile: mine.length === 4 ? null : mine[0] };
    if (mine.length === 4) {
      s.melds.push({ type: 'gang', tiles: mine, concealed: true });
      draw(g, seat, true);
      return null;
    }
    const m = s.melds.find((x) => x.type === 'peng' && kindOf(x.tiles[0]) === a.kind)!;
    m.type = 'gang';
    m.tiles.push(mine[0]);
    if (!offer(g, mine[0], seat, true)) draw(g, seat, true);
    return null;
  }
  if (a.t === 'discard') {
    const i = s.hand.indexOf(a.tile);
    if (i < 0) return 'You do not have that tile';
    s.hand.splice(i, 1);
    s.hand.sort(byKind);
    s.discards.push(a.tile);
    g.lastDiscard = { seat, tile: a.tile };
    g.claimed = null;
    g.drawn = null;
    g.afterGang = false;
    if (!offer(g, a.tile, seat, false)) draw(g, (seat + 1) % 4, false);
    return null;
  }
  return 'Unknown action';
}

export interface SeatView {
  melds: Meld[];
  flowers: Tile[];
  discards: Tile[];
  score: number;
  count: number;
  wind: number;
}
export interface GameView {
  you: number;
  seats: SeatView[];
  hand: Tile[];
  drawn: Tile | null;
  wall: number;
  dealer: number;
  roundWind: number;
  handNo: number;
  turn: number;
  phase: Game['phase'];
  step: number;
  offered: Game['offered'];
  options: ClaimOptions | null;
  canZimo: boolean;
  gangs: Kind[];
  short: Score | null; // complete, but under the minimum
  lastDiscard: Game['lastDiscard'];
  event: GameEvent | null;
  claimed: Claimed | null;
  result: HandResult | null;
  finished: boolean;
}

/** Everything one player may know. Other hands appear only as counts, concealed gangs as backs. */
export function viewFor(g: Game, you: number): GameView {
  const over = g.phase === 'over';
  const w = winScore(g, you);
  const pending = !!g.options[you] && !g.answers[you];
  return {
    you,
    seats: g.seats.map((s, i) => ({
      melds: s.melds.map((m) => (m.concealed && i !== you && !over ? { ...m, tiles: [-1, -1, -1, -1] } : m)),
      flowers: s.flowers,
      discards: s.discards,
      score: s.score,
      count: s.hand.length,
      wind: seatWind(g, i),
    })),
    hand: g.seats[you].hand,
    drawn: g.turn === you && g.phase === 'turn' ? g.drawn : null,
    wall: g.wall.length,
    dealer: g.dealer,
    roundWind: g.roundWind,
    handNo: g.handNo,
    turn: g.turn,
    phase: g.phase,
    step: g.step,
    offered: g.offered,
    options: pending ? g.options[you] : null,
    canZimo: g.phase === 'turn' && g.turn === you && canWin(g, you),
    gangs: ownGangs(g, you),
    short: w && w.fan < g.settings.minFan ? w : null,
    lastDiscard: g.lastDiscard,
    event: g.event,
    claimed: g.claimed ?? null,
    result: g.result,
    finished: g.finished,
  };
}

/** A move as the server keeps it: only the parts that count. */
export type Move = [seat: number, action: Action];
export function plain(a: Action): Action {
  if (a.t === 'discard') return { t: a.t, tile: a.tile };
  if (a.t === 'gang') return { t: a.t, kind: a.kind };
  if (a.t === 'zimo') return { t: a.t };
  return a.claim === 'chi' ? { t: a.t, claim: a.claim, with: [a.with[0], a.with[1]] } : { t: a.t, claim: a.claim };
}

/**
 * What one seat has missed since `step`: the table as they last saw it, then as it stood after each move since,
 * stopping short of the present. Found by playing the hand again from its start, so nobody is shown more than
 * they would have seen at the time.
 */
export function missed(start: Game, moves: Move[], seat: number, step: number, most = 30): GameView[] {
  const g = structuredClone(start);
  const frames: GameView[] = [];
  let last = '';
  const look = () => {
    if (g.step < step) return;
    // Whatever they might have done then has been decided since.
    const text = JSON.stringify({ ...viewFor(g, seat), options: null, canZimo: false, gangs: [], short: null } satisfies GameView);
    if (text !== last) frames.push(JSON.parse(text)); // a copy: the view itself changes as the hand is played on
    last = text;
  };
  look();
  for (const [s, a] of moves) {
    act(g, s, a);
    look();
  }
  frames.pop(); // the present, which they are sent anyway
  return frames.slice(-most);
}
