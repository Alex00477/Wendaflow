import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {mkdir, readdir, stat, realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {setTimeout as nodeTimeout, clearTimeout as clearTimeoutForChild} from 'node:timers';
import path from 'node:path';

// Only launch a local executable (or the npm package's JS entry point). Never
// interpolate the model, workspace, or user text into a shell command.
async function executable(configured = process.env.CODEX_CLI_PATH) {
  const windows = process.platform === 'win32';
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(path.isAbsolute);
  const files = configured && path.isAbsolute(configured) ? [configured] : dirs.flatMap(dir =>
    (configured ? [configured] : windows ? ['codex.exe', 'codex.cmd'] : ['codex']).map(name => path.join(dir, name)));
  if (windows && !configured && process.env.LOCALAPPDATA) {
    const bin = path.join(process.env.LOCALAPPDATA, 'OpenAI', 'Codex', 'bin');
    const builds = await readdir(bin).catch(() => []);
    const versions = await Promise.all(builds.map(async name => {
      const file = path.join(bin, name, 'codex.exe');
      return {file, time: await stat(file).then(s => s.mtimeMs, () => 0)};
    }));
    files.push(path.join(bin,'codex.exe'), ...versions.sort((a,b) => b.time-a.time).map(v => v.file));
  }
  for (let file of files) {
    if (/\.cmd$/i.test(file)) file = path.join(path.dirname(file),'node_modules','@openai','codex','bin','codex.js');
    if (await stat(file).then(s => s.isFile(), () => false)) return /\.m?js$/i.test(file) ? [process.execPath,file] : [file];
  }
  throw new Error('Codex CLI unavailable. Install Codex or set CODEX_CLI_PATH.');
}

// Each call owns its app-server connection. State lives in Codex's native
// rollouts, so neither process reuse nor the current canvas graph is required.
export async function connectCodex(cwd, receive, signal, launch = {}) {
  const [command,...args] = await executable(launch.executable);
  signal?.throwIfAborted();
  const child = spawn(command,[...args,'app-server','--listen','stdio://',...(launch.args || [])],{
    cwd, windowsHide:true, shell:false, stdio:['pipe','pipe','ignore'],
    ...(args.length && process.versions.electron ? {env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}} : {}),
  });
  launch.onSpawn?.(child);
  let seq = 0, closed = false;
  const pending = new Map();
  function send(packet) {
    if (!closed && child.stdin.writable) child.stdin.write(JSON.stringify(packet)+'\n');
  }
  function call(method, params, timeout = 60000) {
    if (closed) return Promise.reject(new Error('Codex CLI disconnected.'));
    return new Promise((resolve,reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {pending.delete(id); reject(new Error('Codex CLI timeout: '+method));},timeout);
      pending.set(id, packet => {
        clearTimeout(timer);
        if (packet.error) reject(new Error('Codex CLI '+method+' failed ('+packet.error.code+'). Check CLI version, login and local session.'));
        else resolve(packet.result);
      });
      send({id,method,params});
    });
  }
  function close() {
    if (closed) return;
    closed = true;
    for (const finish of pending.values()) finish({error:{code:'disconnected'}});
    pending.clear();
    child.stdin.end();
    // Electron's window.setTimeout returns a number. Use a Node timer for
    // process cleanup and never schedule another kill after a signalled exit.
    if (child.exitCode === null && !child.signalCode) {
      const timer = nodeTimeout(() => { if (child.exitCode === null && !child.signalCode) child.kill(); }, 1500);
      timer.unref();
      child.once('exit', () => clearTimeoutForChild(timer));
    }
    signal?.removeEventListener('abort',close);
    receive?.({method:'disconnect'});
  }
  child.once('error',close).once('exit',close);
  child.stdin.on('error',close);
  const lines = createInterface({input:child.stdout});
  lines.on('line',line => {
    let packet;
    try {packet=JSON.parse(line);} catch {return;}
    if (packet.method) {
      const respond = result => send(result ? {id:packet.id,result} : {id:packet.id,error:{code:-32601,message:'Unsupported request'}});
      if (receive) receive(packet,respond);
      else if (packet.id != null) respond(null);
    } else {
      pending.get(packet.id)?.(packet);
      pending.delete(packet.id);
    }
  });
  signal?.addEventListener('abort',close,{once:true});
  try {
    await call('initialize',{clientInfo:{name:launch.name || 'wendaflow',title:'Wendaflow',version:'1.0'},
      ...(launch.experimental ? {capabilities:{experimentalApi:true}} : {})});
    send({method:'initialized'});
    return {call,close};
  } catch (error) {close();throw error;}
}

export async function listCodexModels(connect = connectCodex) {
  const rpc = await connect();
  try {
    const models = new Map();
    let cursor = null;
    do {
      const page = await rpc.call('model/list',{includeHidden:false,cursor});
      for (const item of page.data) {
        const value = item.model || item.id;
        if (item.hidden || !value) continue;
        const levels = Array.isArray(item.supportedReasoningEfforts) ? item.supportedReasoningEfforts : [];
        const supportedReasoningEfforts = [...new Set(levels.map(level => level?.reasoningEffort ?? level)
          .filter(level => typeof level === 'string' && level.trim()))];
        const defaultReasoningEffort = supportedReasoningEfforts.includes(item.defaultReasoningEffort)
          ? item.defaultReasoningEffort : null;
        models.set(value,{value,label:item.displayName || value,isDefault:!!item.isDefault,supportedReasoningEfforts,defaultReasoningEffort});
      }
      cursor = page.nextCursor;
    } while (cursor);
    if (!models.size) throw new Error('Codex CLI returned no visible models.');
    return [...models.values()];
  } finally {rpc.close();}
}

function checkpoint(point) {
  if (!point || !['threadId','turnId'].every(key => typeof point[key] === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(point[key]))) {
    throw new Error('Invalid Codex session checkpoint.');
  }
  return {threadId:point.threadId,turnId:point.turnId};
}

export async function openThread(rpc,{head,base},options) {
  if (!head && !base) return rpc.call('thread/start',options);
  const point = checkpoint(head || base);
  if (head) {
    const current = await rpc.call('thread/resume',{...options,threadId:point.threadId});
    if (current.thread.id === point.threadId && current.thread.turns.at(-1)?.id === point.turnId) return current;
  }
  // A copied canvas, interrupted turn or another client may have advanced the
  // thread. Never continue from that new tip. Older CLIs can ignore lastTurnId,
  // so verify the returned history before allowing a turn to start.
  const fork = await rpc.call('thread/fork',{...options,threadId:point.threadId,lastTurnId:point.turnId});
  if (fork.thread.id === point.threadId || fork.thread.turns.at(-1)?.id !== point.turnId) {
    throw new Error('Codex CLI could not restore the exact fork point. Update the CLI or check the local session.');
  }
  return fork;
}

function turnInput(text,attachments) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('Missing prompt.');
  const input = [{type:'text',text}];
  for (const file of attachments || []) {
    if (/^data:image\/(png|jpeg|webp|gif);base64,/i.test(file.dataUrl)) input.push({type:'image',url:file.dataUrl});
    else if (typeof file.text === 'string' && file.text) input.push({type:'text',text:String(file.name)+'\n'+file.text});
    else throw new Error('Codex CLI accepts images and text files here.');
  }
  return input;
}

export async function runCodexTurn(request,hooks) {
  const {workspace='',model,text,attachments,effort} = request;
  if (typeof model !== 'string' || !model.trim()) throw new Error('Select a Codex model.');
  if (effort != null && (typeof effort !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/i.test(effort))) throw new Error('Invalid Codex reasoning effort.');
  if (typeof workspace !== 'string' || (workspace.trim() && !path.isAbsolute(workspace))) throw new Error('Invalid local workspace.');
  const input = turnInput(text,attachments);
  // Codex needs a cwd. Omitting it on resume would silently reattach the old
  // project after Clear. Never use the proxy's repo or the Action default here.
  const scratch = hooks.scratch || path.join(tmpdir(),'wendaflow-native-empty-workspace');
  if (!workspace.trim()) await mkdir(scratch,{recursive:true});
  const cwd = await realpath(workspace.trim() ? workspace : scratch).catch(() => '');
  if (!cwd || !(await stat(cwd)).isDirectory()) throw new Error('Workspace unavailable.');
  const result = await executeTurn(request,input,cwd,hooks);
  return {...result,workspace:workspace.trim() ? cwd : ''};
}

async function executeTurn(request,input,cwd,{signal,emit,approve,connect=connectCodex,policy,started,verified}) {
  const {model,effort} = request;
  const options = {approvalPolicy:'on-request',approvalsReviewer:'user',sandbox:'read-only',...policy?.thread,cwd,model,
    ...(effort || policy?.config ? {config:{...policy?.config,...(effort ? {model_reasoning_effort:effort} : {})}} : {})};
  if (options.permissions) delete options.sandbox;
  let threadId,turnId,finish,starting=false,stopping=false,finished=false;
  const done = new Promise(resolve => {finish=turn=>{finished=true;resolve(turn);};});
  const messages = new Map(),changes = new Map();
  const output = () => [...messages.values()].join('\n\n');
  function receive({method,id,params:p},reply) {
    if (method === 'disconnect') {finish(null);return;}
    if (id != null) {
      if (policy?.serverRequest) {
        const valid = !finished && !signal.aborted && threadId && p?.threadId === threadId &&
          turnId && (p.turnId === turnId || (p.turnId == null && method === 'mcpServer/elicitation/request'));
        return Promise.resolve().then(() => policy.serverRequest(method, p, valid ? approval => approve(approval) : null, cwd, changes.get(p?.itemId)))
          .then(result => reply(!finished && !signal.aborted && valid ? result : policy.cancelRequest(method)), () => reply(policy.cancelRequest(method)));
      }
      const command = method === 'item/commandExecution/requestApproval';
      const file = method === 'item/fileChange/requestApproval';
      if (finished || signal.aborted || !threadId || p?.threadId !== threadId || (policy && !turnId) || (turnId && p.turnId !== turnId) || (!command && !file)) return reply(null);
      const detail = command ? p.command : changes.get(p.itemId);
      if (!detail || p.additionalPermissions || p.networkApprovalContext || p.grantRoot || (p.availableDecisions && !p.availableDecisions.includes('accept'))) {
        return reply({decision:'decline'});
      }
      approve({kind:command?'command':'file',detail,cwd:p.cwd || cwd,reason:p.reason || ''}).then(
        accepted => reply({decision:accepted === true && !finished && !signal.aborted ? 'accept' : 'decline'}),() => reply({decision:'decline'}));
      return;
    }
    if (!threadId || p?.threadId !== threadId || (turnId && (p.turnId || p.turn?.id) !== turnId)) return;
    if (method === 'turn/started') turnId=p.turn.id;
    if (method === 'item/agentMessage/delta') {
      messages.set(p.itemId,(messages.get(p.itemId)||'')+p.delta);
      emit({type:'delta',id:p.itemId,text:p.delta});
    }
    if (method === 'item/started') {
      if (p.item.type === 'fileChange' && p.item.changes?.length) changes.set(p.item.id,JSON.stringify(p.item.changes,null,2));
      if (['commandExecution','fileChange','mcpToolCall','webSearch'].includes(p.item.type)) emit({type:'tool',name:p.item.type});
    }
    if (method === 'item/completed' && p.item.type === 'agentMessage') messages.set(p.item.id,p.item.text);
    policy?.notify?.(method,p,emit);
    if (method === 'turn/completed') finish(p.turn);
  }
  const rpc = await connect(cwd,receive);
  async function interrupt() {
    // A shared stdio transport can outlive this request. If turn/start was
    // already written, wait for its ID and interrupt that turn before closing.
    if (stopping || (starting && !turnId)) return;
    stopping=true;
    if (threadId && turnId) await rpc.call('turn/interrupt',{threadId,turnId},2500).catch(()=>{});
    rpc.close();
  }
  signal.addEventListener('abort',interrupt,{once:true});
  try {
    signal.throwIfAborted();
    const session = await openThread(rpc,request,options);
    threadId = session.thread.id;
    const confirmed = policy?.verifyPermissions ? policy.verifyPermissions(session) :
      session.approvalPolicy === 'on-request' && session.approvalsReviewer === 'user' && session.sandbox?.type === 'readOnly';
    if (session.model !== model || path.relative(cwd,session.cwd) || !confirmed) {
      throw new Error('Codex CLI did not confirm the selected model, workspace or permission policy.');
    }
    signal.throwIfAborted();
    if (effort && session.reasoningEffort != null && session.reasoningEffort !== effort) {
      throw new Error('Codex CLI did not confirm the reasoning effort. Refresh the model list.');
    }
    await verified?.(session);
    signal.throwIfAborted();
    starting=true;
    const result = await rpc.call('turn/start',{...policy?.turn,threadId,model,cwd,input,...(effort ? {effort} : {})});
    turnId = result.turn.id;
    starting=false;
    if (signal.aborted) {await interrupt();signal.throwIfAborted();}
    await started?.({threadId,turnId});
    const turn = await done;
    signal.throwIfAborted();
    if (!turn || turn.id !== turnId) throw new Error('Codex CLI disconnected before completion.');
    if (turn.status !== 'completed') {
      // Only surface known codes, never provider-supplied messages or details.
      const error = turn.error?.codexErrorInfo;
      const known = ['unauthorized','modelNotFound','sandboxError','rateLimitExceeded','usageLimitExceeded','contextWindowExceeded'];
      throw new Error('Codex CLI turn failed. ' + (known.includes(error) ? error : 'Check login, model availability and workspace access.'));
    }
    const final = turn.items?.filter(item => item.type === 'agentMessage' && item.text).map(item => item.text).join('\n\n') || output();
    if (!final) throw new Error('Codex CLI returned no text.');
    return {type:'done',head:{threadId,turnId},text:final,model:session.model,effort:effort ?? session.reasoningEffort};
  } finally {signal.removeEventListener('abort',interrupt);rpc.close();}
}
