import test from 'node:test';import assert from 'node:assert/strict';import {normalizeWdf,remapNodes} from './document.mjs';import {NodeHistory} from './history.mjs';import {createDiagramNode,deleteDiagramNodes,diagramPositionForArrow,proportionalDiagramSize,resizeDiagramNode} from './diagram.mjs';
const n=(id,extra={})=>({id,type:'thought',title:id,content:id,x:0,y:0,...extra});
const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 400"><path d="M0 0h1600v400H0z"/></svg>';
test('both existing WDF formats and empty canvases round trip',()=>{for(const format of ['wonderful-wdf','branchspace-wdf'])assert.deepEqual(normalizeWdf({format,nodes:[]}).nodes,[]);});
test('invalid fields normalized; duplicate ids and invalid geometry rejected',()=>{assert.equal(normalizeWdf({format:'branchspace-wdf',nodes:[{id:'x',x:0,y:0}]}).nodes[0].content,'');assert.throws(()=>normalizeWdf({format:'branchspace-wdf',nodes:[n('a'),n('a')]}));assert.throws(()=>normalizeWdf({format:'branchspace-wdf',nodes:[n('a',{x:Infinity})]}));});
test('parent cycles rejected before applying state; dangling edges removed',()=>{assert.throws(()=>normalizeWdf({format:'branchspace-wdf',nodes:[n('a',{parentId:'b'}),n('b',{parentId:'a'})]}),/Cyclic/);const result=normalizeWdf({format:'branchspace-wdf',nodes:[n('a',{parentId:'missing',links:['missing'],relations:[{targetId:'missing'}]})]});assert.equal(result.nodes[0].parentId,null);assert.equal(result.nodes[0].links.length,0);});
test('all link formats point to copied cards and external links are excluded',()=>{const result=remapNodes([n('a',{links:['b','external'],relations:[{targetId:'b'}]}),n('b',{parentId:'a'})],new Map([['a','copy-a'],['b','copy-b']]));assert.deepEqual(result[0].links,['copy-b']);assert.equal(result[0].relations[0].targetId,'copy-b');assert.equal(result[1].parentId,'copy-a');});
test('move undo does not discard background generated content; redo works',()=>{const h=new NodeHistory(),before=[n('a')],after=[n('a',{x:30})];h.record(before,after);const streamed=[{...after[0],content:'new tokens'}];const reverted=h.undo(streamed);assert.equal(reverted[0].x,0);assert.equal(reverted[0].content,'new tokens');assert.equal(h.redo(reverted)[0].x,30);});
test('edit, link and delete undo in order rather than replacing later user relations',()=>{const h=new NodeHistory();let a=[n('a'),n('b')],b=[a[0]];h.record(a,b);let c=[{...b[0],relations:[{targetId:'c'}]}];h.record(b,c);let restored=h.undo(c);assert.equal(restored.length,1);assert.equal(restored[0].relations,undefined);restored=h.undo(restored);assert.equal(restored.length,2);});
test('drag groups multiple updates in one undo; canceled creation leaves no history',()=>{const h=new NodeHistory(),before=[n('a')];h.begin(before);h.record(before,[n('a',{x:5})]);h.record([n('a',{x:5})],[n('a',{x:9})]);h.end([n('a',{x:9})]);assert.equal(h.past.length,1);assert.equal(h.undo([n('a',{x:9})])[0].x,0);h.begin(before);h.end(before);assert.equal(h.past.length,0);});
test('new user edit after undo clears redo; history bounded',()=>{const h=new NodeHistory(2);let current=[n('a')];for(let x=1;x<=3;x++){let next=[n('a',{x})];h.record(current,next);current=next;}assert.equal(h.past.length,2);const old=h.undo(current);h.record(old,[{...old[0],title:'edit'}]);assert.equal(h.future.length,0);});

test('streaming during an open drag group is not captured in move undo',()=>{const h=new NodeHistory(),before=[n('a')],moved=[n('a',{x:12})];h.begin(before);h.record(before,moved);const streamed=[{...moved[0],content:'streamed during drag'}];h.end(streamed);const undone=h.undo(streamed);assert.equal(undone[0].x,0);assert.equal(undone[0].content,'streamed during drag');});
test('saved context compactions survive WDF normalization and malformed entries are rejected',()=>{const compaction={sourceHash:'abc',modelKey:'model',modelValue:'cloud:model',text:'Summary',createdAt:'2026-12-22T00:00:00.000Z'};const result=normalizeWdf({format:'branchspace-wdf',nodes:[n('a',{contextCompactions:[compaction]})]});assert.deepEqual(result.nodes[0].contextCompactions,[compaction]);assert.throws(()=>normalizeWdf({format:'branchspace-wdf',nodes:[n('a',{contextCompactions:[{text:'bad'}]})]}),/Invalid context compaction/);});

test('diagram nodes preserve rendered SVG, source kind and bounded canvas size across WDF normalization',()=>{
  const diagram=createDiagramNode({id:'wide',diagramSvg:svg,diagramSource:'mermaid',x:40,y:70,width:9000,height:20});
  const restored=normalizeWdf({format:'branchspace-wdf',nodes:[diagram]}).nodes[0];
  assert.equal(restored.type,'diagram');assert.equal(restored.diagramSvg,svg);assert.equal(restored.diagramSource,'mermaid');
  assert.equal(restored.manualWidth,4800);assert.equal(restored.manualHeight,120);assert.equal(restored.x,40);assert.equal(restored.y,70);
  assert.throws(()=>normalizeWdf({format:'branchspace-wdf',nodes:[n('bad',{type:'diagram',diagramSvg:'<svg/>',diagramSource:'image'})]}),/diagram source/);
  assert.throws(()=>normalizeWdf({format:'branchspace-wdf',nodes:[n('bad',{type:'diagram',diagramSvg:'not svg'})]}),/diagram SVG/);
});

test('diagram resizing and deletion participate in node history without changing unrelated nodes',()=>{
  const original=[n('card'),createDiagramNode({id:'diagram',diagramSvg:svg,x:10,y:20})];
  const resized=original.map(node=>node.id==='diagram'?resizeDiagramNode(node,{x:30,y:40,width:720,height:360}):node);
  assert.equal(resized[1].manualWidth,720);assert.equal(resized[1].manualHeight,360);
  const history=new NodeHistory();history.record(original,resized);
  const deleted=deleteDiagramNodes(resized,'diagram');history.record(resized,deleted);
  const undone=history.undo(deleted);assert.equal(undone.find(node=>node.id==='diagram').manualWidth,720);
  const restored=history.undo(undone);assert.equal(restored.find(node=>node.id==='diagram').manualWidth,640);
  const redone=history.redo(restored);assert.equal(redone.find(node=>node.id==='diagram').manualHeight,360);
  assert.deepEqual(deleteDiagramNodes(redone,'card'),redone);
  assert.equal(history.redo(redone).length,1);
});

test('diagram resizing preserves aspect ratio within supported bounds',()=>{
  assert.deepEqual(proportionalDiagramSize({width:640,height:400},64,0),{width:704,height:440});
  assert.deepEqual(proportionalDiagramSize({width:640,height:400},-900,-900),{width:192,height:120});
  assert.deepEqual(proportionalDiagramSize({width:640,height:400},9000,9000),{width:4800,height:3000});
});

test('diagram keyboard movement supports all four arrows and ignores unrelated keys',()=>{
  const node=createDiagramNode({id:'diagram',diagramSvg:svg,x:50,y:60});
  assert.deepEqual(diagramPositionForArrow(node,'ArrowLeft'),{x:40,y:60});
  assert.deepEqual(diagramPositionForArrow(node,'ArrowRight',20),{x:70,y:60});
  assert.deepEqual(diagramPositionForArrow(node,'ArrowUp'),{x:50,y:50});
  assert.deepEqual(diagramPositionForArrow(node,'ArrowDown'),{x:50,y:70});
  assert.equal(diagramPositionForArrow(node,'Enter'),null);
});
