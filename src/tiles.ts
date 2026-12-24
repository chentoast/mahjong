// A physical tile is an id 0..143. Ids 0..135 are four copies of 34 kinds; 136..143 are the flowers.
// Kinds: 0-8 wan, 9-17 tong, 18-26 tiao, 27-30 winds (E S W N), 31 zhong, 32 fa, 33 bai,
// 34-37 flowers (plum, orchid, chrysanthemum, bamboo), 38-41 seasons (spring to winter).
export type Tile = number;
export type Kind = number;

export const TILE_COUNT = 144;
export const kindOf = (t: Tile): Kind => (t < 136 ? t >> 2 : t - 102);
export const isFlower = (k: Kind) => k >= 34;
export const isHonor = (k: Kind) => k >= 27 && k < 34;
export const isDragon = (k: Kind) => k >= 31 && k < 34;
export const suitOf = (k: Kind) => (k < 27 ? Math.floor(k / 9) : 3);
export const isTerminal = (k: Kind) => k < 27 && (k % 9 === 0 || k % 9 === 8);

export const byKind = (a: Tile, b: Tile) => kindOf(a) - kindOf(b) || a - b;

export function countKinds(tiles: Tile[]): number[] {
  const c = new Array<number>(34).fill(0);
  for (const t of tiles) c[kindOf(t)]++;
  return c;
}

const WINDS = ['East', 'South', 'West', 'North'];
const FLOWERS = ['Plum', 'Orchid', 'Chrysanthemum', 'Bamboo', 'Spring', 'Summer', 'Autumn', 'Winter'];
export const windName = (w: number) => WINDS[w];

export function kindName(k: Kind): string {
  if (k < 27) return `${(k % 9) + 1} ${['wan', 'tong', 'tiao'][suitOf(k)]}`;
  if (k < 31) return `${WINDS[k - 27]} wind`;
  if (k < 34) return ['Red dragon', 'Green dragon', 'White dragon'][k - 31];
  return FLOWERS[k - 34];
}

export function tileImage(k: Kind): string {
  if (k < 27) return `${['wans', 'tongs', 'tiaos'][suitOf(k)]}-${(k % 9) + 1}`;
  if (k < 34) return `winds-${k - 26}`;
  return `flowers-${k - 33}`;
}
