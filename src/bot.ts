// A modest bot. It uses only what a player in its seat could see, picks the cheapest route to a hand
// worth the minimum (one suit, all triplets, or a plain hand with enough fan), and plays towards it.
import { type Action, type Game, ownGangs, seatWind, winScore } from './game.ts';
import { type Meld, flowerFan } from './scoring.ts';
import { type Kind, countKinds, isDragon, isHonor, kindOf, suitOf } from './tiles.ts';

// For one suit: best number of partial sets for each (has pair, complete sets).
type Table = number[][];
const cache = new Map<string, Table>();

function suitTable(c: number[], from: number, honors: boolean): Table {
  const n = honors ? 7 : 9;
  const a = c.slice(from, from + n);
  const key = (honors ? 'h' : 's') + a.join('');
  const hit = cache.get(key);
  if (hit) return hit;
  const best: Table = [Array(5).fill(-1), Array(5).fill(-1)];
  const rec = (i: number, pair: number, sets: number, part: number) => {
    while (i < n && a[i] === 0) i++;
    if (i === n) {
      if (sets <= 4 && part > best[pair][sets]) best[pair][sets] = part;
      return;
    }
    const take = (idx: number[], p: number, s: number, q: number) => {
      idx.forEach((x) => a[x]--);
      rec(i, p, s, q);
      idx.forEach((x) => a[x]++);
    };
    if (a[i] >= 3) take([i, i, i], pair, sets + 1, part);
    if (a[i] >= 2) {
      if (!pair) take([i, i], 1, sets, part);
      take([i, i], pair, sets, part + 1);
    }
    if (!honors) {
      if (a[i + 1] && a[i + 2]) take([i, i + 1, i + 2], pair, sets + 1, part);
      if (a[i + 1]) take([i, i + 1], pair, sets, part + 1);
      if (a[i + 2]) take([i, i + 2], pair, sets, part + 1);
    }
    const left = a[i];
    a[i] = 0;
    rec(i + 1, pair, sets, part);
    a[i] = left;
  };
  rec(0, 0, 0, 0);
  if (cache.size > 20000) cache.clear();
  cache.set(key, best);
  return best;
}

/** Tiles away from ready (0 = ready, -1 = complete), using only the given suits. */
export function shanten(c: number[], melds: number, suits = [0, 1, 2, 3]): number {
  const need = 4 - melds;
  let acc: Table = [[0, -1, -1, -1, -1], [-1, -1, -1, -1, -1]];
  for (const s of suits) {
    const t = suitTable(c, s * 9, s === 3);
    const next: Table = [Array(5).fill(-1), Array(5).fill(-1)];
    for (let p = 0; p < 2; p++)
      for (let k = 0; k <= need; k++) {
        if (acc[p][k] < 0) continue;
        for (let q = 0; p + q < 2; q++)
          for (let m = 0; k + m <= need; m++)
            if (t[q][m] >= 0) next[p + q][k + m] = Math.max(next[p + q][k + m], acc[p][k] + t[q][m]);
      }
    acc = next;
  }
  let best = 2 * need;
  for (let p = 0; p < 2; p++)
    for (let k = 0; k <= need; k++)
      if (acc[p][k] >= 0) best = Math.min(best, 2 * need - 2 * k - Math.min(acc[p][k], need - k) - p);
  return best;
}

function shantenTriplets(c: number[], melds: number): number {
  const need = 4 - melds;
  const trip = Math.min(need, c.filter((n) => n >= 3).length);
  const pairs = c.filter((n) => n === 2).length;
  return 2 * need - 2 * trip - Math.min(pairs, need - trip) - (pairs > need - trip ? 1 : 0);
}

interface Ctx {
  minFan: number;
  flowerFan: number;
  valued: Kind[];
}

/** Roughly how many useful tiles are still needed to win with at least the minimum fan. */
function cost(c: number[], melds: Meld[], x: Ctx): number {
  const kinds = melds.map((m) => kindOf(m.tiles[0]));
  const open = melds.some((m) => !m.concealed);
  const chi = melds.some((m) => m.type === 'chi');
  let fan = x.flowerFan;
  for (const k of x.valued) {
    if (kinds.includes(k) || c[k] >= 3) fan += 1;
    else if (c[k] === 2) fan += 0.5;
  }
  let best = shanten(c, melds.length);
  const triplets = melds.some((m) => m.type !== 'chi') || c.some((n) => n >= 3);
  const plain = fan + (open ? 0.2 : 1.5) + (triplets ? 0 : 0.8);
  best += Math.max(0, x.minFan - plain) * 1.3;
  for (let s = 0; s < 3; s++)
    if (kinds.every((k) => isHonor(k) || suitOf(k) === s)) best = Math.min(best, shanten(c, melds.length, [s, 3]) + Math.max(0, x.minFan - 3 - fan) + 0.1);
  if (!chi) best = Math.min(best, shantenTriplets(c, melds.length) + 0.6);
  return best;
}

function context(g: Game, seat: number): Ctx {
  return {
    minFan: g.settings.minFan,
    flowerFan: flowerFan(g.seats[seat].flowers, seatWind(g, seat)).reduce((n, l) => n + l.fan, 0),
    valued: [31, 32, 33, 27 + g.roundWind, 27 + seatWind(g, seat)],
  };
}

function bestDiscard(c: number[], melds: Meld[], x: Ctx, unseen: number[] | null): { kind: Kind; cost: number } {
  let low = Infinity;
  let ties: Kind[] = [];
  for (let k = 0; k < 34; k++) {
    if (!c[k]) continue;
    c[k]--;
    const v = cost(c, melds, x);
    c[k]++;
    if (v < low - 1e-9) (low = v), (ties = [k]);
    else if (v < low + 1e-9) ties.push(k);
  }
  if (!unseen || ties.length === 1) return { kind: ties[0], cost: low };
  let pick = ties[0];
  let most = -1;
  for (const k of ties) {
    c[k]--;
    let live = 0;
    for (let d = 0; d < 34; d++) {
      if (!unseen[d]) continue;
      c[d]++;
      if (cost(c, melds, x) < low - 0.3) live += unseen[d];
      c[d]--;
    }
    c[k]++;
    // When it makes no difference, let go of plain winds first and hold dragons a little longer.
    live += isHonor(k) ? (x.valued.includes(k) ? (isDragon(k) ? 0.1 : 0.2) : 0.5) : Math.abs((k % 9) - 4) * 0.08;
    if (live > most) (most = live), (pick = k);
  }
  return { kind: pick, cost: low };
}

function unseenKinds(g: Game, seat: number): number[] {
  const u = Array<number>(34).fill(4);
  const see = (t: number) => t < 136 && u[kindOf(t)]--;
  g.seats[seat].hand.forEach(see);
  g.seats.forEach((s, i) => {
    s.discards.forEach(see);
    s.melds.forEach((m) => (!m.concealed || i === seat) && m.tiles.forEach(see));
  });
  return u.map((n) => Math.max(0, n));
}

export function botAction(g: Game, seat: number): Action {
  const s = g.seats[seat];
  const x = context(g, seat);
  const c = countKinds(s.hand);

  if (g.phase === 'turn') {
    const w = winScore(g, seat);
    if (w && w.fan >= g.settings.minFan) return { t: 'zimo' };
    const plan = bestDiscard(c, s.melds, x, unseenKinds(g, seat));
    for (const kind of ownGangs(g, seat)) {
      const rest = c.slice();
      const four = rest[kind] === 4;
      rest[kind] = 0;
      const melds: Meld[] = four ? [...s.melds, { type: 'gang', tiles: [kind * 4], concealed: true }] : s.melds;
      if (cost(rest, melds, x) <= plan.cost) return { t: 'gang', kind };
    }
    return { t: 'discard', tile: s.hand.find((t) => kindOf(t) === plan.kind)! };
  }

  const o = g.options[seat]!;
  if (o.hu) return { t: 'claim', claim: 'hu' };
  const k = kindOf(g.offered!.tile);
  let best: Action = { t: 'claim', claim: 'pass' };
  let low = cost(c, s.melds, x) - 0.5;
  const consider = (used: Kind[], type: Meld['type'], a: Action) => {
    const rest = c.slice();
    used.forEach((u) => rest[u]--);
    const melds: Meld[] = [...s.melds, { type, tiles: [Math.min(k, ...used) * 4] }];
    const v = type === 'gang' ? cost(rest, melds, x) - 0.3 : bestDiscard(rest, melds, x, null).cost;
    if (v <= low) (low = v), (best = a);
  };
  for (const [a, b] of o.chi) consider([kindOf(a), kindOf(b)], 'chi', { t: 'claim', claim: 'chi', with: [a, b] });
  if (o.peng) consider([k, k], 'peng', { t: 'claim', claim: 'peng' });
  if (o.gang) consider([k, k, k], 'gang', { t: 'claim', claim: 'gang' });
  return best;
}
