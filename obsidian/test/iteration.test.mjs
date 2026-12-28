import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { endpoint, summarize, shortText, displayTitle } from '../src/summary.mjs';
import { lab } from './lab.mjs';
import { decode } from '../src/document.mjs';
import { Journal } from '../src/local.mjs';
import { Questions } from '../src/questions.mjs';
import { deleteConfirmed, planDeletion } from '../src/deletion.mjs';

test('1.1 stable path numbers across multiple continuations, deletion, rename, conflicts and legacy data', async t => {
  const { board, vault, notes } = await lab(t);
  const create = (node, kind) => board.create({parentId:node?.id, kind, question:'问题?/<>[]'});
  const root = await create(), a = await create(root,'continue'), b = await create(root,'continue');
  const x = await create(a,'branch'), y = await create(b,'branch'), child = await create(y,'branch');
  const more = await create(y,'continue');
  assert.deepEqual(board.doc.nodes.map(n=>n.route), ['0','0','0','1','2','2-1','2']);
  assert.equal(new Set(board.doc.nodes.map(n=>n.path)).size, 7);
  assert.ok(board.doc.nodes.every(n => n.summary === '问题' && n.path.includes('/Lab - ' + n.route + ' - 问题')));
  const old = JSON.parse(board.raw); delete old.counters;
  for (const n of old.nodes) { delete n.summary; delete n.route; }
  const legacy = decode(JSON.stringify(old));
  assert.deepEqual(legacy.nodes.map(n=>n.route), ['0','0','0','1','2','2-1','2']);
  assert.equal(displayTitle(legacy.nodes[0]),'问题');
  const conflict = await vault.create('Wendaflow/Lab/改名 - 0 - 问题.md','original');
  const clash = await vault.create('Wendaflow/Lab/改名.wflow','original');
  await assert.rejects(board.rename('改名'),/同名/); assert.equal(clash.raw,'original');
  await vault.trash(clash,false);
  const failed = 'Wendaflow/Lab/改名 - 2-1 - 问题.md'; vault.failed.add(failed);
  assert.deepEqual(await board.rename('改名'),[child.path]);
  assert.ok(vault.getFileByPath(child.path)); assert.equal(conflict.raw,'original');
  vault.failed.clear(); assert.deepEqual(await board.rename('改名'),[]);
  await board.checkExternal(true);
  assert.equal(board.node(child.id).path,failed); assert.equal(board.node(more.id).summary,'问题');
  for (const n of board.doc.nodes) assert.equal((await notes.require(n)).id,n.noteId);
  await deleteConfirmed(board,await planDeletion(board,new Set([x.id,y.id])),false);
  await board.checkExternal(true); assert.equal((await create(b,'branch')).route,'3');
});

test('1.1 shared and missing notes retain paths, external files remain untouched and renamed IDs resolve',async t=>{
  const {board,vault,hub,notes}=await lab(t);
  const n=await board.create({question:'one'}); await hub.create('Shared',board);
  const lost=await board.create({question:'two'}); const file=vault.getFileByPath(lost.path);
  await vault.trash(file,false); notes.forget(lost.path);
  const other=await vault.create(lost.path,'unrelated');
  assert.deepEqual(await board.rename('Next'),[n.path,lost.path]);
  assert.ok(vault.getFileByPath(n.path)); assert.equal(other.raw,'unrelated');
  const moved=await vault.create('recovered.md',file.raw); await notes.refresh(moved);
  assert.deepEqual(await board.rename('Next'),[n.path]);
  assert.equal(board.node(lost.id).path,'Next - 0 - two.md'); assert.equal(other.raw,'unrelated');
});

test('1.1 text chains freeze at creation, never send by themselves, survive edits, reopen, cancellation and retry', async t => {
  const { board, hub, journal, dir, notes }=await lab(t);
  const sent = [], base = {threadId:'root',turnId:'A'};
  let stop;
  const questions = new Questions(hub,{async run(req,hooks){
    sent.push(req);
    if (sent.length === 1) return new Promise((_,reject) => {stop=()=>questions.cancel(board,b);hooks.signal.addEventListener('abort',()=>reject(Error()));});
    return {head:{threadId:'s'+sent.length,turnId:'t'+sent.length},text:'ok'};
  }});
  const send=(n,text)=>questions.send(board,n,{model:'test',text});
  const root = await board.create({});
  const before = await board.create({type:'thought',parentId:root.id,kind:'continue',content:'early'});
  await journal.set(board.id,root.id,{phase:'saved',head:base});
  assert.equal(board.inherited(before),null);
  const t1=await board.create({type:'thought',parentId:root.id,kind:'continue',content:'T1'});
  const t2=await board.create({type:'thought',parentId:t1.id,kind:'continue',content:'T2'});
  await assert.rejects(send(t2,'bad')); await assert.rejects(board.setState(t1.id,'已理解'));
  const b=await board.create({parentId:t2.id,kind:'continue',quote:'exact\nselection'});
  const c=await board.create({parentId:t2.id,kind:'branch'});
  await notes.mutate(t2,raw=>raw.replace('T2\n\nT2','T2\n\nEDITED'));
  const more=await board.create({parentId:t2.id,kind:'continue'});
  assert.equal(board.card(more.id).prefix,'T1\n\nEDITED');
  await board.checkExternal(true); const restored=await Journal.open(dir,dir);
  assert.equal(restored.get(board.id,b.id).prefix,'T1\n\nT2'); assert.equal(sent.length,0);
  const first=send(b,'preset + B');
  for (let i=0; !stop && i<500; i++) await new Promise(r=>setTimeout(r,5));
  assert.ok(stop); stop(); await assert.rejects(first,/取消/);
  await send(b,'preset + B'); await send(c,'C');
  const d=await board.create({parentId:b.id,kind:'continue'}); await send(d,'D');
  const origin=await board.create({type:'thought',content:'ROOT'});
  const empty=await board.create({type:'thought',parentId:origin.id,kind:'branch'});
  const child=await board.create({parentId:empty.id,kind:'continue'}); await send(child,'child');
  assert.deepEqual(sent.map(s=>s.text), ['T1\n\nT2\n\n> exact\n> selection\n\npreset + B','T1\n\nT2\n\n> exact\n> selection\n\npreset + B','T1\n\nT2\n\nC','D','ROOT\n\nchild']);
  assert.deepEqual(sent.map(s=>s.base),[base,base,base,board.card(b.id).head,null]);
  await assert.rejects(send(b,'again'));
});

test('1.1 opt-in title protocols, endpoint binding, strict input minimization, rejection and fallback', async t=>{
  const seen=[], key=randomUUID(), secret='wendaflow-'+randomUUID(), storage={getSecret:id=>id===secret?key:''};
  const server=createServer(async (req,res)=>{
    let data=''; for await (const part of req) data+=part;
    const body=JSON.parse(data);seen.push({url:req.url,headers:req.headers,body});
    if (body.model==='redirect') { res.writeHead(302,{Location:'/unexpected'});res.end();return; }
    if (body.model==='invalid') {res.end('not json');return;}
    const title=body.model==='echo'?key:'精炼标题';
    res.end(JSON.stringify(req.url.endsWith('/responses')?{output:[{content:[{type:'output_text',text:title}]}]}:
      req.url.endsWith('/messages')?{content:[{type:'text',text:title}]}:{choices:[{message:{content:title}}]}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve)); t.after(()=>server.close());
  const address='http://127.0.0.1:'+server.address().port;
  const text='问'.repeat(512)+'private';
  const config={address,secret,model:'mock',protocol:'chat'};config.target=endpoint(config).href;
  assert.equal(await summarize(text,config,storage),shortText(text));
  config.enabled=true;
  assert.equal(await summarize(text,{...config,address:address+'/new'},storage),shortText(text));
  assert.equal(seen.length,0);
  assert.throws(()=>endpoint({...config,address:'https://example.com/?secret=x'}));
  assert.throws(()=>endpoint({...config,address:'http://example.com/'}));
  for(const [protocol,suffix] of [['chat','/v1/chat/completions'],['responses','/v1/responses'],['anthropic','/v1/messages']]){
    config.protocol=protocol;config.target=address+suffix;
    assert.equal(endpoint({...config,address:config.target}).href,config.target);
    assert.equal(await summarize(text,config,storage),'精炼标题');
    const {body,headers,url}=seen.at(-1);
    assert.equal(url,suffix); assert.equal(body.model,'mock');
    assert.equal(body.input || body.messages.at(-1).content,'问'.repeat(512));
    assert.ok(!JSON.stringify(body).includes(key)); assert.ok(!JSON.stringify(body).includes('private'));
    if(protocol==='anthropic'){assert.equal(headers['x-api-key'],key);assert.equal(headers['anthropic-version'],'2023-06-01');}
    else assert.equal(headers.authorization,'Bearer '+key);
    if(protocol==='responses') assert.equal(body.store,false);
  }
  for(const model of ['redirect','invalid','echo']) assert.equal(await summarize(text,{...config,model},storage),shortText(text));
  assert.equal(seen.length,6);
});
