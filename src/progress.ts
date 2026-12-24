// How a hand in progress stands against each scoring pattern: for the fan guide.
import { type Meld } from './scoring.ts';
import { type Kind, type Tile, countKinds, isDragon, isFlower, isHonor, isTerminal, kindOf, suitOf } from './tiles.ts';

export interface Progress {
  met: number; // how many times the hand has it already
  possible: boolean;
  tiles: Tile[] | null; // which of my tiles could count towards it; null where no particular tile matters
}
export type PatternId =
  | 'chi' | 'dragon' | 'seat' | 'round' | 'self' | 'concealed' | 'noflowers' | 'ownflower' | 'allflowers' | 'lucky'
  | 'triplets' | 'half' | 'small3' | 'small4' | 'full' | 'big3' | 'concealed4' | 'honours' | 'terminals'
  | 'big4' | 'orphans' | 'gates' | 'gangs' | 'mixed' | 'first';

/** The most runs that can be taken out of these counts at once. */
function mostRuns(c: number[]): number {
  let n = 0;
  for (let s = 0; s < 3; s++) {
    // Taking runs from the lowest tile up is always at least as good as skipping one.
    const d = c.slice(s * 9, s * 9 + 9);
    for (let i = 0; i < 7; i++) {
      const k = Math.min(d[i], d[i + 1], d[i + 2]);
      n += k;
      d[i] -= k, (d[i + 1] -= k), (d[i + 2] -= k);
    }
  }
  return n;
}

export function progress(hand: Tile[], melds: Meld[], flowers: Tile[], seatWind: number, roundWind: number): Record<PatternId, Progress> {
  const inHand = countKinds(hand);
  const c = countKinds([...hand, ...melds.flatMap((m) => m.tiles)]);
  const melded = melds.flatMap((m) => m.tiles);
  const all = [...hand, ...melded];
  const pick = (f: (k: Kind) => boolean) => all.filter((t) => f(kindOf(t)));
  const only = (f: (k: Kind) => boolean) => melded.every((t) => f(kindOf(t))); // nothing already on the table rules it out
  const every = (f: (k: Kind) => boolean) => all.every((t) => f(kindOf(t)));
  const made = (ks: Kind[]) => ks.filter((k) => c[k] >= 3).length;
  const chis = melds.filter((m) => m.type === 'chi').length;
  const open = melds.some((m) => !m.concealed);
  const p = (met: boolean | number, possible: boolean, tiles: Tile[] | null): Progress => ({ met: Number(met), possible: possible || !!met, tiles });

  const triplets = c.filter((n) => n >= 3).length;
  const near = (k: Kind) => k < 27 && [-2, -1, 1, 2].some((d) => k + d >= 0 && k + d < 27 && suitOf(k + d) === suitOf(k) && inHand[k + d] > 0);
  const suits = [0, 1, 2].map((s) => all.filter((t) => suitOf(kindOf(t)) === s).length);
  const meldSuits = [...new Set(melded.map((t) => suitOf(kindOf(t))).filter((s) => s < 3))];
  const suit = meldSuits[0] ?? suits.indexOf(Math.max(...suits));
  const inSuit = (k: Kind) => suitOf(k) === suit;
  const D = [31, 32, 33];
  const W = [27, 28, 29, 30];
  const wind = (k: Kind) => k >= 27 && k < 31;
  const kinds = flowers.map(kindOf).filter(isFlower);
  const group = (b: number) => [0, 1, 2, 3].filter((i) => kinds.includes(b + i)).length;
  // A chi that uses up a set leaves fewer for the triplets a pattern needs.
  const room = (sets: number, uses: (k: Kind) => boolean) => melds.filter((m) => m.type === 'chi' || !uses(kindOf(m.tiles[0]))).length <= 4 - sets;
  const orphan = (k: Kind) => isHonor(k) || isTerminal(k);

  return {
    chi: p(chis + mostRuns(inHand) >= 4, chis === melds.length, [...hand.filter((t) => near(kindOf(t))), ...melds.filter((m) => m.type === 'chi').flatMap((m) => m.tiles)]),
    dragon: p(made(D), room(1, isDragon), pick(isDragon)),
    seat: p(made([27 + seatWind]), room(1, (k) => k === 27 + seatWind), pick((k) => k === 27 + seatWind)),
    round: p(made([27 + roundWind]), room(1, (k) => k === 27 + roundWind), pick((k) => k === 27 + roundWind)),
    self: p(false, true, null),
    concealed: p(!open, !open, open ? melds.filter((m) => m.concealed).flatMap((m) => m.tiles).concat(hand) : all),
    noflowers: p(!flowers.length, !flowers.length, null),
    ownflower: p(flowers.filter((t) => [34 + seatWind, 38 + seatWind].includes(kindOf(t))).length, true, flowers.filter((t) => [34 + seatWind, 38 + seatWind].includes(kindOf(t)))),
    allflowers: p([34, 38].filter((b) => group(b) === 4).length, true, flowers.slice()),
    lucky: p(false, true, null),
    triplets: p(triplets >= 4, chis === 0, pick((k) => c[k] >= 2)),
    half: p(every((k) => inSuit(k) || isHonor(k)) && all.some((t) => isHonor(kindOf(t))), only((k) => inSuit(k) || isHonor(k)), pick((k) => inSuit(k) || isHonor(k))),
    small3: p(made(D) === 2 && D.every((k) => c[k] >= 2), room(2, isDragon), pick(isDragon)),
    small4: p(made(W) === 3 && W.every((k) => c[k] >= 2), room(3, wind), pick(wind)),
    full: p(every(inSuit), only(inSuit), pick(inSuit)),
    big3: p(made(D) === 3, room(3, isDragon), pick(isDragon)),
    concealed4: p(!open && triplets >= 4, !open, open ? [] : pick((k) => c[k] >= 2)),
    honours: p(every(isHonor), only(isHonor), pick(isHonor)),
    terminals: p(every(isTerminal), only(isTerminal), pick(isTerminal)),
    mixed: p(triplets >= 4 && every(orphan) && all.some((t) => isHonor(kindOf(t))) && all.some((t) => isTerminal(kindOf(t))), only(orphan) && chis === 0, pick(orphan)),
    first: p(false, !melds.length, null),
    big4: p(made(W) === 4, room(4, wind), pick(wind)),
    orphans: p(!melds.length && hand.length === 14 && every(orphan) && [0, 8, 9, 17, 18, 26, ...W, ...D].every((k) => c[k]), !melds.length, melds.length ? [] : pick(orphan)),
    gates: p(!melds.length && every(inSuit) && [3, 1, 1, 1, 1, 1, 1, 1, 3].every((n, i) => c[suit * 9 + i] >= n), !melds.length, melds.length ? [] : pick(inSuit)),
    gangs: p(melds.filter((m) => m.type === 'gang').length === 4, chis === 0, pick((k) => c[k] >= 3)),
  };
}
