import test from 'node:test';
import assert from 'node:assert/strict';
import { fit, fmtCost, fmtTok, sparkline, width } from '../src/format.js';

test('fit pads and truncates by terminal columns', () => {
  assert.equal(fit('abc', 5), 'abc  ');
  assert.equal(fit('abc', 5, 'right'), '  abc');
  assert.equal(fit('abcdef', 4), 'abc…');
  assert.equal(width(fit('漢字漢字漢字', 7)), 7);
  assert.equal(width('çğıöşü'), 6);
});

test('number formatting', () => {
  assert.equal(fmtCost(0), '$0.00');
  assert.equal(fmtCost(12.345), '$12.35');
  assert.equal(fmtCost(12345), '$12,345');
  assert.equal(fmtTok(950), '950');
  assert.equal(fmtTok(1500), '1.5K');
  assert.equal(fmtTok(45_200_000), '45M');
  assert.equal(fmtTok(2_100_000_000), '2.1B');
});

test('sparkline', () => {
  assert.equal(sparkline([0, 1, 2, 4, 8]), ' ▁▂▄█');
});
