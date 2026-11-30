import test from 'node:test';
import assert from 'node:assert/strict';
import { costOf, normalizeModel, priceFor, shortModel } from '../src/pricing.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('matches Claude Code cost accounting for a real Opus 5.5 session', () => {
  // Totals copied from a real Claude Code `cost-state` record (costUSD 37.6241186).
  const { cost } = costOf('claude-opus-5-5', {
    input_tokens: 6262,
    output_tokens: 439416,
    cache_read_input_tokens: 121190743,
    cache_creation_input_tokens: 571849,
    cache_creation: { ephemeral_5m_input_tokens: 730, ephemeral_1h_input_tokens: 571119 },
  });
  near(cost, 37.6241186, 1e-6);
});

test('haiku 5.5 small and long-prompt tiers', () => {
  near(costOf('claude-haiku-5-5', { input_tokens: 1174, output_tokens: 22 }).cost, 0.0001284);
  near(costOf('claude-haiku-5-5', { input_tokens: 200_000, output_tokens: 1000 }).cost, (200_000 * 0.5 + 1000 * 2.5) / 1e6);
});

test('cache writes without a 5m/1h breakdown count as 5m writes', () => {
  near(costOf('claude-sonnet-4-5', { cache_creation_input_tokens: 1e6 }).cost, 3.75);
});

test('fast mode doubles the price, web searches are $0.01 each', () => {
  near(costOf('claude-opus-5-5', { output_tokens: 1e6, speed: 'fast' }).cost, 40);
  near(costOf('claude-opus-5-5', { server_tool_use: { web_search_requests: 3 } }).cost, 0.03);
});

test('normalizes provider ids and dated snapshots', () => {
  assert.equal(normalizeModel('us.anthropic.claude-opus-4-1-20250805-v1:0'), 'claude-opus-4-1');
  assert.equal(normalizeModel('claude-haiku-4-5-20251001'), 'claude-haiku-4-5');
  assert.equal(normalizeModel('claude-opus-4-5@20251101'), 'claude-opus-4-5');
  assert.equal(normalizeModel('claude-sonnet-4-6[1m]'), 'claude-sonnet-4-6');
  assert.equal(priceFor('claude-opus-5').id, 'claude-opus-5');
  assert.equal(priceFor('claude-opus-5-5').id, 'claude-opus-5-5');
});

test('unknown models cost nothing and are flagged', () => {
  assert.deepEqual(costOf('gpt-9', { input_tokens: 10 }), { cost: 0, known: false });
});

test('short model names', () => {
  assert.equal(shortModel('claude-opus-5-5'), 'opus-5.5');
  assert.equal(shortModel('claude-haiku-4-5-20251001'), 'haiku-4.5');
  assert.equal(shortModel('claude-sonnet-5'), 'sonnet-5');
  assert.equal(shortModel('claude-3-5-haiku-20241022'), '3.5-haiku');
});
