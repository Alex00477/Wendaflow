import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, unlink, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

export const digest = value => createHash('sha256').update(value).digest('hex');
export const cardKey = (canvas, node) => canvas + '/' + node;
export class Observable {
  listeners = new Set();
  version = 0;
  subscribe = fn => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  snapshot = () => this.version;
  changed = () => { this.version++; for (const listener of this.listeners) listener(); };
}

export class Serial {
  last = Promise.resolve();
  run(work) {
    const result = this.last.then(work);
    this.last = result.catch(() => {});
    return result;
  }
}

// Local-only. One private journal per canonical vault directory. The commit
// point is the same-directory atomic rename, never the start of a write.
export class Journal extends Observable {
  queue = new Serial();
  state = { version: 1, cards: {}, imports: {}, batches: {} };
  constructor(dir) {
    super(); this.dir = dir; this.path = path.join(dir, 'sessions-v1.json');
  }
  static async open(vaultRoot, home = homedir()) {
    const base = await realpath(vaultRoot);
    const id = digest(process.platform === 'win32' ? base.toLowerCase() : base);
    const dir = path.join(home, '.wendaflow-obsidian', id);
    const journal = new Journal(dir);
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const state = JSON.parse(await readFile(journal.path, 'utf8'));
      if (state.version !== 1 || !state.cards || !state.imports || !state.batches) throw Error('unsupported');
      journal.state = state;
    } catch (error) {
      if (error.code !== 'ENOENT') journal.locked = true;
    }
    return journal;
  }
  transact(mutator) {
    return this.queue.run(async () => {
      if (this.locked) throw Error('本机会话文件不可读，已停止写入。请从备份恢复后重启。');
      const next = structuredClone(this.state);
      const result = mutator(next);
      const temp = this.path + '.' + randomUUID() + '.tmp';
      try {
        await writeFile(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600, flush: true });
        await rename(temp, this.path);
      } catch {
        await unlink(temp).catch(() => {});
        throw Error('本机恢复文件写入失败，请检查空间和目录权限。');
      }
      this.state = next;
      this.changed();
      return result;
    });
  }
  get(canvas, id) { return this.state.cards[cardKey(canvas, id)]; }
  set(canvas, id, patch) {
    const key = cardKey(canvas, id);
    return this.transact(state => {
      const current = state.cards[key] || {};
      const update = typeof patch === 'function' ? patch(current) : patch;
      state.cards[key] = { ...current, ...update };
    });
  }
}
