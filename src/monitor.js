// Glues log sources to the store. Adding a new agent = add a source with getRoots/find/parse.
import { Store } from './store.js';
import { Tailer, claudeRoots, findTranscripts, parseClaudeLine } from './sources/claude.js';

export const SOURCES = [
  {
    name: 'claude',
    label: 'Claude Code',
    getRoots: claudeRoots,
    find: findTranscripts,
    parse: parseClaudeLine,
  },
];

export class Monitor {
  constructor({ days = 30, env = process.env, sources = SOURCES } = {}) {
    this.sinceMs = days > 0 ? Date.now() - days * 86_400_000 : 0;
    this.env = env;
    this.sources = sources.map((s) => ({ ...s, tailer: new Tailer(), files: [], roots: [] }));
    this.store = new Store();
    this.lastScan = 0;
  }

  get roots() {
    return this.sources.flatMap((s) => s.roots);
  }

  scan() {
    for (const s of this.sources) {
      s.roots = s.getRoots(this.env);
      s.files = s.find(s.roots);
    }
    this.lastScan = Date.now();
  }

  /** Reads everything new. Rescans directories for new session files every `rescanMs`. */
  poll({ rescanMs = 5000 } = {}) {
    if (Date.now() - this.lastScan > rescanMs) this.scan();
    let bytes = 0;
    for (const s of this.sources) {
      bytes += s.tailer.poll(s.files, (line, file) => this.store.ingest(s.parse(line, file)), {
        sinceMs: this.sinceMs,
      });
    }
    return bytes;
  }
}
