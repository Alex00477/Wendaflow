// The host tests never attach to a running profile. All files live in a new temp folder.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
const { default: Launcher } = createRequire(import.meta.url)('obsidian-launcher');
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const dir = dirname(fileURLToPath(import.meta.url));
const exe = process.env.OBSIDIAN_EXE;
if (!exe || !existsSync(exe) || process.platform !== 'win32') throw Error('Set OBSIDIAN_EXE to the desktop executable on Windows.');
const root = mkdtempSync(join(tmpdir(), 'wendaflow-host-'));
const appPath = process.env.OBSIDIAN_ASAR;
const version = /obsidian-([\d.]+)\.asar$/i.exec(appPath)?.[1];
if (!version || !existsSync(appPath)) throw Error('Set OBSIDIAN_ASAR to the versioned, installed obsidian-x.y.z.asar.');
const vault = join(root, 'Lab');
const plugins = join(vault, '.obsidian', 'plugins');
const harness = join(plugins, 'wendaflow-test');

const probe = process.argv.includes('--probe');
const save = (name, value) => writeFileSync(name, JSON.stringify(value, null, 2));
console.log('Isolated test directory', root);

mkdirSync(harness, { recursive: true });
// Use only the local, versioned app. No release lookup, network, or installer.
const launcher = new Launcher({ cacheDir: join(root, 'cache') });
launcher.resolveVersion = async () => [version, version];
const appCopy = join(root, 'obsidian-' + version + '.asar');
cpSync(appPath, appCopy);
const profile = await launcher.setupConfigDir({ appVersion: version, installerVersion: version, appPath: appCopy, vault });
save(join(vault, '.obsidian', 'community-plugins.json'), probe ? ['wendaflow-test'] : ['wendaflow', 'wendaflow-test']);
save(join(harness, 'manifest.json'), { id: 'wendaflow-test', name: 'Wendaflow lab', version: '1.0.0', minAppVersion: '1.8.0', author: 'Lab', description: 'Isolated integration checks', isDesktopOnly: true });
if (!probe) cpSync(resolve(dir, '../../../release/wendaflow'), join(plugins, 'wendaflow'), { recursive: true });
const body = probe ? 'report({ok: true, vault: this.app.vault.getName(), version: require("obsidian").apiVersion})' : readFileSync(join(dir, 'checks.cjs'), 'utf8');
writeFileSync(join(harness, 'main.js'), `const {Plugin}=require('obsidian');
const fs=require('node:fs');const path=require('node:path');
const root=${JSON.stringify(root)};
module.exports=class Lab extends Plugin {
  onload(){this.app.workspace.onLayoutReady(async()=>{
    if(path.resolve(this.app.vault.adapter.getBasePath())!==path.join(root,'Lab'))return;
    const report=o=>fs.writeFileSync(path.join(root,'result.json'),JSON.stringify(o,null,2));
    try { ${body} } catch(e) { report({ok:false,error:String(e.stack||e)}) }
  })}
}`);
const child = spawn(exe, ['--user-data-dir=' + profile, '--disable-updater', '--disable-gpu'], {
  cwd: root, windowsHide: true, stdio: 'ignore',
  env: { ...process.env, APPDATA: join(root, 'appdata'), LOCALAPPDATA: join(root, 'local'), WENDAFLOW_TEST_DIR: root },
});
child.on('error', console.error);
const out = join(root, 'result.json');
try {
  for (let i = 0; i < 480 && !existsSync(out) && child.exitCode == null; i++) await delay(250);
  if (!existsSync(out)) throw Error('No result from the isolated profile. Exit=' + child.exitCode);
  const result = JSON.parse(readFileSync(out, 'utf8'));
  console.log(result);
  if (!result.ok) process.exitCode = 1;
} finally {
  if (child.exitCode == null) child.kill();
}
