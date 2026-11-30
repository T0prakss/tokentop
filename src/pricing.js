// USD per million tokens, Anthropic first-party API list prices.
// Verified against Claude Code's own cost accounting (see test/pricing.test.js).
// PRs welcome when prices change — this is the only file you need to touch.

const T = (input, output, cacheWrite5m, cacheWrite1h, cacheRead) => ({
  input, output, cacheWrite5m, cacheWrite1h, cacheRead,
});
// Standard cache multipliers: 5m write 1.25x, 1h write 2x, read 0.1x.
const std = (i, o) => T(i, o, i * 1.25, i * 2, i * 0.1);

export const PRICES = {
  'claude-fable-5-2': T(8, 40, 10, 16, 0.2),
  'claude-mythos-5-2': T(8, 40, 10, 16, 0.2),
  'claude-fable-5-1': T(10, 50, 12.5, 20, 0.25),
  'claude-mythos-5-1': T(10, 50, 12.5, 20, 0.25),
  'claude-fable-5': T(10, 50, 12.5, 20, 1),
  'claude-mythos-5': T(10, 50, 12.5, 20, 1),

  'claude-opus-5-5': T(4, 20, 5, 8, 0.2),
  'claude-opus-5': std(5, 25),
  'claude-opus-4-8': std(5, 25),
  'claude-opus-4-7': std(5, 25),
  'claude-opus-4-6': std(5, 25),
  'claude-opus-4-5': std(5, 25),
  'claude-opus-4-1': std(15, 75),
  'claude-opus-4': std(15, 75),

  'claude-sonnet-5-5': T(2, 10, 2.5, 4, 0.1),
  'claude-sonnet-5': std(2, 10),
  'claude-sonnet-4-6': std(3, 15),
  'claude-sonnet-4-5': std(3, 15),
  'claude-sonnet-4': std(3, 15),
  'claude-3-7-sonnet': std(3, 15),

  'claude-haiku-5-5': std(0.1, 0.5),
  'claude-haiku-4-5': std(1, 5),
  'claude-3-5-haiku': std(0.8, 4),
};

// Claude Haiku 5.5 has a higher tier for prompts above 100K tokens.
const LONG_PROMPT_TIERS = {
  'claude-haiku-5-5': { threshold: 100_000, price: std(0.5, 2.5) },
};

const WEB_SEARCH_USD = 0.01; // $10 per 1,000 searches
const FAST_MODE_MULTIPLIER = 2;

/** Normalize provider-specific ids: "us.anthropic.claude-opus-4-1-20250805-v1:0" -> "claude-opus-4-1". */
export function normalizeModel(model) {
  if (!model) return '';
  return String(model)
    .toLowerCase()
    .replace(/^(?:[a-z]{2,4}\.)?anthropic\./, '')
    .replace(/\[.*?\]$/, '')
    .replace(/-v\d+(?::\d+)?$/, '')
    .replace(/[@-]\d{8}$/, '')
    .replace(/-fast$/, '');
}

export function priceFor(model) {
  const id = normalizeModel(model);
  if (PRICES[id]) return { id, price: PRICES[id] };
  // Longest known prefix wins (handles unknown suffixes).
  let best = null;
  for (const key of Object.keys(PRICES)) {
    if (id.startsWith(key + '-') && (!best || key.length > best.length)) best = key;
  }
  return best ? { id: best, price: PRICES[best] } : { id, price: null };
}

/**
 * Cost of one API response, from its `usage` block.
 * Returns { cost, known } — known=false when the model has no price entry.
 */
export function costOf(model, usage = {}) {
  const { id, price: base } = priceFor(model);
  if (!base) return { cost: 0, known: false };

  const input = usage.input_tokens || 0;
  const output = usage.output_tokens || 0;
  const cacheRead = usage.cache_read_input_tokens || 0;
  const cacheWrite = usage.cache_creation_input_tokens || 0;
  const breakdown = usage.cache_creation || {};
  let w1h = breakdown.ephemeral_1h_input_tokens || 0;
  let w5m = breakdown.ephemeral_5m_input_tokens || 0;
  if (w1h + w5m === 0) w5m = cacheWrite; // older logs: no breakdown, assume 5m

  let price = base;
  const tier = LONG_PROMPT_TIERS[id];
  if (tier && input + cacheRead + cacheWrite > tier.threshold) price = tier.price;

  let cost =
    (input * price.input +
      output * price.output +
      w5m * price.cacheWrite5m +
      w1h * price.cacheWrite1h +
      cacheRead * price.cacheRead) /
    1e6;
  if (usage.speed === 'fast') cost *= FAST_MODE_MULTIPLIER;
  cost += (usage.server_tool_use?.web_search_requests || 0) * WEB_SEARCH_USD;
  return { cost, known: true };
}

/** "claude-opus-5-5" -> "opus-5.5" */
export function shortModel(model) {
  const id = normalizeModel(model).replace(/^claude-/, '');
  return id.replace(/-(\d+)-(\d+)$/, '-$1.$2').replace(/^(\d)-(\d)-/, '$1.$2-');
}
