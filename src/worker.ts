// Serves the page and hands each table to its own Durable Object, which runs the game.
import { DurableObject } from 'cloudflare:workers';
import { botAction } from './bot.ts';
import { DEFAULT_SETTINGS, type Action, type Game, type Move, type Settings, act, missed, newGame, nextHand, plain, shuffled, viewFor, waitingOn, winScore } from './game.ts';
import { CODE_LENGTH, type RoomView, type Seen, type ToClient, type ToServer } from './protocol.ts';

interface Env {
  ROOMS: DurableObjectNamespace<Room>;
  // How often one address may do each of these: see wrangler.jsonc.
  OPENS: RateLimit;
  JOINS: RateLimit;
}

const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ'; // no vowels, so no accidental words
const JOIN = new RegExp(`^/api/rooms/([${LETTERS}]{${CODE_LENGTH}})/ws$`);
const PID = /^[0-9a-f]{32}$/;
const DAY = 86_400_000;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    // A browser says which site is asking. Only this one may open or join tables.
    const origin = req.headers.get('Origin');
    if (origin && origin !== url.origin) return new Response('Forbidden', { status: 403 });
    const allowed = async (limit: RateLimit) => (await limit.limit({ key: req.headers.get('CF-Connecting-IP') ?? '' })).success;
    const busy = () => new Response('Too many requests', { status: 429 });

    if (url.pathname === '/api/rooms' && req.method === 'POST') {
      if (!(await allowed(env.OPENS))) return busy();
      // Codes are too many to guess, or to run into one already in use more than once in a blue moon.
      const code = Array.from(crypto.getRandomValues(new Uint32Array(CODE_LENGTH)), (n) => LETTERS[n % LETTERS.length]).join('');
      if (await env.ROOMS.getByName(code).open(code)) return Response.json({ code });
      return new Response('Could not open a table', { status: 503 });
    }
    const code = url.pathname.match(JOIN)?.[1];
    if (code && req.headers.get('Upgrade') === 'websocket') return (await allowed(env.JOINS)) ? env.ROOMS.getByName(code).fetch(req) : busy();
    return new Response('Not found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;

interface Seat {
  pid: string | null; // null: a bot
  name: string;
  ready: boolean;
}
interface Due {
  at: number; // a person's time runs out
  total: number;
  bot: number; // a bot would have made up its mind
  spared?: boolean; // has had the few extra seconds for coming back late to a game with a time limit
}
interface State {
  code: string;
  host: string | null;
  seats: (Seat | null)[];
  settings: Settings;
  game: Game | null;
  hand?: { start: Game; moves: Move[] }; // how this hand began and every move since, to show anyone who was away
  due: Due[] | null; // each seat's times for this step
  dueStep: number;
  gone?: (number | null)[]; // when each person was last here, if they aren't now
  expires?: number; // an empty table is thrown away after this
  paused?: { by: string; at: number } | null;
  ended?: string; // who gave up their seat and so ended the last game early
  purse?: Record<string, number>; // money each person, or each seat's bot, takes from one game to the next
}

const BOTS = ['Magpie', 'Crane', 'Swallow', 'Heron'];
const PACE = {
  none: { turn: Infinity, claim: Infinity },
  relaxed: { turn: 120_000, claim: 40_000 },
  normal: { turn: 60_000, claim: 20_000 },
  quick: { turn: 20_000, claim: 8_000 },
};
const STAKE = 1000; // what everyone starts with
const NEXT_HAND = 90_000;
const BACK = 10_000; // someone who comes back to a game with a time limit gets at least this long
const STALE = 90_000; // pages ping every 15 seconds, or once a minute in a hidden tab; one silent for longer has gone
const LOOK = 30_000; // how finely the alarm that checks for that is set: resetting it costs a write
const FLOOD = { messages: 50, within: 10_000 }; // far more than anyone playing sends
const DEAL = 3_200; // the page takes this long to deal the tiles out
const think = (turn: boolean) => (turn ? 1900 : 1000) + rand() * 1000;

const tidy = (name: unknown) => String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 14);
const same = (a: unknown, b: unknown) => tidy(a).toLowerCase() === tidy(b).toLowerCase();
const rand = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;

export class Room extends DurableObject<Env> {
  s: State | null = null;
  saved = ''; // what storage holds
  alarmAt = 0;
  told = new WeakMap<WebSocket, string>(); // what each page was last sent
  traffic = new WeakMap<WebSocket, { since: number; n: number }>(); // how much each page has said lately
  asked = new WeakMap<WebSocket, Seen>(); // pages that have just said how much of the game they have seen

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => {
      this.s = (await ctx.storage.get<State>('state')) ?? null;
    });
  }

  /** Claim this code for a new table. False if it is already in use. */
  async open(code: string): Promise<boolean> {
    if (this.s) return false;
    this.s = { code, host: null, seats: [null, null, null, null], settings: { ...DEFAULT_SETTINGS }, game: null, due: null, dueStep: -1, expires: Date.now() + DAY };
    await this.save();
    return true;
  }

  async fetch(): Promise<Response> {
    const { 0: client, 1: server } = new WebSocketPair();
    if (!this.s || this.ctx.getWebSockets().length >= 24) {
      server.accept();
      this.send(server, this.s ? { t: 'error', message: 'This table is too busy.' } : { t: 'gone' });
      server.close(1000);
    } else this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  send(ws: WebSocket, m: ToClient) {
    try {
      ws.send(JSON.stringify(m));
    } catch {
      // The socket is already closing; its close event does the clean-up.
    }
  }

  pidOf(ws: WebSocket): string | null {
    return (ws.deserializeAttachment() as { pid: string } | null)?.pid ?? null;
  }
  /** When this person's page last showed signs of life; 0 if it isn't connected. */
  heard(pid: string | null): number {
    if (pid === null) return 0;
    let last = 0;
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN || this.pidOf(ws) !== pid) continue;
      const { at } = ws.deserializeAttachment() as { at: number };
      last = Math.max(last, at, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0);
    }
    return last;
  }
  online(pid: string | null): boolean {
    return this.heard(pid) > Date.now() - STALE;
  }
  seatOf(pid: string | null): number {
    return pid === null ? -1 : this.s!.seats.findIndex((x) => x?.pid === pid);
  }
  anyoneHere() {
    return this.s!.seats.some((x) => x && this.online(x.pid));
  }

  /** Count a message from this page. True once it has sent too many. */
  flooding(ws: WebSocket): boolean {
    const now = Date.now();
    let t = this.traffic.get(ws);
    if (!t || now - t.since > FLOOD.within) this.traffic.set(ws, (t = { since: now, n: 0 }));
    return ++t.n > FLOOD.messages;
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (!this.s || ws.readyState !== WebSocket.OPEN) return;
    if (this.flooding(ws)) return ws.close(1008, 'Too many messages');
    if (typeof raw !== 'string' || raw.length > 2000) return;
    let m: ToServer;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (typeof m !== 'object' || m === null) return;
    const pid = m.t === 'hello' ? m.pid : this.pidOf(ws);
    if (typeof pid !== 'string' || !PID.test(pid)) return;
    ws.serializeAttachment({ pid, at: Date.now() });
    if (m.t === 'hello') {
      this.told.delete(ws);
      const { hand, step } = m.seen ?? {};
      if (Number.isSafeInteger(hand) && Number.isSafeInteger(step)) this.asked.set(ws, { hand: hand!, step: step! });
    } else if (m.t === 'resume') this.resume(ws, pid, m.name);
    else {
      const sat = this.seatOf(pid) >= 0;
      const error = this.handle(pid, m);
      if (error) this.send(ws, { t: 'error', message: error });
      // The last person to give up their seat takes the table with them.
      if (m.t === 'leave' && sat && !this.s.seats.some((x) => x?.pid)) return this.close();
    }
    await this.changed();
  }

  async webSocketClose(ws: WebSocket) {
    ws.close();
    if (this.s) await this.changed();
  }
  async webSocketError() {
    if (this.s) await this.changed();
  }

  /** Someone at the table opens it on another device. Knowing the table and their name is enough: the rest is on trust. */
  resume(ws: WebSocket, pid: string, name: unknown) {
    if (this.seatOf(pid) >= 0) return;
    const seat = this.s!.seats.find((x) => x?.pid && same(x.name, name));
    if (!seat) return this.send(ws, { t: 'error', message: 'Nobody of that name is at this table.' });
    for (const other of this.ctx.getWebSockets()) if (this.pidOf(other)) this.send(other, { t: 'note', message: `${seat.name} has opened the table on another device.` });
    ws.serializeAttachment({ pid: seat.pid, at: Date.now() });
    this.told.delete(ws);
    this.send(ws, { t: 'seat', pid: seat.pid! });
  }

  handle(pid: string, m: ToServer): string | null {
    const s = this.s!;
    const seat = this.seatOf(pid);
    const isHost = pid === s.host || !this.online(s.host);
    if (m.t === 'sit') {
      const name = tidy(m.name);
      if (!name) return 'Please enter a name.';
      // A name is how someone finds their seat again, so two people can't share one.
      if (s.seats.some((x, i) => i !== seat && x?.pid && same(x.name, name))) return `There is already a ${name} at this table.`;
      if (seat >= 0) {
        s.seats[seat]!.name = name;
        return null;
      }
      const free = s.game ? s.seats.findIndex((x) => x && !x.pid) : s.seats.indexOf(null);
      if (free < 0) return 'This table is full.';
      s.seats[free] = { pid, name, ready: false };
      if (s.due) s.due[free].at = this.clock() + s.due[free].total; // a person's time, from now
      if (this.seatOf(s.host) < 0) s.host = pid;
      return null;
    }
    if (seat < 0) return 'Take a seat first.';
    switch (m.t) {
      case 'settings': {
        if (!isHost || s.game) return null;
        const n = m.settings ?? {};
        if ([0, 1, 3].includes(n.minFan!)) s.settings.minFan = n.minFan!;
        if ([1, 2, 4].includes(n.rounds!)) s.settings.rounds = n.rounds!;
        if (typeof n.discarderPaysAll === 'boolean') s.settings.discarderPaysAll = n.discarderPaysAll;
        if (typeof n.pace === 'string' && Object.hasOwn(PACE, n.pace)) s.settings.pace = n.pace;
        return null;
      }
      case 'start':
        if (!isHost) return 'Only the host can start.';
        if (s.game && !s.game.finished) return null;
        s.seats = s.seats.map((x, i) => x ?? { pid: null, name: BOTS[i], ready: false });
        s.paused = null;
        delete s.ended;
        s.game = newGame({ ...s.settings }, shuffled(rand), 0, s.seats.map((x, i) => s.purse?.[x!.pid ?? i] ?? STAKE));
        this.dealt();
        return null;
      case 'pause':
        if (!s.game || s.game.finished || !!s.paused === !!m.on) return null;
        if (m.on) s.paused = { by: s.seats[seat]!.name, at: Date.now() };
        else {
          const lost = Date.now() - s.paused!.at;
          s.due?.forEach((d) => ((d.at += lost), (d.bot += lost)));
          s.paused = null;
        }
        return null;
      case 'act':
        if (s.paused) return 'The game is paused.';
        if (!s.game || m.step !== s.game.step || typeof m.a !== 'object' || !m.a) return null; // too late; the new state is on its way
        return this.move(seat, m.a);
      case 'ready':
        if (s.game?.phase === 'over' && !s.game.finished) s.seats[seat]!.ready = true;
        return null;
      case 'lobby':
        if (s.game?.finished) this.lobby();
        return null;
      case 'leave':
        // Giving up the seat for good. Nobody plays it for them, so a game under way ends here, the hand in play uncounted.
        if (s.game) {
          if (!s.game.finished) s.ended = s.seats[seat]!.name;
          this.lobby();
        }
        delete s.purse?.[pid];
        s.seats[seat] = null;
        if (s.host === pid) s.host = s.seats.find((x) => x?.pid)?.pid ?? null;
        return null;
    }
    return null;
  }

  /** Back to the waiting room: everyone keeps their money for the next game, and the bots get up. */
  lobby() {
    const s = this.s!;
    s.purse = { ...s.purse };
    s.game!.seats.forEach((x, i) => (s.purse![s.seats[i]!.pid ?? i] = x.score));
    s.game = null;
    s.paused = null;
    delete s.hand;
    s.seats = s.seats.map((x) => (x?.pid ? { ...x, ready: false } : null));
  }

  /** Throw the table away, and tell any page still looking at it. */
  async close() {
    for (const ws of this.ctx.getWebSockets()) {
      this.send(ws, { t: 'gone' });
      ws.close(1000);
    }
    this.s = null;
    this.saved = '';
    this.alarmAt = 0;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  /** Make a move, and keep it to show anyone who is away. */
  move(seat: number, a: Action): string | null {
    const error = act(this.s!.game!, seat, a);
    if (!error) this.s!.hand?.moves.push([seat, plain(a)]);
    return error;
  }

  /** After anything happens: move on if everyone is ready, set the timers, save, tell whoever sees a difference. */
  async changed() {
    const s = this.s!;
    const g = s.game;
    // The next hand waits for every person, here or not; the bots are always ready.
    if (g?.phase === 'over' && !g.finished && !s.paused && s.seats.every((x) => !x?.pid || x.ready)) this.deal();
    this.plan();
    await this.save();
    this.broadcast();
  }

  deal() {
    nextHand(this.s!.game!, shuffled(rand));
    for (const x of this.s!.seats) if (x) x.ready = false;
    this.dealt();
  }
  dealt() {
    this.s!.hand = { start: structuredClone(this.s!.game!), moves: [] };
  }

  /** The time by the game's timers, which stand still during a pause. */
  clock() {
    return this.s!.paused?.at ?? Date.now();
  }

  /** Note who is here, and set the times for a new step. Those then stay put, whoever comes and goes. */
  plan() {
    const s = this.s!;
    const g = s.game;
    const now = Date.now();
    const before = s.gone;
    s.gone = s.seats.map((x, i) => (!x?.pid || this.online(x.pid) ? null : (before?.[i] ?? now)));
    if (!g || g.finished) {
      s.due = null;
      return;
    }
    if (s.paused) return;
    if (s.dueStep !== g.step || !s.due?.[0].bot) {
      const pace = PACE[g.settings.pace];
      const turn = g.phase === 'turn';
      const total = g.phase === 'over' ? (g.settings.pace === 'none' ? Infinity : NEXT_HAND) : turn ? pace.turn : pace.claim;
      const start = now + (g.phase !== 'over' && g.seats.every((x) => !x.discards.length && !x.melds.length) ? DEAL : 0);
      s.due = [0, 1, 2, 3].map(() => ({ at: start + total, total, bot: start + think(turn) }));
      s.dueStep = g.step;
    }
    s.due.forEach((d, i) => {
      if (!before?.[i] || s.gone![i] || d.spared || d.at > now + BACK) return;
      d.at = now + BACK;
      d.spared = true;
    });
  }

  /** When the server should act for this seat: a bot's move, or a person's time running out, if there is a limit. */
  when(i: number): number {
    const s = this.s!;
    const d = s.due![i];
    return s.game!.phase !== 'over' && !s.seats[i]!.pid ? d.bot : d.at;
  }

  /** Store the table if it changed, and set the alarm for whatever comes next. */
  async save() {
    const s = this.s!;
    const now = Date.now();
    // With nobody at the table the game simply waits. A game under way is kept for two months after the last visit,
    // and any other table for a week.
    const left = (s.expires ?? 0) - now;
    if (s.seats.some((x) => x?.pid)) {
      const keep = (s.game && !s.game.finished ? 60 : 7) * DAY;
      if (left < keep - DAY) s.expires = now + keep;
    } else if (left < 60_000 && this.ctx.getWebSockets().length) s.expires = now + DAY / 24;
    const text = JSON.stringify(s);
    if (text !== this.saved) {
      await this.ctx.storage.put('state', s);
      this.saved = text;
    }
    let at = s.expires!;
    const g = s.game;
    if (g && s.due && !s.paused && this.anyoneHere()) {
      const over = g.phase === 'over';
      for (const i of over ? [0, 1, 2, 3] : waitingOn(g)) {
        at = Math.min(at, this.when(i));
        // A phone that loses its signal never says goodbye, so look again once it would have been silent too long.
        const heard = this.heard(s.seats[i]!.pid);
        if (!s.gone![i] && heard && !(over && s.seats[i]!.ready)) at = Math.min(at, Math.ceil((heard + STALE + 1) / LOOK) * LOOK);
      }
    }
    at = Math.max(at, now + 20);
    if (at !== this.alarmAt) {
      await this.ctx.storage.setAlarm(at);
      this.alarmAt = at;
    }
  }

  async alarm() {
    const s = this.s;
    this.alarmAt = 0;
    if (!s) return;
    if (Date.now() >= (s.expires ?? Infinity) && !this.ctx.getWebSockets().length) return this.close();
    const g = s.game;
    if (g && !s.paused && this.anyoneHere()) {
      this.plan();
      const now = Date.now() + 5;
      if (g.phase === 'over') {
        if (!g.finished && this.when(0) <= now) this.deal();
      } else {
        const step = g.step;
        for (const i of waitingOn(g)) {
          if (g.step !== step) break;
          if (this.when(i) <= now) this.move(i, this.autoAction(g, i));
        }
      }
    }
    await this.changed();
  }

  /** A bot plays its own game. A person who ran out of time gets the plainest move; nobody plays their hand for them. */
  autoAction(g: Game, seat: number): Action {
    if (!this.s!.seats[seat]!.pid) return botAction(g, seat);
    if (g.phase === 'claim') return { t: 'claim', claim: g.options[seat]!.hu ? 'hu' : 'pass' };
    const w = winScore(g, seat);
    if (w && w.fan >= g.settings.minFan) return { t: 'zimo' };
    return g.drawn !== null ? { t: 'discard', tile: g.drawn } : { t: 'discard', tile: g.seats[seat].hand.at(-1)! };
  }

  broadcast() {
    const s = this.s!;
    const g = s.game;
    const now = Date.now();
    const waiting = g ? (g.phase === 'over' ? [0, 1, 2, 3] : waitingOn(g)) : [];
    const canSit = s.game ? s.seats.some((x) => x && !x.pid) : s.seats.includes(null);
    const seats = s.seats.map((x, i) => x && { name: x.name, bot: !x.pid, away: s.gone?.[i] ?? null, ready: x.ready, host: !!x.pid && x.pid === s.host });
    for (const ws of this.ctx.getWebSockets()) {
      const pid = this.pidOf(ws);
      if (!pid) continue;
      const i = this.seatOf(pid);
      const room: RoomView = {
        code: s.code,
        seats,
        settings: s.settings,
        paused: s.paused?.by ?? null,
        ended: s.ended ?? null,
        you: i < 0 ? null : i,
        host: i >= 0 && (pid === s.host || !this.online(s.host)),
        canSit,
        game: g && i >= 0 ? viewFor(g, i) : null,
        timer: s.due && !s.paused && i >= 0 && waiting.includes(i) && Number.isFinite(s.due[i].at) ? { left: Math.max(0, s.due[i].at - now), total: s.due[i].total } : null,
      };
      const seen = this.asked.get(ws);
      this.asked.delete(ws);
      const text = JSON.stringify([room, room.timer && s.due![i].at], (k, v) => (k === 'left' ? 0 : v));
      if (text === this.told.get(ws)) continue;
      this.told.set(ws, text);
      // Someone coming back to a hand is also shown what they missed of it; of a hand they never saw, all of it.
      const frames = seen && g && i >= 0 && s.hand && !(seen.hand === g.handNo && seen.step === g.step) ? missed(s.hand.start, s.hand.moves, i, seen.hand === g.handNo ? seen.step : 0) : [];
      this.send(ws, frames.length ? { t: 'state', room, missed: frames } : { t: 'state', room });
    }
  }
}
