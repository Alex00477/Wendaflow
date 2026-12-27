import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {PUBLIC_WEB} from '../localProxy.js';
import {nativePost,readNativeTurn,archiveAnswer,nativeRequestPoint,nativeEffort,nativeEffortChoice,directoryRequest} from '../agents/native-chat.mjs';
import './native-chat.css';

const MODE='wendaflow-legacy-mode', MODEL='wendaflow-codex-model', WORKSPACES='wendaflow-codex-folders';
const EFFORTS='wendaflow-codex-efforts';

function preferences(key) {
  try {return JSON.parse(localStorage.getItem(key))||{};} catch {return {};}
}

export function useNativeChat({canvasId,generationRef,updateTaskNode,currentNodes,notify,tr}) {
  const [legacy,setLegacy]=useState(()=>PUBLIC_WEB || localStorage.getItem(MODE)==='1');
  const [models,setModels]=useState([]);
  const [selected,select]=useState(()=>localStorage.getItem(MODEL)||'');
  const [folders,setFolders]=useState(()=>preferences(WORKSPACES));
  const [efforts,setEfforts]=useState(()=>preferences(EFFORTS));
  const [oldService,setOldService]=useState(false);
  const [error,setError]=useState('');
  const [version,reload]=useState(0);
  const [approvals,setApprovals]=useState([]);
  const model=selected || (models.find(m=>m.isDefault)||models[0])?.value || '';
  const workspace=folders[canvasId]||'';
  const currentModel=models.find(m=>m.value===model);
  const effort=nativeEffort(currentModel,efforts);
  const effortChoice=nativeEffortChoice(currentModel,efforts);
  useEffect(()=>{
    if (legacy) return;
    const controller=new AbortController();
    setError('');
    setOldService(false);
    nativePost('models',{},controller.signal).then(res=>res.json()).then(data=>{
      if (controller.signal.aborted) return;
      if (!Array.isArray(data.models)) throw new Error('Invalid Codex CLI model list.');
      setModels(data.models);
      setOldService(data.optionalWorkspace!==true && !data.models.some(m=>m.supportedReasoningEfforts));
    }).catch(e=>{if (!controller.signal.aborted) {setModels([]);setError(e.message);}});
    return ()=>controller.abort();
  },[legacy,version]);
  function toggle() {localStorage.setItem(MODE,legacy?'0':'1');setLegacy(!legacy);}
  function setModel(value) {localStorage.setItem(MODEL,value);select(value);}
  function setWorkspace(path) {
    const next={...folders,[canvasId]:path};
    if (!path) delete next[canvasId];
    localStorage.setItem(WORKSPACES,JSON.stringify(next));setFolders(next);
  }
  function setEffort(value) {
    const next={...efforts};
    if (value==='__default__') delete next[model]; else next[model]=value;
    localStorage.setItem(EFFORTS,JSON.stringify(next));setEfforts(next);
  }
  function ready() {
    if (!currentModel) {notify(error || tr('选择模型','Select model'));return false;}
    return true;
  }
  async function request({title,signal,onEvent,...input}) {
    const requestId=crypto.randomUUID();
    try {
      const response=await nativePost('turn',{...input,model,workspace,effort},signal);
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
      status:'thinking',generationPhase:'Codex CLI',error:null,thinking:'',codex:{base,head,retryFrom,model,workspace,effort}}));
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
      change(n=>({...n,content:result.text,status:'done',generationPhase:null,codex:{base,head:result.head,retryFrom,model:result.model,workspace:result.workspace,effort:result.effort ?? effort}}));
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
  return {legacy,toggle,models,model,setModel,currentModel,effort,effortChoice,setEffort,canvasId,workspace,setWorkspace,ready,send,request,error,oldService,refresh:()=>reload(v=>v+1),approval:approvals[0],respond};
}

function WorkspacePicker({chat,tr}) {
  const dialog=useRef(null);
  const pending=useRef(null);
  const [draft,setDraft]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const label=tr('工作区（可选）','Workspace (optional)');
  const {workspace}=chat;
  useEffect(()=>()=>pending.current?.abort(),[]);
  function close() {
    pending.current?.abort();setBusy(false);
    dialog.current.close();
  }
  function apply(path) {chat.setWorkspace(path);close();}
  async function choose(browse) {
    const controller=new AbortController();
    pending.current=controller;
    const {signal}=controller;
    setError('');setBusy(browse?'picker':'path');
    try {
      if (!browse && !draft.trim()) return apply('');
      const path=browse && typeof window.wonderfulWindow?.pickDirectory==='function'
        ? await window.wonderfulWindow.pickDirectory()
        : await directoryRequest(browse?'pick-directory':'resolve-directory',draft.trim(),signal);
      if (!signal.aborted && path) apply(path);
    } catch(e) {
      if (!signal.aborted) setError(e.message);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  return <>
    <button className="native-folder" type="button" title={workspace||label} aria-haspopup="dialog" onClick={()=>{
      setDraft(workspace);setError('');dialog.current.showModal();
    }}>
      <span aria-hidden="true">▱ </span>{workspace.split(/[\\/]/).filter(Boolean).at(-1)||workspace||label}
    </button>
    {createPortal(<dialog ref={dialog} className="native-workspace" aria-label={label} onCancel={close} onKeyDown={e=>e.stopPropagation()}>
      <form onSubmit={e=>{e.preventDefault();if(!busy)void choose(false);}}>
        <strong>{label}</strong>
        {busy==='picker' && <div className="native-workspace-wait" role="status">{tr('目录窗口可能在浏览器后方。选择文件夹或取消后，此提示会消失。','The folder window may be behind your browser. This message disappears after you choose a folder or cancel.')}</div>}
        <input aria-label={tr('工作目录路径','Working directory path')} placeholder={tr('或输入文件夹路径，按回车确认','Or type a folder path and press Enter')}
          value={draft} onChange={e=>{setError('');setDraft(e.target.value);}} disabled={!!busy}/>
        {error && <div className="native-error" role="alert">{error}</div>}
        <div className="native-workspace-actions">
          <button type="button" disabled={!!busy} onClick={()=>choose(true)}>{busy?tr('加载中…','Loading…'):tr('选择文件夹…','Choose folder…')}</button>
          <button type="button" disabled={!workspace} onClick={()=>apply('')}>{tr('清空','Clear')}</button>
          <button type="button" onClick={close}>{tr('取消','Cancel')}</button>
          <button type="submit" disabled={!!busy}>{tr('应用','Apply')}</button>
        </div>
      </form>
    </dialog>,document.body)}
  </>;
}

export function NativeControls({chat,tr,onToggle}) {
  if (PUBLIC_WEB) return null;
  const {legacy,model,models,currentModel,error}=chat;
  const levels=currentModel?.supportedReasoningEfforts || [];
  const labels={none:tr('无','None'),minimal:tr('最低','Minimal'),low:tr('低','Low'),medium:tr('中','Medium'),
    high:tr('高','High'),xhigh:tr('极高','XHigh'),max:tr('最大','Max'),ultra:tr('超高','Ultra'),persistent:tr('持续','Persistent')};
  return <div className="native-controls">
    <button type="button" role="switch" aria-checked={legacy} className="native-mode" onClick={onToggle}>
      <i/>{tr('旧模式','Legacy mode')}
    </button>
    {!legacy && <>
      <select aria-label="Codex CLI" value={model} title={model} onChange={e=>chat.setModel(e.target.value)}>
        {!models.some(m=>m.value===model) && <option value={model} disabled>{error?'⚠ Codex CLI':models.length?tr('选择模型','Select model'):'Codex CLI…'}</option>}
        {models.map(m=><option key={m.value} value={m.value} title={m.value}>{m.label}</option>)}
      </select>
      {levels.length>0 && <select className="native-effort" aria-label={tr('推理强度','Reasoning effort')} title={tr('推理强度','Reasoning effort')}
        value={chat.effortChoice} onChange={e=>chat.setEffort(e.target.value)}>
        <option value="__default__">{tr('默认','Default')}{currentModel.defaultReasoningEffort?` · ${labels[currentModel.defaultReasoningEffort]||currentModel.defaultReasoningEffort}`:''}</option>
        {levels.map(level=><option key={level} value={level} title={level}>
          {labels[level] || level}{level===currentModel.defaultReasoningEffort?' · '+tr('默认','Default'):''}
        </option>)}
      </select>}
      <button type="button" onClick={chat.refresh} aria-label={tr('刷新','Refresh')} title={error || tr('刷新','Refresh')}>↻</button>
      <WorkspacePicker key={chat.canvasId} chat={chat} tr={tr}/>
      {(error || chat.oldService) && <div role="alert" className="native-error">{error} {tr('请检查并重启 Wendaflow 本机服务，然后刷新。','Check and restart the local Wendaflow service, then refresh.')}</div>}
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
