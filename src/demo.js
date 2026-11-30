// `tokentop --demo`: a self-contained simulation, so anyone can try the UI without agent logs.
import { Store } from './store.js';

function rng(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

const PROJECTS = [
  ['api-server', 'main', ['Add rate limiting to /v1/orders', 'Fix flaky auth integration test', 'Migrate to Postgres 17']],
  ['web-app', 'feat/checkout', ['Checkout page redesign', 'Dark mode for settings', 'Fix hydration mismatch on /cart']],
  ['infra', 'main', ['Terraform: split prod/staging state', 'Investigate OOM in worker pods']],
  ['ml-pipeline', 'exp/rerank', ['Speed up embedding batch job', 'Add eval for reranker']],
  ['docs-site', 'main', ['Write v2 migration guide']],
  ['mobile', 'release/3.2', ['Crash on Android 15 camera permission']],
];
const MODELS = ['claude-opus-5-5', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2'];
const TOOLS = [
  ['Read', () => 'src/routes/orders.ts'],
  ['Edit', () => 'src/middleware/rateLimit.ts'],
  ['Bash', () => 'npm test -- --run orders'],
  ['Grep', () => 'rateLimit\\('],
  ['Bash', () => 'git diff --stat'],
  ['Write', () => 'test/rateLimit.test.ts'],
  ['Glob', () => 'src/**/*.ts'],
  ['WebFetch', () => 'https://www.rfc-editor.org/rfc/rfc6585'],
  ['Task', () => 'Explore: find every caller of createOrder'],
];
const SAYS = [
  'Found it — the limiter key ignores the API key prefix, so all tenants share one bucket.',
  'Tests pass locally. Running the full suite before opening the PR.',
  'The flake comes from a shared fixture; isolating it per test.',
  'Done. 3 files changed, 2 tests added.',
];

export class DemoMonitor {
  constructor() {
    this.store = new Store();
    this.roots = ['(demo)'];
    this.sinceMs = 0;
    this.r = rng(42);
    this.n = 0;
    this.live = [];
    this.#seed();
  }

  #emit(s, ts, model, big = 1) {
    const r = this.r;
    const [tool, detail] = TOOLS[Math.floor(r() * TOOLS.length)];
    const talk = r() < 0.25;
    this.store.ingest({
      kind: 'assistant',
      source: 'demo',
      sessionId: s.id,
      uuid: `u${++this.n}`,
      messageId: `m${this.n}`,
      ts,
      cwd: `/home/dev/${s.project}`,
      branch: s.branch,
      model,
      usage: {
        input_tokens: Math.floor(r() * 40),
        output_tokens: Math.floor((200 + r() * 2500) * big),
        cache_read_input_tokens: Math.floor((20_000 + r() * 160_000) * big),
        cache_creation_input_tokens: Math.floor(r() * 6000),
        cache_creation: { ephemeral_1h_input_tokens: Math.floor(r() * 6000) },
      },
      tools: talk ? [] : [{ name: tool, detail: detail() }],
      text: talk ? SAYS[Math.floor(r() * SAYS.length)] : '',
    });
  }

  #seed() {
    const r = this.r;
    const now = Date.now();
    let k = 0;
    for (const [project, branch, titles] of PROJECTS) {
      for (const title of titles) {
        const id = `demo-${++k}`;
        const s = { id, project, branch, model: MODELS[k % MODELS.length] };
        const isLive = k === 1 || k === 4 || k === 9;
        const end = isLive ? now - r() * 20_000 : now - (k * 7 + r() * 30) * 3600_000;
        const turns = 20 + Math.floor(r() * 140);
        const span = turns * (20_000 + r() * 40_000);
        this.store.ingest({ kind: 'prompt', source: 'demo', sessionId: id, uuid: `p${id}`, ts: end - span, cwd: `/home/dev/${project}`, branch, text: title });
        this.store.ingest({ kind: 'title', source: 'demo', sessionId: id, text: title });
        for (let t = 0; t < turns; t++) this.#emit(s, end - span + (span * t) / turns, s.model);
        if (isLive) this.live.push(s);
      }
    }
  }

  poll() {
    const now = Date.now();
    for (const s of this.live) if (this.r() < 0.6) this.#emit(s, now, s.model, 1.5);
    return 1;
  }
}
