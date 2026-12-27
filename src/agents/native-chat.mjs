import {LOCAL_PROXY_URL} from '../localProxy.js';

// The value is the full CLI ID, including any provider prefix. A cached choice
// can become invalid even without a model switch after catalog refresh.
export function nativeEffort(model,preferences) {
  const levels=model?.supportedReasoningEfforts || [];
  const saved=preferences?.[model?.value];
  if (levels.includes(saved)) return saved;
  return levels.includes(model?.defaultReasoningEffort) ? model.defaultReasoningEffort : undefined;
}

export function nativeEffortChoice(model,preferences) {
  const saved=preferences?.[model?.value];
  return model?.supportedReasoningEfforts?.includes(saved) ? saved : '__default__';
}

export async function directoryRequest(route,path,signal) {
  const response=await fetch(LOCAL_PROXY_URL+'/'+route,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({path}),signal,
  });
  const data=await response.json().catch(()=>null);
  if (!response.ok || data?.error || typeof data?.path !== 'string' || (!data.path && route!=='pick-directory')) {
    throw new Error(data?.error || 'Wendaflow '+route+' (HTTP '+response.status+')');
  }
  return data.path;
}

export async function nativePost(path,body,signal) {
  const response = await fetch(LOCAL_PROXY_URL+'/native/'+path,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal,
  });
  if (!response.ok) throw new Error((await response.json().catch(()=>null))?.error || 'Codex CLI service unavailable.');
  return response;
}

export async function readNativeTurn(stream,onEvent) {
  let buffer='';
  const reader=stream.pipeThrough(new TextDecoderStream()).getReader();
  try {
    while (true) {
      const {value,done}=await reader.read();
      if (done) throw new Error('Codex CLI disconnected.');
      buffer+=value;
      let end;
      while ((end=buffer.indexOf('\n'))>=0) {
        const event=JSON.parse(buffer.slice(0,end));
        buffer=buffer.slice(end+1);
        if (event.type==='error') throw new Error(event.error);
        if (event.type==='done') return event;
        onEvent(event);
      }
    }
  } finally {await reader.cancel().catch(()=>{});}
}

export function archiveAnswer(node) {
  if (node.status === 'draft' || (!node.content && !node.prompt)) return node;
  const {prompt,content,attachments,model}=node;
  const previous=Array.isArray(node.previousAnswers) ? node.previousAnswers : [];
  return {...node,previousAnswers:[...previous,{prompt,content,attachments,model}]};
}

// Retrying a completed prompt must not append it to its own answer. A null
// retryFrom is also meaningful: that first prompt started a fresh thread.
export function nativeRequestPoint(card,retry=false) {
  const {base=null,head=null,retryFrom}=card.codex || {};
  if (retry && card.modelValue?.startsWith('codex:') && retryFrom!==undefined) {
    return {base:retryFrom,head:null};
  }
  return {base,head};
}
