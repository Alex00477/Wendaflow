// Executed inside the disposable Lab vault by launch.mjs, never distributed.
const { apiVersion, MarkdownView } = require('obsidian');
const assert = require('node:assert/strict');
const { app } = this;
const step = name => fs.appendFileSync(path.join(root, 'step.txt'), name + '\n');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const wait = async (check, name, timeout = 8000) => {
  const until = Date.now() + timeout;
  while (Date.now() < until) { if (await check()) return; await pause(60); }
  throw Error('Timed out: ' + name);
};
const errors = [];
window.addEventListener('error', e => { errors.push(e.message); step('error ' + e.message); });
window.addEventListener('unhandledrejection', e => { errors.push(String(e.reason)); step('rejection ' + e.reason); });
let remote;
try { remote = require('electron').remote || require('@electron/remote'); } catch {}
const picture = async name => {
  await pause(350);
  if (!remote) { step('capture unavailable'); return; }
  const image = await remote.getCurrentWindow().capturePage();
  fs.writeFileSync(path.join(root, name + '.png'), image.toPNG());
};
step('host ' + apiVersion + ', native dialog=' + !!remote);
const plugin = app.plugins.getPlugin('wendaflow');
assert.ok(plugin, 'desktop plugin loaded');
const { hub, notes, service } = plugin;
const result = { ok: true, apiVersion, captures: !!remote, errors };
const click = (scope, label) => {
  const button = [...scope.querySelectorAll('button')].find(b => b.textContent.trim() === label || b.getAttribute('aria-label') === label || b.title === label);
  assert.ok(button, 'button ' + label); button.click();
};
const currentModal = () => [...document.querySelectorAll('.wendaflow-dialog')].at(-1);
const modalButton = async label => { await wait(() => currentModal()?.textContent.includes(label), 'dialog ' + label); click(currentModal(), label); };
const changeInput = (el, value) => {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set;
  setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
};
