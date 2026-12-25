// Plays against a running server (npm run dev) as two people plus two bots:
//   node test/live.ts [http://localhost:8787] [hands]
import assert from 'node:assert/strict';
import type { Action, GameView } from '../src/game.ts';
import type { RoomView, Seen, ToClient, ToServer } from '../src/protocol.ts';
import { kindOf } from '../src/tiles.ts';

const base = process.argv[2] ?? 'http://localhost:8787';
const HANDS = Number(process.argv[3] ?? 2);
const { code } = (await (await fetch(`${base}/api/rooms`, { method: 'POST' })).json()) as { code: string };

class Person {
  room: RoomView | null = null;
  ws!: WebSocket;
  errors: string[] = [];
  messages = 0;
  pid: string;
  name: string;
  auto = false;
  acted = -1;
  seen?: Seen; // what a page would remember having shown
  missed: GameView[] | null = null;
  gone = false; // told that the table is no more
  notes: string[] = [];
  constructor(name: string) {
    this.name = name;
    this.pid = crypto.randomUUID().replaceAll('-', '');
    this.connect();
  }
  connect() {
    this.ws = new WebSocket(`${base.replace('http', 'ws')}/api/rooms/${code}/ws`);
    this.ws.onopen = () => this.send({ t: 'hello', pid: this.pid, seen: this.seen });
    this.ws.onmessage = (e) => {
      const m = JSON.parse(e.data as string) as ToClient;
      this.messages++;
      if (m.t === 'error') this.errors.push(m.message);
      if (m.t === 'gone') this.gone = true;
      if (m.t === 'note') this.notes.push(m.message);
      if (m.t === 'seat') this.pid = m.pid;
      if (m.t !== 'state') return;
      this.room = m.room;
      if (m.missed) this.missed = m.missed;
      if (m.room.game) this.check(m.room.game);
      if (this.auto && m.room.game) this.move(m.room.game);
    };
  }
  send(m: ToServer) {
    this.ws.send(JSON.stringify(m));
  }
  check(g: GameView) {
    if (g.phase === 'over') return;
    assert.equal(g.result, null);
    assert.ok(!JSON.stringify(this.room).includes(this.pid), 'private ids never leave the server');
    if (g.turn !== g.you) assert.equal(g.drawn, null);
    for (const [i, s] of g.seats.entries()) {
      assert.ok(!('hand' in s));
      if (i !== g.you) for (const m of s.melds) if (m.concealed) assert.ok(m.tiles.every((t) => t === -1));
    }
  }
  move(g: GameView) {
    if (this.acted === g.step) return;
    let a: Action | null = null;
    if (g.options) a = g.options.hu ? { t: 'claim', claim: 'hu' } : g.options.peng ? { t: 'claim', claim: 'peng' } : { t: 'claim', claim: 'pass' };
    else if (g.phase === 'turn' && g.turn === g.you) {
      const n = (t: number) => g.hand.filter((x) => Math.abs(kindOf(x) - kindOf(t)) < (kindOf(t) < 27 ? 3 : 1)).length;
      a = g.canZimo ? { t: 'zimo' } : { t: 'discard', tile: g.hand.slice().sort((x, y) => n(x) - n(y))[0] };
    }
    if (!a) return;
    this.acted = g.step;
    this.send({ t: 'act', step: g.step, a });
  }
}
const until = async (what: string, f: () => unknown, ms = 60_000) => {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
};

// Another site's page may not open a table, and an id that isn't one of ours is ignored.
assert.equal((await fetch(`${base}/api/rooms`, { method: 'POST', headers: { Origin: 'https://elsewhere.example' } })).status, 403);
const odd = new Person('Odd');
odd.pid = '__defineGetter__';

const a = new Person('Ann');
await until('first connection', () => a.room);
a.send({ t: 'sit', name: 'Ann' });
await until('Ann seated', () => a.room!.you === 0);
const b = new Person('Ben');
await until('second connection', () => b.room);
b.send({ t: 'start' });
await until('refusal to someone without a seat', () => b.errors.length === 1);
b.send({ t: 'sit', name: 'Ben' });
await until('Ben seated', () => b.room!.you === 1 && a.room!.seats[1]?.name === 'Ben');
b.send({ t: 'start' });
await until('only the host starts', () => b.errors.length === 2);
a.send({ t: 'settings', settings: { minFan: 0, pace: 'quick' } });
await until('settings', () => b.room!.settings.minFan === 0);
a.send({ t: 'start' });
await until('game on', () => a.room!.game && b.room!.game);
assert.equal(a.room!.game!.hand.length, 14);

// Nobody else can sit down under Ann's name, but she can carry on under it from another device.
const phone = new Person('Phone');
await until('phone connected', () => phone.room);
phone.send({ t: 'sit', name: 'ann' });
await until('a second Ann is refused', () => phone.errors.length === 1);
phone.send({ t: 'resume', name: 'Zed' });
await until('and nobody is Zed', () => phone.errors.length === 2);
assert.equal(phone.room!.you, null);
phone.send({ t: 'resume', name: ' ANN ' });
await until('the phone is in Ann’s seat', () => phone.room!.you === 0 && phone.pid === a.pid);
assert.equal(JSON.stringify(phone.room!.game!.hand), JSON.stringify(a.room!.game!.hand));
await until('the table is told', () => a.notes.length === 1 && b.notes.length === 1);
phone.ws.close();

// Ben drops off and comes back to the same seat, and is shown the table as he left it and what has happened since.
const hand = JSON.stringify(b.room!.game!.hand);
b.seen = { hand: 1, step: b.room!.game!.step };
b.ws.close();
await until('Ben shown as away', () => a.room!.seats[1]!.away !== null);
a.move(a.room!.game!);
await until('Ann has discarded', () => a.room!.game!.step > b.seen!.step);
b.connect();
await until('Ben back', () => a.room!.seats[1]!.away === null && b.missed);
assert.equal(b.missed![0].step, b.seen.step);
assert.equal(JSON.stringify(b.missed![0].hand), hand);
assert.ok(b.missed!.every((v) => !v.options && !v.canZimo && v.step <= b.room!.game!.step));
b.seen = undefined;

a.auto = b.auto = true;
a.move(a.room!.game!);
b.move(b.room!.game!);
for (let n = 1; n <= HANDS; n++) {
  await until(`hand ${n}`, () => a.room!.game!.phase === 'over', 170_000);
  const r = a.room!.game!.result!;
  assert.equal(r.delta.reduce((x, y) => x + y), 0);
  console.log(`hand ${n}:`, r.winner === null ? 'drawn' : `${a.room!.seats[r.winner]!.name} won, ${r.fan} fan`, r.delta.join(' '));
  if (n === HANDS || a.room!.game!.finished) break;
  a.send({ t: 'ready' });
  b.send({ t: 'ready' });
  await until('next deal', () => a.room!.game!.phase !== 'over');
}

// Nobody takes the seat of someone who closes the page. A newcomer may take a bot's.
b.ws.close();
await until('Ben away, his seat still his', () => a.room!.seats[1]!.away !== null && !a.room!.seats[1]!.bot);
const c = new Person('Cat');
await until('third connection', () => c.room);
c.send({ t: 'sit', name: 'Cat' });
await until('Cat plays on', () => c.room!.game && c.room!.you! > 1);
assert.equal(odd.room, null);

// A page that floods the table is cut off.
for (let i = 0; i < 100; i++) c.send({ t: 'ready' });
await until('flood cut off', () => c.ws.readyState === WebSocket.CLOSED);

// Withdrawing gives the seat up for good, which ends the game: back to the waiting room, without the bots.
const cat = c.room!.you!;
b.connect();
await until('Ben back to withdraw', () => a.room!.seats[1]!.away === null);
b.send({ t: 'leave' });
await until('game ended', () => !a.room!.game && a.room!.ended === 'Ben');
assert.deepEqual(a.room!.seats.map((s) => s?.name ?? null), [0, 1, 2, 3].map((i) => (i === 0 ? 'Ann' : i === cat ? 'Cat' : null)));
await until('Ben has no seat', () => b.room!.you === null);
// Someone looking on can't close the table; the last person to withdraw takes it with them.
b.send({ t: 'leave' });
c.connect();
await until('Cat back', () => c.ws.readyState === WebSocket.OPEN && a.room!.seats[cat]!.away === null);
c.send({ t: 'leave' });
await until('Cat withdrawn', () => a.room!.seats[cat] === null);
assert.ok(!a.gone);
a.send({ t: 'leave' });
await until('table closed for the pages still open', () => a.gone && b.gone);
const late = new Person('Dee');
await until('and for anyone who comes later', () => late.gone);
console.log(`ok: ${a.messages} messages, errors: ${a.errors.join() || 'none'}`);
process.exit(0);
