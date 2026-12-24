import assert from 'node:assert/strict';
import { test } from 'node:test';
import { botAction } from '../src/bot.ts';
import { DEFAULT_SETTINGS, type Game, type GameView, type Move, act, missed, newGame, nextHand, plain, shuffled, viewFor, waitingOn } from '../src/game.ts';
import { kindOf } from '../src/tiles.ts';
import { seeded, tiles, wall } from './helpers.ts';

const S = { ...DEFAULT_SETTINGS, minFan: 0 };
const kind = (t: string) => tiles(t)[0] >> 2;
const drop = (g: Game, seat: number, t: string) => act(g, seat, { t: 'discard', tile: g.seats[seat].hand.find((x) => kindOf(x) === kind(t))! });
const JUNK = '147m 147p 147s ESWN';

test('peng beats chi, whoever answers first', () => {
  const g = newGame(S, wall(['5m 19p 19s 19m EESSWW', '46m 258p 258s 19m NNZ', '55m 369p 369s 28m FFB', '37m 47p 47s 1p 2p 1s 2s ZZB'], '9s'));
  assert.equal(drop(g, 0, '5m'), null);
  assert.deepEqual(waitingOn(g), [1, 2]);
  // A tampered page can't slip extra tiles into a chi, or claim something that isn't a claim.
  const [x, y] = g.options[1]!.chi[0];
  assert.ok(act(g, 1, { t: 'claim', claim: 'chi', with: [x, y, ...g.seats[1].hand] as never }));
  assert.ok(act(g, 1, { t: 'claim', claim: 'toString' as never }));
  assert.equal(act(g, 1, { t: 'claim', claim: 'chi', with: g.options[1]!.chi[0] }), null);
  assert.equal(g.phase, 'claim');
  assert.equal(act(g, 2, { t: 'claim', claim: 'peng' }), null);
  assert.equal(g.turn, 2);
  assert.equal(g.seats[2].melds[0].type, 'peng');
  assert.equal(g.seats[0].discards.length, 0);
  assert.equal(act(g, 2, { t: 'zimo' }), 'Not a winning hand');
  // Everyone can see what was claimed until its owner discards.
  const c = viewFor(g, 0).claimed!;
  assert.deepEqual([c.seat, c.what, kindOf(c.tile!)], [2, 'peng', kind('5m')]);
  assert.equal(drop(g, 2, 'B'), null);
  assert.equal(viewFor(g, 0).claimed, null);
});

test('only the next player may chi, and passing moves on', () => {
  const g = newGame(S, wall(['5m 19p 19s 19m EESSWW', '258p 258s 19m NNZ 1p 1s', '46m 369p 369s 28m FFB', '47m 47p 47s 2p 3p 2s 3s ZZB'], '9s 9m'));
  drop(g, 0, '5m');
  assert.equal(g.phase, 'turn');
  assert.equal(g.turn, 1);
});

test('two winners: the nearer one takes it; the discarder pays double', () => {
  const ready = '123m 456m 789m 11p 45s';
  const g = newGame(S, wall(['6s 19p EESSWWNN 19m', '147p 258p 147s ZFB 8m', '123m 456m 789m 22p 45s', ready], '9s'));
  drop(g, 0, '6s');
  assert.deepEqual(waitingOn(g), [2, 3]);
  act(g, 3, { t: 'claim', claim: 'hu' });
  assert.equal(g.phase, 'claim');
  act(g, 2, { t: 'claim', claim: 'hu' });
  assert.equal(g.result!.winner, 2);
  assert.equal(g.result!.from, 0);
  assert.equal(g.result!.delta.reduce((a, b) => a + b), 0);
  assert.equal(g.result!.delta[0], 2 * g.result!.delta[1]);
  assert.equal(viewFor(g, 1).seats[1].wind, 1);
  nextHand(g, shuffled(seeded(1)));
  assert.equal(g.dealer, 1);
});

test('a hand under the minimum cannot win', () => {
  // One quiet turn each first, so that winning on the dealer's first discard does not count as an earthly hand.
  const play = (hand: string) => {
    const g = newGame({ ...S, minFan: 3 }, wall(['7m 19p EESSWWNN 19m', hand, JUNK, '258m 258p 258s ZFB E'], 'Z F B 3m 6s'));
    for (let i = 0; i < 4; i++) act(g, i, { t: 'discard', tile: g.drawn! });
    drop(g, 0, '6s');
    return g;
  };
  // Concealed, all chi and no flowers makes exactly three.
  assert.ok(play('123m 456p 789s 11p 45s').options[1]?.hu);
  const g = play('123m 444p 789s 11p 45s');
  assert.ok(!g.options[1]?.hu);
});

test('robbing an added gang', () => {
  const g = newGame(S, wall(['6s 19p EESSWWNN 19m', '66s 147p 28p 147m ZFB', JUNK, '123m 456m 789m 99p 45s'], '9s 5p 5p 1p 6s'));
  drop(g, 0, '6s');
  act(g, 3, { t: 'claim', claim: 'pass' });
  act(g, 1, { t: 'claim', claim: 'peng' });
  drop(g, 1, 'Z');
  let guard = 0;
  while (g.turn !== 1 || g.phase !== 'turn' || !g.seats[1].hand.some((t) => kindOf(t) === kind('6s'))) {
    if (g.phase === 'claim') for (const s of waitingOn(g)) act(g, s, { t: 'claim', claim: 'pass' });
    else act(g, g.turn, { t: 'discard', tile: g.drawn! });
    assert.ok(guard++ < 20);
  }
  assert.equal(act(g, 1, { t: 'gang', kind: kind('6s') }), null);
  assert.deepEqual(waitingOn(g), [3]);
  act(g, 3, { t: 'claim', claim: 'hu' });
  assert.equal(g.result!.winner, 3);
  assert.equal(g.result!.from, 1);
  assert.ok(g.result!.lines.some((l) => l.name === 'Robbing a gang'));
  assert.equal(g.seats[1].melds[0].tiles.length, 3);
});

test('concealed gang draws a replacement and stays hidden from others', () => {
  const g = newGame(S, wall(['1111m 19p 19s ESWNZ', '447m 147p 147s ESWN', '258m 258p 258s ZFB E', '369m 369p 369s ZFB S'], '9s', '7m'));
  assert.equal(act(g, 0, { t: 'gang', kind: 0 }), null);
  assert.equal(kindOf(g.drawn!), kind('7m'));
  assert.deepEqual(viewFor(g, 1).seats[0].melds[0].tiles, [-1, -1, -1, -1]);
  assert.equal(viewFor(g, 0).seats[0].melds[0].tiles.length, 4);
  assert.deepEqual([viewFor(g, 1).claimed!.what, viewFor(g, 1).claimed!.tile], ['gang', null]);
});

test('illegal moves change nothing', () => {
  const g = newGame(S, shuffled(seeded(5)));
  const before = JSON.stringify(g);
  assert.ok(act(g, 1, { t: 'discard', tile: g.seats[1].hand[0] }));
  assert.ok(act(g, 0, { t: 'discard', tile: g.seats[1].hand[0] }));
  assert.ok(act(g, 0, { t: 'gang', kind: 99 }));
  assert.ok(act(g, 2, { t: 'claim', claim: 'hu' }));
  assert.ok(act(g, 0, {} as never));
  assert.equal(JSON.stringify(g), before);
});

test('someone who was away is shown each move since, as they would have seen it then', () => {
  const g = newGame(S, shuffled(seeded(9)));
  const start = structuredClone(g);
  const moves: Move[] = [];
  const quiet = (v: GameView) => JSON.stringify({ ...v, options: null, canZimo: false, gangs: [], short: null });
  const then = new Set([quiet(viewFor(g, 2))]); // everything seat 2 has been shown
  let left = 0;
  for (let n = 0; n < 30 && g.phase !== 'over'; n++) {
    const s = waitingOn(g)[0];
    const a = botAction(g, s);
    act(g, s, a);
    moves.push([s, plain({ ...a, extra: 'x'.repeat(1000) } as never)]);
    then.add(quiet(viewFor(g, 2)));
    if (n === 9) left = g.step;
  }
  assert.ok(!JSON.stringify(moves).includes('xxx'), 'only the parts of a move that count are kept');
  const frames = missed(start, moves, 2, left);
  assert.ok(frames.length > 3);
  assert.equal(frames[0].step, left);
  for (const f of frames) assert.ok(then.has(JSON.stringify(f)), 'nothing but what they would have seen');
  assert.ok(frames.every((f, i) => !i || f.step >= frames[i - 1].step));
  assert.notEqual(JSON.stringify(frames.at(-1)), quiet(viewFor(g, 2)), 'the present is left out');
  // Of a hand they never saw, everything from the deal; up to date, nothing.
  assert.equal(JSON.stringify(missed(start, moves, 2, 0, 999)[0]), quiet(viewFor(start, 2)));
  assert.deepEqual(missed(start, moves, 2, g.step + 1), []);
  assert.equal(missed(start, moves, 2, 0, 5).length, 5);
});

/** Everything a view gives away, apart from what that seat is allowed to see. */
function checkInvariants(g: Game) {
  const seen = [...g.wall, ...g.seats.flatMap((s) => [...s.hand, ...s.melds.flatMap((m) => m.tiles), ...s.flowers, ...s.discards])];
  if (g.phase !== 'over') assert.equal(new Set(seen).size, 144);
  assert.equal(new Set(seen).size, seen.length);
  assert.equal(g.seats.reduce((n, s) => n + s.score, 0), 0);
  g.seats.forEach((s, i) => {
    const active = g.phase === 'turn' && g.turn === i;
    if (g.phase !== 'over') assert.equal(s.hand.length + 3 * s.melds.length, active ? 14 : 13);
  });
  if (g.phase !== 'over')
    for (let you = 0; you < 4; you++) {
      const v = JSON.parse(JSON.stringify(viewFor(g, you)));
      assert.ok(!('hands' in v) && v.result === null);
      assert.deepEqual(v.hand, g.seats[you].hand);
      if (you !== g.turn) assert.equal(v.drawn, null);
    }
}

for (const minFan of [0, 3])
  test(`bots finish whole games at ${minFan} fan`, () => {
    let hands = 0;
    let wins = 0;
    let fan = 0;
    let slowest = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const r = seeded(seed * 77 + minFan);
      const g = newGame({ ...DEFAULT_SETTINGS, minFan }, shuffled(r));
      let steps = 0;
      while (!g.finished && hands < 400) {
        if (g.phase === 'over') {
          hands++;
          if (g.result!.winner !== null) wins++, (fan += g.result!.fan), assert.ok(g.result!.fan >= minFan);
          nextHand(g, shuffled(r));
          continue;
        }
        const s = waitingOn(g)[0];
        const t = performance.now();
        const a = botAction(g, s);
        slowest = Math.max(slowest, performance.now() - t);
        assert.equal(act(g, s, a), null);
        checkInvariants(g);
        assert.ok(steps++ < 20000);
      }
      hands++;
      if (g.result?.winner != null) wins++, (fan += g.result.fan);
    }
    console.log(`${minFan} fan: ${hands} hands, ${((100 * wins) / hands).toFixed(0)}% won, average ${(fan / wins).toFixed(1)} fan, slowest bot move ${slowest.toFixed(0)} ms`);
    assert.ok(wins / hands > 0.4);
  });
