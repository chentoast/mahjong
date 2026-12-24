import assert from 'node:assert/strict';
import { test } from 'node:test';
import { progress } from '../src/progress.ts';
import { kindOf } from '../src/tiles.ts';
import { meld, tiles } from './helpers.ts';

const at = (hand: string, melds: ReturnType<typeof meld>[] = [], flowers = '') => progress(tiles(hand), melds, tiles(flowers), 1, 0);

test('a hand in one suit with honours is on course for a half flush, not a full one', () => {
  const p = at('123455789m ZZZ N');
  assert.equal(p.half.met, 1);
  assert.equal(p.full.met, 0);
  assert.equal(p.full.tiles!.length, 9);
  assert.equal(p.dragon.met, 1);
});
test('claimed sets rule patterns out', () => {
  const p = at('123m 456p 99s EE', [meld('chi', '345s')]);
  assert.equal(p.concealed.met, 0);
  for (const k of ['concealed', 'triplets', 'orphans', 'gates', 'terminals', 'big4', 'concealed4', 'gangs'] as const) assert.equal(p[k].possible, false, k);
  assert.equal(p.chi.possible, true);
  assert.equal(at('123m 456p 99s EE', [meld('peng', 'ZZZ')]).chi.possible, false);
  assert.equal(at('19m', [meld('chi', '345s'), meld('chi', '345p')]).half.possible, false);
});
test('four runs are recognised, lone tiles are left out', () => {
  const p = at('123m 456p 789p 234s N E');
  assert.equal(p.chi.met, 1);
  assert.equal(p.chi.tiles!.length, 12);
});
test('winds, dragons, triplets and orphans', () => {
  assert.equal(at('SSS EEE 123m 456m 9p').seat.met, 1);
  assert.equal(at('SSS EEE 123m 456m 9p').round.met, 1);
  assert.equal(at('ZZZ FFF BB 123m 45m').small3.met, 1);
  assert.equal(at('111m 222p 333s EE N', [meld('peng', 'ZZZ')]).triplets.met, 1);
  assert.equal(at('19m 19p 19s ESWNZFB E').orphans.met, 1);
  assert.deepEqual(at('1195m 234p').orphans.tiles!.map(kindOf), [0, 0, 8]);
});
test('flowers', () => {
  assert.equal(at('123m').noflowers.met, 1);
  const p = at('123m', [], 'f1 f2 f6');
  assert.equal(p.noflowers.possible, false);
  assert.equal(p.ownflower.met, 2);
});
