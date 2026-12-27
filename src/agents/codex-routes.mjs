import {randomUUID} from 'node:crypto';
import {listCodexModels, runCodexTurn} from './codex-session.mjs';

// Approval IDs are single-use capabilities. They never enter canvas data.
const pending = new Map();
const running = new Set();
export async function codexRoute(req,res,{readJson,reply,isLocalBrowserOrigin,allowedHeaders}) {
  if (req.headers.origin === 'null') return reply(res,403,{error:'Local clients only.'});
  if (!isLocalBrowserOrigin(req.headers.origin) || !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(req.headers.host || '')) {
    return reply(res,403,{error:'Local clients only.'});
  }
  if (req.method !== 'POST' || !/^application\/json\b/i.test(req.headers['content-type'] || '')) return reply(res,415,{error:'JSON POST required.'});
  try {
    if (req.url === '/native/models') return reply(res,200,{models:await listCodexModels(),optionalWorkspace:true});
    if (req.url === '/native/approval') {
      const {ticket,accept} = await readJson(req);
      if (!pending.has(ticket)) return reply(res,409,{error:'Approval expired.'});
      pending.get(ticket)(accept === true);
      return reply(res,200,{ok:true});
    }
    if (req.url !== '/native/turn') return reply(res,404,{error:'Unknown operation.'});
    const body = await readJson(req,90000000);
    const thread = body.head?.threadId;
    if (thread && running.has(thread)) return reply(res,409,{error:'Codex thread is busy.'});
    if (thread) running.add(thread);
    const controller = new AbortController();
    const {signal} = controller;
    res.on('close',()=>controller.abort());
    res.writeHead(200,{...allowedHeaders,'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store'});
    res.flushHeaders();
    const emit = packet => {if (!signal.aborted) res.write(JSON.stringify(packet)+'\n');};
    const approve = details => new Promise(resolve => {
      if (signal.aborted) return resolve(false);
      const ticket = randomUUID();
      const decline = () => settle(false);
      const timer = setTimeout(decline,5*60*1000);
      function settle(accepted) {
        clearTimeout(timer);
        pending.delete(ticket);
        signal.removeEventListener('abort',decline);
        resolve(accepted);
        emit({type:'resolved',ticket});
      }
      pending.set(ticket,settle);
      signal.addEventListener('abort',decline,{once:true});
      emit({type:'approval',ticket,...details});
    });
    try {emit(await runCodexTurn(body,{signal,emit,approve}));}
    catch(error) {emit({type:'error',error:error.message});}
    finally {if (thread) running.delete(thread);controller.abort();res.end();}
  } catch(error) {reply(res,400,{error:error.message});}
}
