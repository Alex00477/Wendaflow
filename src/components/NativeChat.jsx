import React,{useEffect,useState} from 'react';
import {LOCAL_PROXY_URL,PUBLIC_WEB} from '../localProxy.js';
import {nativePost,readNativeTurn,archiveAnswer,nativeRequestPoint} from '../agents/native-chat.mjs';
import './native-chat.css';

const MODE='wendaflow-legacy-mode', MODEL='wendaflow-codex-model', WORKSPACES='wendaflow-codex-folders';

export function useNativeChat({canvasId,generationRef,updateTaskNode,currentNodes,notify,tr}) {
  const [legacy,setLegacy]=useState(()=>PUBLIC_WEB || localStorage.getItem(MODE)==='1');
  const [models,setModels]=useState([]);
  const [selected,select]=useState(()=>localStorage.getItem(MODEL)||'');
  const [folders,setFolders]=useState(()=>{try{return JSON.parse(localStorage.getItem(WORKSPACES))||{};}catch{return {};}});
  const [error,setError]=useState('');
  const [version,reload]=useState(0);
  const [approvals,setApprovals]=useState([]);
  const model=selected || (models.find(m=>m.isDefault)||models[0])?.value || '';
  const workspace=folders[canvasId]||'';
  useEffect(()=>{
    if (legacy) return;
    const controller=new AbortController();
    setError('');
    nativePost('models',{},controller.signal).then(res=>res.json()).then(data=>{
      if (!controller.signal.aborted) setModels(data.models);
    }).catch(e=>{if (!controller.signal.aborted) {setModels([]);setError(e.message);}});
    return ()=>controller.abort();
  },[legacy,version]);
  function toggle() {localStorage.setItem(MODE,legacy?'0':'1');setLegacy(!legacy);}
  function setModel(value) {localStorage.setItem(MODEL,value);select(value);}
  async function pick() {
    try {
      const path=window.wonderfulWindow?.pickDirectory ? await window.wonderfulWindow.pickDirectory() :
        await fetch(LOCAL_PROXY_URL+'/pick-directory',{method:'POST'}).then(res=>res.json()).then(data=>{
          if(data.error)throw new Error(data.error);return data.path;
        });
      if (path) {
        const next={...folders,[canvasId]:path};
        localStorage.setItem(WORKSPACES,JSON.stringify(next));setFolders(next);
      }
    } catch(e) {notify(e.message);}
  }
  function ready() {
    if (!workspace) {notify(tr('请选择工作区','Select a workspace'));return false;}
    if (!models.some(m=>m.value===model)) {notify(error || tr('选择模型','Select model'));return false;}
    return true;
  }
  async function request({title,signal,onEvent,...input}) {
    const requestId=crypto.randomUUID();
    try {
      const response=await nativePost('turn',{...input,model,workspace},signal);
      return await readNativeTurn(response.body,event=>{
        if (event.type==='approval') setApprovals(list=>[...list,{...event,requestId,title}]);
        else if (event.type==='resolved') setApprovals(list=>list.filter(a=>a.ticket!==event.ticket));
        else onEvent?.(event);
      });
    } finally {
      setApprovals(list=>list.filter(a=>a.requestId!==requestId));
    }
  }
  async function send(id,text,attachments=[],{retry=false}={}) {
    if (generationRef.current.has(id) || !ready()) return;
    const card=currentNodes().find(n=>n.id===id);
    if (!card) return;
    const point=nativeRequestPoint(card,retry);
    const retryFrom=point.head || point.base;
    const {base=null,head=null}=card.codex||{};
    const controller=new AbortController();
    generationRef.current.set(id,controller);
    const change=fn=>updateTaskNode(canvasId,id,fn);
    const label=models.find(m=>m.value===model)?.label||model;
    const messages=new Map();
    let timer;
    const output=()=>[...messages.values()].join('\n\n');
    change(n=>({...archiveAnswer(n),model:label,modelValue:'codex:'+model,content:'',prompt:text,attachments,
      status:'thinking',generationPhase:'Codex CLI',error:null,thinking:'',codex:{base,head,retryFrom,model,workspace}}));
    try {
      const result=await request({text,attachments,...point,title:card.title,signal:controller.signal,onEvent:event=>{
        if (event.type==='delta') {
          messages.set(event.id,(messages.get(event.id)||'')+event.text);
          if (!timer) timer=setTimeout(()=>{
            timer=null;
            const content=output();
            change(n=>({...n,status:'streaming',content,generationPhase:'Codex CLI'}));
          },40);
        } else if (event.type==='tool') change(n=>({...n,generationPhase:'Codex · '+event.name}));
      }});
      change(n=>({...n,content:result.text,status:'done',generationPhase:null,codex:{base,head:result.head,retryFrom,model:result.model,workspace:result.workspace}}));
    } catch(e) {
      const stopped=controller.signal.aborted;
      const message=stopped?tr('生成已由你停止。','Generation stopped by you.'):'Codex CLI · '+e.message;
      change(n=>({...n,content:output()||message,generationPhase:null,status:stopped?'stopped':'failed',error:stopped?null:message}));
    } finally {
      clearTimeout(timer);
      generationRef.current.delete(id);
    }
  }
  async function respond(ticket,accept) {
    try {await nativePost('approval',{ticket,accept});} catch(e){notify(e.message);}
  }
  return {legacy,toggle,models,model,setModel,workspace,pick,ready,send,request,error,refresh:()=>reload(v=>v+1),approval:approvals[0],respond};
}

export function NativeControls({chat,tr,onToggle}) {
  if (PUBLIC_WEB) return null;
  const {legacy,model,models,workspace,error}=chat;
  return <div className="native-controls">
    <button type="button" role="switch" aria-checked={legacy} className="native-mode" onClick={onToggle}>
      <i/>{tr('旧模式','Legacy mode')}
    </button>
    {!legacy && <>
      <select aria-label="Codex CLI" value={model} title={model} onChange={e=>chat.setModel(e.target.value)}>
        {!models.some(m=>m.value===model) && <option value={model} disabled>{error?'⚠ Codex CLI':models.length?tr('选择模型','Select model'):'Codex CLI…'}</option>}
        {models.map(m=><option key={m.value} value={m.value} title={m.value}>{m.label}</option>)}
      </select>
      <button type="button" onClick={chat.refresh} aria-label={tr('刷新','Refresh')} title={error || tr('刷新','Refresh')}>↻</button>
      <button className="native-folder" type="button" title={workspace||tr('请选择工作区','Select a workspace')} onClick={chat.pick}>
        <span aria-hidden="true">▱ </span>{workspace?.split(/[\\/]/).filter(Boolean).at(-1)||tr('请选择工作区','Select a workspace')}
      </button>
      {error && <div role="alert" className="native-error">{error}</div>}
    </>}
  </div>;
}

export function NativeApproval({chat,tr}) {
  const a=chat.approval;
  if(!a)return null;
  return <section role="alertdialog" className="native-approval" aria-label="Codex CLI">
    <strong>Codex CLI · {tr('等待授权','Awaiting approval')}</strong>
    <p>{a.title} · {a.cwd}</p><p>{a.reason}</p><pre>{a.detail}</pre>
    <button onClick={()=>chat.respond(a.ticket,false)}>{tr('拒绝','Deny')}</button>
    <button onClick={()=>chat.respond(a.ticket,true)}>{tr('仅允许一次','Allow once')}</button>
  </section>;
}
