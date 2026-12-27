import test from 'node:test';
import assert from 'node:assert/strict';
import {alignTree,dragTrunks,edgeWidth,nativePoint,prepareCards} from './conversation-tree.mjs';
import {createGraphIndex,updateGraphIndex} from './graph-index.mjs';
import {normalizeWdf,remapNodes} from './document.mjs';
import {connectionPath} from './camera.mjs';
import {tidyLayout} from './tidy-layout.mjs';

const node=(id,parentId,extra={})=>({id,parentId,type:'conversation',x:0,y:100,...extra});
const root=node('root',null,{codex:{base:null,head:{threadId:'parent',turnId:'then'}}});
const tree=[root,node('main','root',{edgeKind:'trunk'}),node('down','root',{edgeKind:'branch'}),
  node('up','root',{edgeKind:'branch'}),node('next','main',{edgeKind:'trunk'}),
  node('deep','down',{edgeKind:'trunk'}),node('off','main',{edgeKind:'branch'})];
const roundTrip=(nodes,collapsedIds=[])=>normalizeWdf(JSON.parse(JSON.stringify({format:'branchspace-wdf',version:1,nodes,collapsedIds})));

test('old WDF cards choose a single stable trunk and only conversations receive a per-card level',()=>{
  const {nodes}=roundTrip([root,node('a','root',{y:400,understanding:'later'}),node('b','root',{understanding:'understood'}),node('c','root',{type:'thought',understanding:'unknown'}),node('d','root',{type:'action'})]);
  assert.deepEqual(nodes.map(n=>n.understanding),['unknown','later','understood',undefined,undefined]);
  assert.deepEqual(nodes.map(n=>n.edgeKind),[undefined,'branch','trunk','branch','branch']);
  assert.deepEqual(roundTrip(nodes).nodes,nodes);
  assert.equal(prepareCards([root,node('new','root')],[root])[1].understanding,'unknown');
});

test('creation snapshots are independent of subsequent sends, edits, reparenting, duplication and restarts',()=>{
  const nodes=prepareCards(tree,[root]);
  const head={threadId:'parent',turnId:'now'};
  const edited=nodes.map(n=>n.id==='root'?{...n,codex:{head},content:'edited'}:n.id==='main'?{...n,parentId:'down'}:n);
  const loaded=roundTrip(prepareCards(edited,nodes)).nodes;
  for (const id of ['main','down','up']) assert.deepEqual(nativePoint(loaded.find(n=>n.id===id)),root.codex.head);
  assert.deepEqual(nativePoint(loaded[0]),head);
  assert.equal(loaded.find(n=>n.id==='deep').edgeKind,'trunk');
  assert.equal(loaded.find(n=>n.id==='main').edgeKind,'branch');
  const [copy]=remapNodes([loaded[0]],new Map([['root','copy']]));
  assert.deepEqual(copy.codex.base,head);assert.equal(copy.codex.head,null);
  assert.equal(nativePoint(roundTrip([root,node('old','root')]).nodes[1]),null);
  const blank=prepareCards([node('p'),node('c','p')],[])[1];
  assert.deepEqual(blank.codex,{base:null});
});

test('collapsing branch edges keeps trunk nodes and their independent folds intact',()=>{
  const {nodes,collapsedIds}=roundTrip(prepareCards(tree),['root','main']);
  const graph=createGraphIndex(nodes);
  assert.equal(graph.branchCount.get('root'),3);
  assert.equal(graph.branchContains('next','root'),false);
  assert.equal(graph.branchContains('deep','root'),true);
  assert.deepEqual(graph.visibleNodes(new Set(collapsedIds)).map(n=>n.id),['root','main','next']);
  assert.deepEqual(graph.visibleNodes(new Set(['root'])).map(n=>n.id),['root','main','next','off']);
  assert.equal(graph.visibleNodes(new Set()).length,7);
  const changed=updateGraphIndex(graph,nodes.map(n=>n.id==='main'?{...n,edgeKind:'branch'}:n));
  assert.equal(changed.visibleNodes(new Set(['root'])).length,1);
});

test('a forked card can have its own single continuation and further forks at any depth',()=>{
  const parent=node('fork-parent','down',{edgeKind:'branch',codex:{base:{threadId:'thread',turnId:'fork-point'}}});
  const branchContinue=node('fork-continue','fork-parent',{edgeKind:'trunk',codex:{base:nativePoint(parent)}});
  const sibling=node('fork-again','fork-parent',{edgeKind:'branch',codex:{base:nativePoint(parent)}});
  const deeper=node('deeper','fork-continue',{edgeKind:'branch',codex:{base:{threadId:'child',turnId:'turn'}}});
  const deeperContinue=node('deeper-continue','deeper',{edgeKind:'trunk',codex:{base:nativePoint(deeper)}});
  const nodes=prepareCards([root,node('down','root',{edgeKind:'branch',codex:{base:root.codex.head}}),parent,branchContinue,sibling,deeper,deeperContinue]);
  const graph=createGraphIndex(nodes);
  assert.deepEqual(nativePoint(nodes.find(n=>n.id==='fork-continue')),nativePoint(parent));
  assert.deepEqual(nativePoint(nodes.find(n=>n.id==='fork-again')),nativePoint(parent));
  assert.deepEqual(nativePoint(nodes.find(n=>n.id==='deeper-continue')),nativePoint(deeper));
  assert.equal(nodes.filter(n=>n.parentId==='fork-parent'&&n.edgeKind==='trunk').length,1);
  assert.equal(nodes.filter(n=>n.parentId==='deeper'&&n.edgeKind==='trunk').length,1);
  assert.deepEqual(graph.visibleNodes(new Set(['fork-parent'])).map(n=>n.id),['root','down','fork-parent','fork-continue','deeper','deeper-continue']);
  assert.equal(graph.branchContains('fork-again','fork-parent'),true);
});

test('auto-arrange, drag and dynamic heights keep center lines straight, with distinct subtree bands',()=>{
  const nodes=prepareCards(tree);
  const sizes=n=>({width:n.id==='main'?420:241,height:n.id==='root'?191:n.id==='deep'?730:118});
  const positions=tidyLayout(nodes,sizes);
  const arranged=alignTree(nodes.map(n=>({...n,...positions.get(n.id)})),sizes,{tidy:true});
  const graph=createGraphIndex(arranged);
  const dragging=dragTrunks(['next'],graph);
  assert.deepEqual(dragging.sort(),['main','next','root']);
  const modified=n=>n.id==='main'?{width:592,height:381}:sizes(n);
  const live=alignTree(arranged.map(n=>dragging.includes(n.id)?{...n,x:n.x+300,y:n.y-12}:n),modified);
  const center=n=>n.y+modified(n).height/2;
  const [r,m,d,u,next,deep,off]=live;
  assert.equal(center(r),center(m));assert.equal(center(m),center(next));
  assert.ok(next.x>m.x+modified(m).width);assert.ok(u.y+modified(u).height<r.y);
  assert.ok(deep.y>off.y+modified(off).height);assert.equal(center(deep),center(d));
  assert.equal(alignTree(live,modified),live);
  const path=connectionPath('parent',r,m,modified(r),modified(m));
  assert.ok(path.includes(' '+center(r)));
  assert.ok(edgeWidth(0)>edgeWidth(3) && edgeWidth(3)>edgeWidth(300) && edgeWidth(300)>2.5);
});

test('arranging mixed roots reserves room for a one-sided branch and skips invalid history entries',()=>{
  const oldRoot=node('old',null,{previousAnswers:[null,{content:'kept'},{content:{}}]});
  const nodes=prepareCards([oldRoot,node('branch','old',{edgeKind:'branch'}),node('single',null,{type:'thought',y:225})]);
  assert.deepEqual(nodes[0].previousAnswers,[{content:'kept'}]);
  const sizes=n=>({width:220,height:n.id==='branch'?500:100});
  const arranged=alignTree(nodes,sizes,{tidy:true});
  assert.ok(arranged[2].y>=arranged[1].y+500+72);
  const [,,replacement]=prepareCards([oldRoot,node('up','old',{edgeKind:'branch',branchSide:-1}),node('new','old',{edgeKind:'branch'})]);
  assert.equal(replacement.branchSide,1);
});
