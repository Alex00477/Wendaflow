import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Journal } from '../src/local.mjs';
import { Notes } from '../src/notes.mjs';
import { Boards } from '../src/boards.mjs';
import { noteInfo, fileStem } from '../src/markdown.mjs';

export class FakeVault {
  files = new Map();
  trashLog = [];
  writes = [];
  failed = new Set();
  getAbstractFileByPath = path => this.files.get(path) || null;
  getFolderByPath = path => this.files.get(path)?.folder ? this.files.get(path) : null;
  getFileByPath = path => this.files.get(path)?.folder ? null : this.files.get(path) || null;
  getAllLoadedFiles = () => [...this.files.values()];
  getFiles = () => this.getAllLoadedFiles().filter(f => !f.folder);
  getMarkdownFiles = () => this.getFiles().filter(f => f.extension === 'md');
  async createFolder(path) {
    if (this.files.has(path)) throw Error('exists');
    const folder = { path, folder: true }; this.files.set(path, folder); return folder;
  }
  async create(path, raw) {
    if (this.files.has(path)) throw Error('exists');
    if (this.failed.has(path)) throw Error('failed');
    const file = { path, basename: fileStem(path), extension: path.split('.').at(-1), raw };
    this.writes.push(path); this.files.set(path, file); return file;
  }
  async read(file) {
    if (!file || this.getFileByPath(file.path) !== file) throw Error('missing');
    return file.raw;
  }
  cachedRead = file => this.read(file);
  createBinary = (path, raw) => this.create(path, raw);
  readBinary = file => this.read(file);
  async process(file, fn) {
    if (this.failed.has(file.path)) throw Error('failed');
    const raw = await this.read(file);
    const result = fn(raw);
    this.writes.push(file.path); file.raw = result; return result;
  }
  async trash(file, system) {
    if (this.failed.has(file.path) || system !== false) throw Error('no trash');
    this.files.delete(file.path); this.trashLog.push(file.path);
  }
  move(file, path) {
    this.files.delete(file.path); file.path = path; file.basename = fileStem(path); this.files.set(path, file);
  }
}

export async function lab(t) {
  const vault = new FakeVault(), leaves = [];
  const dir = await mkdtemp(join(tmpdir(), 'wf-lab-'));
  const settings = { folder: 'Wendaflow' };
  const app = { vault, fileManager: { async renameFile(file, dest) {
    if (vault.failed.has(dest) || vault.files.has(dest)) throw Error('rename conflict');
    vault.move(file, dest);
  } }, metadataCache: {
    getFileCache: file => ({ frontmatter: { 'wf-id': noteInfo(file.raw).id } }),
    getFirstLinkpathDest: value => vault.getFiles().find(f => f.basename === value || f.path === value + '.md'),
    fileToLinktext: file => file.basename,
  }, workspace: { getLeavesOfType: () => leaves } };
  const notes = new Notes(app);
  const journal = await Journal.open(dir, dir);
  const hub = new Boards(app, notes, journal, settings);
  t.after(async () => { hub.close(); await journal.queue.last; await rm(dir, { recursive: true, force: true }); });
  const board = await hub.create('Lab');
  return { board, hub, app, vault, journal, leaves, notes, dir };
}
