import test from 'node:test';
import assert from 'node:assert/strict';
import {listCodexModels,openThread,runCodexTurn} from './codex-session.mjs';
import {readNativeTurn,archiveAnswer,nativeRequestPoint,nativeEffort,nativeEffortChoice} from './native-chat.mjs';
import {codexRoute} from './codex-routes.mjs';

const model='provider/Mixed-Case';
const point={threadId:'thread',turnId:'turn'};
const workspace=process.cwd();
const request={workspace,model,text:'only this prompt',base:point};

test('reasoning effort follows model metadata, persists only compatible choices, and falls back cleanly',()=>{
  const catalog={value:model,supportedReasoningEfforts:['low','high','xhigh'],defaultReasoningEffort:'high'};
  assert.equal(nativeEffort(catalog,{}),'high');
  assert.equal(nativeEffortChoice(catalog,{}),'__default__');
  assert.equal(nativeEffort(catalog,{[model]:'xhigh'}),'xhigh');
  assert.equal(nativeEffortChoice(catalog,{[model]:'xhigh'}),'xhigh');
  assert.equal(nativeEffort(catalog,{[model]:'ultra'}),'high');
  assert.equal(nativeEffortChoice(catalog,{[model]:'ultra'}),'__default__');
  assert.equal(nativeEffort({value:'other',supportedReasoningEfforts:['low'],defaultReasoningEffort:'low'},{[model]:'xhigh'}),'low');
  assert.equal(nativeEffort(null,{}),undefined);
});

test('model/list uses the CLI display name and exact model, follows pages and omits hidden and unrelated fields',async()=>{
  const pages=[{data:[{id:'alias',model,displayName:'Display (provider)',unrelated:'private',isDefault:true,
    supportedReasoningEfforts:[{reasoningEffort:'low'},{reasoningEffort:'xhigh'},'xhigh'],defaultReasoningEffort:'xhigh'},
    {model:'hidden',hidden:true}],nextCursor:'next'},
    {data:[{id:'other'}]}];
  const calls=[];
  const models=await listCodexModels(async()=>({call:(method,params)=>{calls.push([method,params]);return pages.shift();},close(){}}));
  assert.deepEqual(models,[{value:model,label:'Display (provider)',isDefault:true,supportedReasoningEfforts:['low','xhigh'],defaultReasoningEffort:'xhigh'},
    {value:'other',label:'other',isDefault:false,supportedReasoningEfforts:[],defaultReasoningEffort:null}]);
  assert.deepEqual(calls,[['model/list',{includeHidden:false,cursor:null}],['model/list',{includeHidden:false,cursor:'next'}]]);
});

test('fork is pinned at creation for each sibling, resume only at the expected head, reject CLI ignoring lastTurnId',async()=>{
  const calls=[];
  const rpc={async call(method,params){
    calls.push([method,params]);
    return {thread:{id:method==='thread/fork'?'new-'+calls.length:'thread',turns:[{id:params.lastTurnId||'newer'}]}};
  }};
  const options={model,config:{model_reasoning_effort:'xhigh'}};
  const a=await openThread(rpc,{base:point},options);
  const b=await openThread(rpc,{base:point},options);
  assert.notEqual(a.thread.id,b.thread.id);
  await openThread(rpc,{head:point},options);
  await openThread(rpc,{head:{...point,turnId:'newer'}},options);
  assert.deepEqual(calls.map(c=>c[0]),['thread/fork','thread/fork','thread/resume','thread/fork','thread/resume']);
  assert.deepEqual(calls[0][1],{threadId:'thread',lastTurnId:'turn',...options});
  assert.deepEqual(calls[2][1],{...options,threadId:'thread'});
  assert.deepEqual(calls[3][1],{threadId:'thread',lastTurnId:'turn',...options});
  assert.deepEqual(calls[4][1],{...options,threadId:'thread'});
  const unsupported={call:async()=>({thread:{id:'fork',turns:[{id:'wrong'}]}})};
  await assert.rejects(openThread(unsupported,request,{}),/exact fork point/);
  await assert.rejects(openThread(rpc,{base:{threadId:'bad'}},{}),/Invalid/);
});

function mockServer(onTurn,overrides={}) {
  const calls=[],events=[],controller=new AbortController();
  const hooks={signal:controller.signal,emit:event=>events.push(event),approve:async()=>false,
    connect:async(cwd,receive)=>({
      close:()=>receive({method:'disconnect'}),
      async call(method,params){
        calls.push([method,params]);
        if(method.startsWith('thread/'))return {model,cwd,approvalPolicy:'on-request',approvalsReviewer:'user',sandbox:{type:'readOnly'},
          thread:{id:method==='thread/resume'?params.threadId:'child',turns:[{id:'turn'}]},...overrides};
        if(method==='turn/start') {
          setImmediate(()=>onTurn((method,params={},reply)=>receive({method,params:{threadId:'child',turnId:'own',...params},...(reply?{id:5}:{})},reply),controller));
          return {turn:{id:'own'}};
        }
      },
    }),
  };
  return {calls,events,hooks};
}

test('native turn forwards model, cwd and reasoning effort to CLI start/resume/fork and turn/start',async()=>{
  const answers=[],approvals=[];
  const {calls,events,hooks}=mockServer(async send=>{
    send('item/agentMessage/delta',{threadId:'other',delta:'unrelated'});
    send('item/agentMessage/delta',{itemId:'a',delta:'hello'});
    send('item/commandExecution/requestApproval',{command:'example'},a=>answers.push(a));
    send('item/started',{item:{type:'fileChange',id:'file',changes:[{path:'test',diff:'change'}]}});
    send('item/fileChange/requestApproval',{itemId:'file'},a=>answers.push(a));
    await Promise.resolve();
    send('item/commandExecution/requestApproval',{command:'example',additionalPermissions:{}},a=>answers.push(a));
    send('item/permissions/requestApproval',{},a=>answers.push(a));
    send('item/completed',{item:{id:'a',type:'agentMessage',text:'hello world'}});
    send('turn/completed',{turn:{id:'own',status:'completed'}});
  });
  hooks.approve=async a=>{approvals.push(a);return a.kind==='file';};
  const result=await runCodexTurn({...request,messages:['old context'],apiKey:'ignored',effort:'xhigh'},hooks);
  assert.equal(result.text,'hello world');assert.deepEqual(result.head,{threadId:'child',turnId:'own'});
  assert.deepEqual(approvals.map(a=>a.kind),['command','file']);
  assert.deepEqual(answers,[{decision:'decline'},{decision:'accept'},{decision:'decline'},null]);
  assert.deepEqual(events.filter(e=>e.type==='delta'),[{type:'delta',id:'a',text:'hello'}]);
  assert.deepEqual(calls[0][1],{threadId:'thread',lastTurnId:'turn',cwd:workspace,model,sandbox:'read-only',approvalPolicy:'on-request',approvalsReviewer:'user',config:{model_reasoning_effort:'xhigh'}});
  assert.deepEqual(calls[1],['turn/start',{threadId:'child',model,cwd:workspace,input:[{type:'text',text:'only this prompt'}],effort:'xhigh'}]);
});

for (const [method, checkpoint] of [
  ['thread/start',{}], ['thread/resume',{head:{...point,threadId:'child'}}], ['thread/fork',{base:point}],
]) test(method+' and turn/start receive reasoning effort and a neutral cwd for an empty workspace',async()=>{
  const {calls,hooks}=mockServer(send=>{
    send('item/completed',{item:{id:'a',type:'agentMessage',text:'ok'}});
    send('turn/completed',{turn:{id:'own',status:'completed'}});
  });
  const result=await runCodexTurn({model,text:'test',...checkpoint,workspace:'',effort:'xhigh'},hooks);
  assert.equal(calls[0][0],method);
  assert.equal(calls[0][1].cwd,calls[1][1].cwd);
  assert.equal(calls[0][1].sandbox,'read-only');
  assert.equal(result.workspace,'');
  assert.match(calls[0][1].cwd,/wendaflow-native-empty-workspace$/);
  assert.equal(calls[0][1].config.model_reasoning_effort,'xhigh');
  assert.equal(calls[1][1].effort,'xhigh');
});

test('cancel interrupts the native turn, permission mismatch and disconnection fail closed',async()=>{
  const {calls,hooks}=mockServer((send,c)=>c.abort());
  await assert.rejects(runCodexTurn(request,hooks),{name:'AbortError'});
  assert.deepEqual(calls.at(-1),['turn/interrupt',{threadId:'child',turnId:'own'}]);
  const mismatch=mockServer(null,{reasoningEffort:'medium'});
  await assert.rejects(runCodexTurn({...request,effort:'xhigh'},mismatch.hooks),/reasoning effort/);
  assert.equal(mismatch.calls.length,1);
  const unsafe=mockServer(null,{approvalsReviewer:'auto_review'});
  await assert.rejects(runCodexTurn(request,unsafe.hooks),/permission/);
  assert.equal(unsafe.calls.length,1);
  await assert.rejects(runCodexTurn(request,mockServer(send=>send('disconnect')).hooks),/disconnected/);
  await assert.rejects(runCodexTurn({...request,workspace:'relative'},hooks),/workspace/);
});

test('stream handles split Unicode, missing completion and prior answer preservation',async()=>{
  const events=[];
  const stream=data=>new ReadableStream({start(controller){for(const byte of new TextEncoder().encode(data))controller.enqueue(Uint8Array.of(byte));controller.close();}});
  const result=await readNativeTurn(stream('{"type":"delta","text":"你"}\n{"type":"done","text":"你好"}\n'),e=>events.push(e));
  assert.equal(events[0].text,'你');assert.equal(result.text,'你好');
  await assert.rejects(readNativeTurn(stream(''),()=>{}),/disconnected/);
  const card={status:'done',prompt:'old',content:'answer',codex:{head:point}};
  assert.equal(archiveAnswer(card).previousAnswers[0].content,'answer');
  assert.deepEqual(archiveAnswer(card).codex,card.codex);
});

test('native routes reject non-local browser and non-JSON calls before using the CLI',async()=>{
  const invoke=headers=>codexRoute({headers,method:'POST',url:'/native/turn'},null,{reply:(_,status)=>status,isLocalBrowserOrigin:o=>!o||o==='null'});
  assert.equal(await invoke({host:'127.0.0.1',origin:'null'}),403);
  assert.equal(await invoke({host:'127.0.0.1',origin:'https://example.org'}),403);
  assert.equal(await invoke({host:'example.org'}),403);
  assert.equal(await invoke({host:'localhost:4318'}),415);
});

test('retry forks before the previous prompt, continue uses the saved head and both keep old answers',()=>{
  const head={threadId:'child',turnId:'completed'};
  const card={modelValue:'codex:some-model',codex:{base:null,head,retryFrom:point}};
  assert.deepEqual(nativeRequestPoint(card,true),{base:point,head:null});
  assert.deepEqual(nativeRequestPoint(card),{base:null,head});
  assert.deepEqual(nativeRequestPoint({...card,codex:{head,retryFrom:null}},true),{base:null,head:null});
  assert.deepEqual(nativeRequestPoint({...card,modelValue:'cloud:other'},true),{base:null,head});
  assert.equal(archiveAnswer({status:'draft',prompt:null,content:''}).previousAnswers,undefined);
  assert.equal(archiveAnswer({content:'historical',previousAnswers:'old format'}).previousAnswers[0].content,'historical');
});


test('cancel while awaiting the turn ID interrupts the acknowledged turn before releasing a shared connection', async () => {
  const controller = new AbortController(), events = [];
  const hooks = { signal: controller.signal, emit() {}, approve: async () => false,
    connect: async (cwd, deliver) => ({
      async call(method, params) {
        if (method === 'thread/start') return { thread: { id: 'private' }, cwd, model,
          approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox: { type: 'readOnly' } };
        if (method === 'turn/start') {
          controller.abort(); await Promise.resolve();
          return { turn: { id: 'late' } };
        }
        events.push([method, params]);
      }, close() { events.push(['close']); deliver({ method: 'disconnect' }); },
    }),
  };
  await assert.rejects(runCodexTurn({ workspace, model, text: 'cancel' }, hooks), { name: 'AbortError' });
  assert.deepEqual(events[0], ['turn/interrupt', { threadId: 'private', turnId: 'late' }]);
  assert.equal(events.filter(([method]) => method === 'turn/interrupt').length, 1);
});
