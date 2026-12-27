import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cardContent = readFileSync(new URL('../cards/CardContent.jsx', import.meta.url), 'utf8');
const main = readFileSync(new URL('../main.jsx', import.meta.url), 'utf8');

test('native cards keep one in-card input action and remove the independent session restart action', () => {
  assert.match(cardContent, /node\.type==='conversation' && view\.nativeMode[\s\S]*?startBranch\(node,\{continueHere:true\}\)/);
  assert.match(cardContent, /tr\('本卡续聊','Continue here'\)/);
  assert.match(cardContent, /tr\('在本卡输入','Write in this card'\)/);
  assert.doesNotMatch(cardContent, /Start native session|新建原生会话/);
});

test('child controls distinguish one direct continuation, a fork, and continuing in this card', () => {
  assert.match(main, /<option value="trunk" disabled=\{hasTrunk\(branchSource\.id\)\}[\s\S]*?tr\('继续','Continue'\)[\s\S]*?<\/option>/);
  assert.match(main, /tr\('分叉','Fork'\)/);
  assert.match(main, /<option value="continue">\{branchSource\.codex\?\.head\?tr\('本卡续聊','Continue here'\):tr\('在本卡输入','Write in this card'\)\}<\/option>/);
  assert.match(main, /createNative\(\{parent:branchSource,kind:continuing\?'continue':edgeKind,text\}\)/);
});
