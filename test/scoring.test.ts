import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Meld, type WinContext, isComplete, payout, score } from '../src/scoring.ts';
import { ctx, meld, tiles } from './helpers.ts';

// f1 (plum) belongs to East; the default seat is South, so the flowers score nothing.
const fan = (hand: string, melds: Meld[] = [], c: Partial<WinContext> = {}, win?: string) => {
  const h = tiles(hand);
  const k = win ? tiles(win)[0] >> 2 : h.at(-1)! >> 2;
  return score(h, melds, h.find((t) => t >> 2 === k)!, ctx(c))?.fan ?? null;
};

test('recognises complete hands', () => {
  assert.ok(isComplete(tiles('123m 456p 789s 111s 22p')));
  assert.ok(isComplete(tiles('111222333m 99p')));
  assert.ok(isComplete(tiles('19m 19p 19s ESWNZFB E')));
  assert.ok(!isComplete(tiles('123m 456p 789s 112s 22p')));
  assert.ok(!isComplete(tiles('1122m 3344p 5566s 77s'))); // seven pairs is not a hand here
});

const cases: [string, number, string, Meld[], Partial<WinContext>?, string?][] = [
  ['chicken hand', 0, '456p 789s 22p', [meld('chi', '123m'), meld('peng', '999p')]],
  ['all chi', 1, '456p 789s 22p', [meld('chi', '123m'), meld('chi', '345s')]],
  ['all chi, concealed, self-drawn, no flowers', 4, '123m 456p 789s 345s 22p', [], { selfDraw: true, flowers: [] }],
  ['own flower and own season', 3, '456p 789s 22p', [meld('chi', '123m'), meld('chi', '345s')], { flowers: tiles('f2 f6') }],
  ['full set of flowers', 3, '456p 789s 22p', [meld('chi', '123m'), meld('chi', '345s')], { flowers: tiles('f1 f2 f3 f4') }],
  ['red dragon', 1, '456p 789s 22p', [meld('chi', '123m'), meld('peng', 'ZZZ')]],
  ['seat wind', 1, '456p 789s 22p', [meld('chi', '123m'), meld('peng', 'SSS')]],
  ['double wind', 2, '456p 789s 22p', [meld('chi', '123m'), meld('peng', 'EEE')], { seatWind: 0, flowers: tiles('f2') }],
  ['other wind', 0, '456p 789s 22p', [meld('chi', '123m'), meld('peng', 'NNN')]],
  ['all triplets', 3, '444p 22p', [meld('peng', '111m'), meld('gang', '9999s'), meld('peng', '777m')]],
  ['half flush', 3, '456p 789p 22p', [meld('chi', '123p'), meld('peng', 'NNN')]],
  ['full flush', 7, '456p 789p 22p', [meld('chi', '123p'), meld('peng', '666p')]],
  ['full flush, all chi', 8, '456p 789p 22p', [meld('chi', '123p'), meld('chi', '345p')]],
  ['small three dragons', 5, '456p 789s ZZ', [meld('peng', 'FFF'), meld('peng', 'BBB')]],
  ['big three dragons', 8, '456p 22s', [meld('peng', 'FFF'), meld('peng', 'BBB'), meld('peng', 'ZZZ')]],
  ['small four winds in one suit', 9, '456p NN', [meld('peng', 'EEE'), meld('peng', 'SSS'), meld('peng', 'WWW')]],
  ['big four winds', 13, '55p', [meld('peng', 'EEE'), meld('peng', 'SSS'), meld('peng', 'WWW'), meld('peng', 'NNN')]],
  ['all honours', 13, 'NN', [meld('peng', 'EEE'), meld('peng', 'SSS'), meld('peng', 'ZZZ'), meld('peng', 'FFF')]], // 10 + 3 + dragons and winds, capped
  ['all ones and nines', 13, '99s', [meld('peng', '111m'), meld('peng', '999m'), meld('peng', '111p'), meld('peng', '999p')]],
  ['ones, nines and honours', 4, 'NN', [meld('peng', '111m'), meld('peng', '999m'), meld('peng', '111p'), meld('peng', '999p')]],
  ['four concealed triplets, self-drawn', 10, '111m 444p 777s 999m 55s', [], { selfDraw: true }, '1m'],
  ['won on a discarded triplet: not four concealed', 4, '111m 444p 777s 999m 55s', [], {}, '1m'],
  ['won on the pair: four concealed', 9, '111m 444p 777s 999m 55s', [], {}, '5s'],
  ['thirteen orphans', 13, '19m 19p 19s ESWNZFB E', []],
  ['nine gates', 13, '1112345678999p 5p', []],
  ['four gangs', 13, '55p', [meld('gang', '1111m'), meld('gang', '2222m'), meld('gang', '3333s'), meld('gang', '4444s')]],
  ['heavenly hand', 13, '123m 456p 789s 345s 22p', [], { selfDraw: true, firstTurn: 'dealer' }],
  ['best reading wins: triplets over runs', 11, '111222333m 99m', [meld('peng', '777m')], { selfDraw: true }],
  ['robbing a gang on the last tile', 3, '456p 789s 22p', [meld('chi', '123m'), meld('chi', '345s')], { robbingGang: true, lastTile: true }],
];
for (const [name, want, hand, melds, c, win] of cases) test(`${name}: ${want} fan`, () => assert.equal(fan(hand, melds, c, win), want));

test('payouts add up to zero', () => {
  assert.deepEqual(payout(3, 0, 2, false), [32, -8, -16, -8]);
  assert.deepEqual(payout(3, 0, 2, true), [32, 0, -32, 0]);
  assert.deepEqual(payout(3, 1, null, true), [-16, 48, -16, -16]);
});
