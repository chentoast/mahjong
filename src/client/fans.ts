// The fan guide: what you have for certain, every pattern with an example, and what each total pays.
// It sits beside the table on a wide screen and slides up from the bottom on a phone.
import type { GameView } from '../game.ts';
import { type PatternId, progress } from '../progress.ts';
import { certainFan, payout } from '../scoring.ts';
import { $, CLOSE, kindHtml, minus, put } from './dom.ts';

const W = (n: number) => n - 1;
const T = (n: number) => n + 8;
const S = (n: number) => n + 17;
const [E, SO, WE, N, Z, F, B] = [27, 28, 29, 30, 31, 32, 33];
const three = (k: number) => [k, k, k];
const run = (k: number) => [k, k + 1, k + 2];

// id, name, characters, fan, note, example sets
type Row = [PatternId, string, string, number, string, number[][]];
const GROUPS: [string, Row[]][] = [
  [
    'Small extras',
    [
      ['chi', 'All chi', '平糊', 1, 'Four runs and any pair. No sets of the same tile.', [run(W(1)), run(T(4)), run(S(7)), run(S(2)), [T(2), T(2)]]],
      ['dragon', 'Dragon triplet', '三元牌', 1, '1 fan for each set of three dragons.', [three(Z), three(F), three(B)]],
      ['seat', 'Seat wind triplet', '門風', 1, 'A set of your own wind: the one beside your name.', [three(E)]],
      ['round', 'Round wind triplet', '圈風', 1, 'A set of the round’s wind, shown at the top left.', [three(E)]],
      ['self', 'Self-drawn', '自摸', 1, 'You draw the winning tile yourself instead of taking a discard.', []],
      ['concealed', 'Fully concealed', '門前清', 1, 'You win without having claimed any chi, peng or gang from others.', []],
      ['noflowers', 'No flowers', '無花', 1, 'You drew no flower or season tiles.', []],
      ['ownflower', 'Own flower or season', '正花', 1, 'The flower or season with your seat’s number: East 1, South 2, West 3, North 4.', []],
      ['allflowers', 'All four flowers or seasons', '一台花', 2, '2 fan for all four flowers, and 2 for all four seasons.', [[34, 35, 36, 37]]],
      ['mixed', 'Ones, nines and honours', '花么九', 1, 'Every tile is a one, a nine, a wind or a dragon. Counts on top of All triplets.', [three(W(1)), three(T(9)), three(E), three(Z), [S(9), S(9)]]],
      ['lucky', 'Lucky wins', '海底・槓上・搶槓', 1, '1 fan each: winning on the last tile of the wall, on the extra tile after a gang, or on a tile someone adds to their peng.', []],
    ],
  ],
  [
    'Whole-hand patterns',
    [
      ['triplets', 'All triplets', '對對糊', 3, 'Four sets of the same tile, plus any pair. No runs.', [three(W(2)), three(T(5)), three(S(8)), three(N), [W(9), W(9)]]],
      ['half', 'Half flush', '混一色', 3, 'Every tile from one suit, plus winds or dragons.', [run(T(1)), run(T(4)), three(T(8)), three(WE), [F, F]]],
      ['small3', 'Small three dragons', '小三元', 5, 'Sets of two dragons, and a pair of the third.', [three(Z), three(F), [B, B]]],
      ['small4', 'Small four winds', '小四喜', 6, 'Sets of three winds, and a pair of the fourth.', [three(E), three(SO), three(WE), [N, N]]],
      ['full', 'Full flush', '清一色', 7, 'Every tile from one suit. No winds or dragons.', [run(S(1)), run(S(2)), three(S(5)), run(S(7)), [S(9), S(9)]]],
      ['big3', 'Big three dragons', '大三元', 8, 'A set of each of the three dragons.', [three(Z), three(F), three(B)]],
      ['concealed4', 'Four concealed triplets', '坎坎胡', 8, 'Four sets of the same tile, all drawn yourself, plus any pair.', []],
      ['honours', 'All honours', '字一色', 10, 'Every tile is a wind or a dragon.', [three(E), three(N), three(Z), three(B), [F, F]]],
      ['terminals', 'All ones and nines', '清么九', 10, 'Every tile is a one or a nine.', [three(W(1)), three(W(9)), three(T(1)), three(S(9)), [T(9), T(9)]]],
    ],
  ],
  [
    'Limit hands',
    [
      ['big4', 'Big four winds', '大四喜', 13, 'A set of each of the four winds.', [three(E), three(SO), three(WE), three(N)]],
      ['orphans', 'Thirteen orphans', '十三么', 13, 'One of every one, nine, wind and dragon, plus a second copy of any of them.', [[W(1), W(9), T(1), T(9), S(1), S(9)], [E, SO, WE, N, Z, F, B]]],
      ['gates', 'Nine gates', '九蓮寶燈', 13, 'These thirteen tiles in one suit, plus any one more of that suit. Nothing claimed.', [three(T(1)), [T(2), T(3), T(4), T(5), T(6), T(7), T(8)], three(T(9))]],
      ['first', 'Heavenly and earthly hands', '天糊・地糊', 13, 'The dealer wins with the hand they were dealt, or someone else wins on the very first discard.', []],
      ['gangs', 'Four gangs', '十八羅漢', 13, 'Four sets of four of a kind, plus any pair.', []],
    ],
  ],
];

const LIST = GROUPS.map(
  ([title, rows]) =>
    `<h3>${title}</h3><ul class="fanlist">${rows
      .map(
        ([id, name, zh, fan, note, sets]) =>
          `<li data-fan="${id}" tabindex="0"><div><b>${name}</b> <span class="zh" lang="zh-Hant">${zh}</span>${note ? `<p>${note}</p>` : ''}${sets.length ? `<div class="eg">${sets.map((s) => `<span class="set">${s.map((k) => kindHtml(k)).join('')}</span>`).join('')}</div>` : ''}</div><span class="state"></span><span class="fan">${fan}</span></li>`,
      )
      .join('')}</ul>`,
).join('');

const panel = () => $('#fans')!;
export const fansOpen = () => panel().classList.contains('open');

/** The pattern being pointed at, if any: the table picks out its tiles. */
let pointed: PatternId | null = null;
export function spotlight(g: GameView): Set<number> | null {
  if (!pointed || !fansOpen()) return null;
  const s = g.seats[g.you];
  const t = progress(g.hand, s.melds, s.flowers, s.wind, g.roundWind)[pointed].tiles;
  return t && new Set(t);
}
export function watchFans(changed: () => void) {
  const point = (e: Event) => {
    const id = ((e.target as Element).closest?.('#fans li[data-fan]') as HTMLElement | null)?.dataset.fan as PatternId | undefined;
    if ((id ?? null) === pointed) return;
    pointed = id ?? null;
    changed();
  };
  for (const e of ['pointerover', 'focusin', 'click']) document.addEventListener(e, point);
  document.documentElement.addEventListener('pointerleave', point);
}

export function toggleFans(open = !fansOpen()) {
  const p = panel();
  if (!p.firstElementChild) {
    p.innerHTML = `<div class="fanshead"><h2>Fan guide</h2><button class="icon" data-do="fans" aria-label="Close the fan guide">${CLOSE}</button></div><div class="fansbody"><section id="fan-mine"></section>${LIST}<h3>Payouts</h3><div id="fan-pay"></div></div>`;
  }
  p.classList.toggle('open', open);
  p.inert = !open;
  if (!open) pointed = null;
}

export function certain(g: GameView) {
  const s = g.seats[g.you];
  return certainFan(g.hand, s.melds, s.flowers, s.wind, g.roundWind);
}

export function drawFans(g: GameView, minFan: number, all: boolean) {
  if (!panel().firstElementChild) return;
  const me = g.seats[g.you];
  const now = progress(g.hand, me.melds, me.flowers, me.wind, g.roundWind);
  // On a wide screen the guide stops just above my own tiles, so that they stay in sight.
  const mine = $('.mine');
  if (mine) panel().style.setProperty('--above-hand', `${innerHeight - mine.getBoundingClientRect().top + 8}px`);
  for (const li of panel().querySelectorAll<HTMLElement>('li[data-fan]')) {
    const p = now[li.dataset.fan as PatternId];
    const over = g.phase === 'over';
    li.classList.toggle('met', !over && p.met > 0);
    li.classList.toggle('out', !over && !p.possible);
    li.querySelector('.state')!.textContent = over ? '' : p.met > 1 ? `Have ${p.met}` : p.met ? 'Have it' : p.possible ? '' : 'Ruled out';
  }
  // Show the winds that count for me now.
  for (const [id, w] of [['seat', me.wind], ['round', g.roundWind]] as const) put(panel().querySelector(`[data-fan=${id}] .eg`)!, `<span class="set">${three(27 + w).map((k) => kindHtml(k)).join('')}</span>`);
  const lines = certain(g);
  const n = lines.reduce((a, l) => a + l.fan, 0);
  const need = Math.max(0, minFan - n);
  put(
    $('#fan-mine')!,
    `<p class="sofar"><b>${n} fan</b> certain so far${minFan ? (need ? `; ${need} more to reach ${minFan}` : `, enough to win with any complete hand`) : ''}</p>${lines.length ? `<p class="chips">${lines.map((l) => `<span>${l.name} ${l.fan}</span>`).join('')}</p>` : ''}`,
  );
  const pay = [...Array(11).keys(), 13].filter((f) => f >= minFan);
  put(
    $('#fan-pay')!,
    `<p>What the other players each hand over to the winner.</p><table class="pay"><tr><th>Fan</th><th>If they discarded the winning tile</th>${all ? '' : '<th>If someone else did</th>'}<th>If the winner drew it</th></tr>${pay
      .map((f) => {
        const d = payout(f, 0, 1, all);
        return `<tr><td>${f}</td><td>${minus(d[1])}</td>${all ? '' : `<td>${minus(d[2])}</td>`}<td>${minus(payout(f, 0, null, all)[1])}</td></tr>`;
      })
      .join('')}</table>`,
  );
}
