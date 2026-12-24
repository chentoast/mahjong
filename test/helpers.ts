import { type Tile, TILE_COUNT } from '../src/tiles.ts';
import type { Meld, WinContext } from '../src/scoring.ts';

/** "123m 55p 789s ESWN ZFB" plus f1-f8 for flowers. m = wan, p = tong, s = tiao. Copies are distinct. */
export function tiles(text: string, used = new Set<Tile>()): Tile[] {
  const out: Tile[] = [];
  const add = (kind: number) => {
    const t = [0, 1, 2, 3].map((i) => kind * 4 + i).find((x) => !used.has(x));
    if (t === undefined) throw new Error('fifth copy');
    used.add(t);
    out.push(t);
  };
  for (const w of text.split(' ').filter(Boolean)) {
    if (/^f\d$/.test(w)) out.push(135 + Number(w[1]));
    else if (/\d/.test(w)) for (const d of w.slice(0, -1)) add('mps'.indexOf(w.at(-1)!) * 9 + Number(d) - 1);
    else for (const h of w) add(27 + 'ESWNZFB'.indexOf(h));
  }
  return out;
}

export const meld = (type: Meld['type'], text: string, concealed = false): Meld => ({ type, tiles: tiles(text), concealed });
export const ctx = (o: Partial<WinContext> = {}): WinContext => ({ selfDraw: false, seatWind: 1, roundWind: 0, flowers: tiles('f1'), ...o });

/** A wall that deals these hands (dealer first) and then these draws; the rest in a fixed order. */
export function wall(hands: string[], draws: string, back = ''): Tile[] {
  const used = new Set<Tile>();
  const front = [...hands.flatMap((h) => tiles(h, used)), ...tiles(draws, used)];
  const end = tiles(back, used).reverse();
  end.concat(front).forEach((t) => used.add(t));
  const rest = Array.from({ length: TILE_COUNT }, (_, i) => i).filter((t) => !used.has(t) && t < 136);
  return [...front, ...rest, ...end];
}

export function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}
