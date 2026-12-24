// Hong Kong old-style hand recognition and fan counting.
import { type Kind, type Tile, countKinds, isDragon, isFlower, isHonor, isTerminal, kindOf, suitOf } from './tiles.ts';

export type MeldType = 'chi' | 'peng' | 'gang';
export interface Meld {
  type: MeldType;
  tiles: Tile[];
  concealed?: boolean; // concealed gang
  from?: number; // seat the claimed tile came from
}

export interface WinContext {
  selfDraw: boolean;
  seatWind: number; // 0..3
  roundWind: number; // 0..3
  flowers: Tile[];
  lastTile?: boolean; // won on the last tile of the wall, or the discard after it
  afterGang?: boolean; // won on a replacement tile
  robbingGang?: boolean;
  firstTurn?: 'dealer' | 'other'; // heavenly / earthly hand
}

export interface FanLine {
  name: string;
  hanzi: string;
  fan: number;
}
export interface Score {
  fan: number;
  lines: FanLine[];
}

interface SetK {
  kind: Kind; // lowest tile for a run
  run: boolean;
  concealed: boolean;
  gang: boolean;
}

export const LIMIT = 13;

const ORPHANS = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];

function isThirteenOrphans(c: number[]): boolean {
  return ORPHANS.every((k) => c[k] >= 1) && ORPHANS.reduce((n, k) => n + c[k], 0) === 14;
}

/** Every way to split concealed counts into runs/triplets plus one pair. */
function decompose(c: number[]): { sets: { kind: Kind; run: boolean }[]; pair: Kind }[] {
  const out: { sets: { kind: Kind; run: boolean }[]; pair: Kind }[] = [];
  const sets: { kind: Kind; run: boolean }[] = [];
  const rec = (from: number, pair: number) => {
    let k = from;
    while (k < 34 && c[k] === 0) k++;
    if (k === 34) {
      if (pair >= 0) out.push({ sets: sets.slice(), pair });
      return;
    }
    if (c[k] >= 3) {
      c[k] -= 3;
      sets.push({ kind: k, run: false });
      rec(k, pair);
      sets.pop();
      c[k] += 3;
    }
    if (pair < 0 && c[k] >= 2) {
      c[k] -= 2;
      rec(k, k);
      c[k] += 2;
    }
    if (k < 27 && k % 9 < 7 && c[k + 1] && c[k + 2]) {
      c[k]--, c[k + 1]--, c[k + 2]--;
      sets.push({ kind: k, run: true });
      rec(k, pair);
      sets.pop();
      c[k]++, c[k + 1]++, c[k + 2]++;
    }
  };
  rec(0, -1);
  return out;
}

/** Is this a complete hand, whatever it is worth? `hand` includes the winning tile. */
export function isComplete(hand: Tile[]): boolean {
  if (hand.length % 3 !== 2) return false;
  const c = countKinds(hand);
  return (hand.length === 14 && isThirteenOrphans(c)) || decompose(c).length > 0;
}

export function flowerFan(flowers: Tile[], seatWind: number): FanLine[] {
  const kinds = flowers.map(kindOf).filter(isFlower);
  if (!kinds.length) return [{ name: 'No flowers', hanzi: '無花', fan: 1 }];
  const lines: FanLine[] = [];
  for (const [base, setName, setHanzi, ownName] of [
    [34, 'All four flowers', '一台花', 'Own flower'],
    [38, 'All four seasons', '一台花', 'Own season'],
  ] as const) {
    if ([0, 1, 2, 3].every((i) => kinds.includes(base + i))) lines.push({ name: setName, hanzi: setHanzi, fan: 2 });
    else if (kinds.includes(base + seatWind)) lines.push({ name: ownName, hanzi: '正花', fan: 1 });
  }
  return lines;
}

function situationFan(ctx: WinContext, concealed: boolean): FanLine[] {
  const l: FanLine[] = [];
  if (ctx.selfDraw) l.push({ name: 'Self-drawn', hanzi: '自摸', fan: 1 });
  if (concealed) l.push({ name: 'Fully concealed', hanzi: '門前清', fan: 1 });
  if (ctx.afterGang) l.push({ name: 'Win after a gang', hanzi: '槓上開花', fan: 1 });
  if (ctx.robbingGang) l.push({ name: 'Robbing a gang', hanzi: '搶槓', fan: 1 });
  if (ctx.lastTile) l.push({ name: 'Last tile', hanzi: '海底撈月', fan: 1 });
  return l;
}

const total = (lines: FanLine[]): Score => ({ fan: Math.min(LIMIT, lines.reduce((n, l) => n + l.fan, 0)), lines });
const limit = (name: string, hanzi: string): Score => ({ fan: LIMIT, lines: [{ name, hanzi, fan: LIMIT }] });

function scoreSets(sets: SetK[], pair: Kind, ctx: WinContext): FanLine[] {
  const l: FanLine[] = [];
  const pungs = sets.filter((s) => !s.run);
  const dragons = pungs.filter((s) => isDragon(s.kind)).length;
  const winds = pungs.filter((s) => s.kind >= 27 && s.kind < 31).length;
  const kinds = [...sets.map((s) => s.kind), pair];
  const suits = new Set(kinds.filter((k) => !isHonor(k)).map(suitOf));
  const honors = kinds.some(isHonor);

  if (pungs.length === 0) l.push({ name: 'All chi', hanzi: '平糊', fan: 1 });
  if (pungs.length === 4) {
    if (pungs.every((s) => s.concealed)) l.push({ name: 'Four concealed triplets', hanzi: '坎坎胡', fan: 8 });
    else l.push({ name: 'All triplets', hanzi: '對對糊', fan: 3 });
  }
  if (suits.size === 1) {
    if (honors) l.push({ name: 'Half flush', hanzi: '混一色', fan: 3 });
    else l.push({ name: 'Full flush', hanzi: '清一色', fan: 7 });
  }
  if (suits.size === 0) l.push({ name: 'All honours', hanzi: '字一色', fan: 10 });
  if (pungs.length === 4 && suits.size > 0 && kinds.every((k) => isHonor(k) || isTerminal(k))) {
    if (honors) l.push({ name: 'Ones, nines and honours', hanzi: '花么九', fan: 1 });
    else l.push({ name: 'All ones and nines', hanzi: '清么九', fan: 10 });
  }

  if (dragons === 3) l.push({ name: 'Big three dragons', hanzi: '大三元', fan: 8 });
  else if (dragons === 2 && isDragon(pair)) l.push({ name: 'Small three dragons', hanzi: '小三元', fan: 5 });
  else
    for (const s of pungs)
      if (isDragon(s.kind)) {
        const i = s.kind - 31;
        l.push({ name: ['Red', 'Green', 'White'][i] + ' dragon', hanzi: ['紅中', '發財', '白板'][i], fan: 1 });
      }

  if (winds === 3 && pair >= 27 && pair < 31) l.push({ name: 'Small four winds', hanzi: '小四喜', fan: 6 });
  else {
    if (pungs.some((s) => s.kind === 27 + ctx.roundWind)) l.push({ name: 'Round wind', hanzi: '圈風', fan: 1 });
    if (pungs.some((s) => s.kind === 27 + ctx.seatWind)) l.push({ name: 'Seat wind', hanzi: '門風', fan: 1 });
  }
  return l;
}

/** Best score for a complete hand, or null if the hand is not complete. `hand` includes `winTile`. */
export function score(hand: Tile[], melds: Meld[], winTile: Tile, ctx: WinContext): Score | null {
  if (hand.length % 3 !== 2) return null;
  const c = countKinds(hand);
  const orphans = hand.length === 14 && isThirteenOrphans(c);
  const splits = decompose(c);
  if (!orphans && !splits.length) return null;

  if (ctx.firstTurn === 'dealer') return limit('Heavenly hand', '天糊');
  if (ctx.firstTurn === 'other') return limit('Earthly hand', '地糊');
  if (orphans) return limit('Thirteen orphans', '十三么');

  const concealed = melds.every((m) => m.concealed);
  if (melds.length === 0) {
    const s = suitOf(kindOf(winTile));
    if (s < 3) {
      const rest = c.slice();
      rest[kindOf(winTile)]--;
      if ([3, 1, 1, 1, 1, 1, 1, 1, 3].every((n, i) => rest[s * 9 + i] === n)) return limit('Nine gates', '九蓮寶燈');
    }
  }

  const open: SetK[] = melds.map((m) => ({
    kind: Math.min(...m.tiles.map(kindOf)),
    run: m.type === 'chi',
    concealed: !!m.concealed,
    gang: m.type === 'gang',
  }));
  const extra = [...situationFan(ctx, concealed), ...flowerFan(ctx.flowers, ctx.seatWind)];
  const w = kindOf(winTile);
  let best: Score | null = null;
  for (const d of splits) {
    const winInRunOrPair = d.pair === w || d.sets.some((s) => s.run && w >= s.kind && w <= s.kind + 2);
    const sets: SetK[] = [
      ...open,
      ...d.sets.map((s) => ({ ...s, gang: false, concealed: ctx.selfDraw || s.run || s.kind !== w || winInRunOrPair })),
    ];
    if (sets.every((s) => s.gang)) return limit('Four gangs', '十八羅漢');
    if ([27, 28, 29, 30].every((k) => sets.some((s) => !s.run && s.kind === k))) return limit('Big four winds', '大四喜');
    const r = total([...scoreSets(sets, d.pair, ctx), ...extra]);
    if (!best || r.fan > best.fan) best = r;
  }
  return best;
}

/** Fan this seat is sure of already, whatever else it wins with: flowers and valued triplets. Having no flowers isn't certain: one may still turn up. */
export function certainFan(hand: Tile[], melds: Meld[], flowers: Tile[], seatWind: number, roundWind: number): FanLine[] {
  const c = countKinds(hand);
  for (const m of melds) if (m.type !== 'chi') c[kindOf(m.tiles.find((t) => t >= 0)!)] += 3;
  const l = flowers.length ? flowerFan(flowers, seatWind) : [];
  ['Red dragon', 'Green dragon', 'White dragon'].forEach((name, i) => c[31 + i] >= 3 && l.push({ name, hanzi: ['紅中', '發財', '白板'][i], fan: 1 }));
  if (c[27 + roundWind] >= 3) l.push({ name: 'Round wind', hanzi: '圈風', fan: 1 });
  if (c[27 + seatWind] >= 3) l.push({ name: 'Seat wind', hanzi: '門風', fan: 1 });
  return l;
}

const BASE = [1, 2, 4, 8, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384];

/**
 * Points each seat gains or loses. Self-drawn: everyone pays double the base. On a discard the
 * discarder pays double and the others pay single, or the discarder pays for the whole table.
 */
export function payout(fan: number, winner: number, from: number | null, discarderPaysAll: boolean): number[] {
  const b = BASE[Math.min(fan, LIMIT)];
  const d = [0, 0, 0, 0];
  for (let s = 0; s < 4; s++) {
    if (s === winner) continue;
    if (from === null) d[s] = -2 * b;
    else if (discarderPaysAll) d[s] = s === from ? -4 * b : 0;
    else d[s] = s === from ? -2 * b : -b;
  }
  d[winner] = -d.reduce((a, x) => a + x, 0);
  return d;
}
