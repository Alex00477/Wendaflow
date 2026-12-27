import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { storedZip } from '../src/canvas/zip.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));
if (manifest.id !== 'wendaflow' || !manifest.isDesktopOnly) throw new Error('Unexpected target');
const output = join(root, '..', 'release', manifest.id);
await mkdir(output, { recursive: true });
const bundle = await build({
  absWorkingDir: root,
  entryPoints: ['src/main.jsx'],
  outfile: 'main.js',
  bundle: true, format: 'cjs', platform: 'node', target: 'es2022',
  mainFields: ['module', 'main'], external: ['obsidian', 'electron', '@electron/remote'],
  define: { 'process.env.NODE_ENV': '"production"' },
  minify: true, legalComments: 'eof', write: false,
  footer: { js: 'module.exports = module.exports.default;' },
  banner: { js: '/* Wendaflow for Obsidian · AGPL-3.0-only */' },
});
if (bundle.outputFiles.length !== 1) throw new Error('Unexpected runtime dependency');
const code = bundle.outputFiles[0].text;
new Script(code);
if (code.includes(root) || code.includes(root.replaceAll('\\', '/'))) throw new Error('Local path in bundle');
const entries = [];
for (const name of ['manifest.json', 'main.js', 'styles.css', 'README.md', 'LICENSE']) {
  const original = name === 'main.js' ? code : await readFile(join(root, name === 'LICENSE' ? '..' : '.', name), 'utf8');
  const data = original.replace(/\r\n/g, '\n');
  await writeFile(join(output, name), data);
  entries.push({ name: manifest.id + '/' + name, data });
}
const archive = new Uint8Array(await storedZip(entries).arrayBuffer());
const artifact = 'wendaflow-obsidian-' + manifest.version + '.zip';
await writeFile(join(output, '..', artifact), archive);
console.log('release/' + artifact, archive.length, 'bytes  SHA256', createHash('sha256').update(archive).digest('hex'));
