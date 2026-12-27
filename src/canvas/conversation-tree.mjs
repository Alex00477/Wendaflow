// The visual parent may change at any time. Only new cards capture the
// parent's last *completed* native turn. Even null is a deliberate snapshot.
export function nativePoint(node) {
  const point = node?.codex?.head ?? node?.codex?.base;
  return point ? {threadId:point.threadId,turnId:point.turnId} : null;
}

export function prepareCards(nodes, previous) {
  const byId = new Map(nodes.map(n=>[n.id,n]));
  const known = previous && new Map(previous.map(n=>[n.id,n]));
  const trunks = new Map(), candidates = new Map(), balance = new Map();
  for (const n of nodes) {
    const parent = byId.get(n.parentId);
    if (!parent || parent === n) continue;
    // A moved subtree must not displace an existing continuation, even when
    // the moved node occurs earlier in document order.
    const original=known?.get(n.id);
    if (n.edgeKind === 'trunk' && (!trunks.has(parent.id) ||
        (original?.edgeKind==='trunk' && original.parentId===parent.id))) trunks.set(parent.id,n.id);
    if (!n.edgeKind && n.type === 'conversation') {
      const old = candidates.get(parent.id);
      if (!old || Math.abs(n.y-parent.y) < Math.abs(old.y-parent.y)) candidates.set(parent.id,n);
    }
  }
  for (const [id,child] of candidates) if (!trunks.has(id)) trunks.set(id,child.id);
  for (const n of nodes) if (trunks.get(n.parentId)!==n.id && [-1,1].includes(n.branchSide)) {
    balance.set(n.parentId,(balance.get(n.parentId)||0)+n.branchSide);
  }
  let changed = false;
  const next = nodes.map(n=>{
    let card=n;
    function set(key,value) {
      if (card[key] === value) return;
      if (card === n) card={...n};
      if (value === undefined) delete card[key]; else card[key]=value;
      changed=true;
    }
    const parent=byId.get(n.parentId);
    if (n.type === 'conversation') {
      if (!['understood','unknown','later'].includes(n.understanding)) set('understanding','unknown');
      if (n.previousAnswers != null) {
        const valid=a=>a && typeof a.content==='string' && (a.prompt==null || typeof a.prompt==='string');
        if (!Array.isArray(n.previousAnswers)) set('previousAnswers',undefined);
        else if (!n.previousAnswers.every(valid)) set('previousAnswers',n.previousAnswers.filter(valid));
      }
      if (known && !known.has(n.id) && !n.codex) set('codex',{base:nativePoint(parent)});
    } else set('understanding',undefined);
    if (!parent || parent === n) {
      set('edgeKind',undefined);set('branchSide',undefined);
    } else if (n.edgeKind || n.type === 'conversation' || parent.type === 'conversation' || trunks.has(parent.id)) {
      const main=trunks.get(parent.id) === n.id;
      set('edgeKind',main?'trunk':'branch');
      if (main) set('branchSide',undefined);
      else if (![-1,1].includes(n.branchSide)) {
        const weight=balance.get(parent.id)||0;
        const side=weight>0?-1:1;
        balance.set(parent.id,weight+side);
        set('branchSide',side);
      }
    }
    return card;
  });
  return changed ? next : nodes;
}

export function edgeWidth(depth) {return 2.6+3.4/(1+depth*0.42);}

// Compute upper and lower extents separately. Reserve the entire horizontal
// continuation first, then stack the side subtrees outside its occupied band.
// Iterative walks keep very long conversations off the JS call stack.
export function alignTree(nodes, sizeOf, {tidy=false,gap=36}={}) {
  if (!nodes.some(n=>n.edgeKind)) return nodes;
  const byId=new Map(nodes.map(n=>[n.id,n])), kids=new Map(), order=[], seen=new Set();
  for (const n of nodes) if (n.edgeKind && byId.has(n.parentId)) {
    if (!kids.has(n.parentId)) kids.set(n.parentId,[]);
    kids.get(n.parentId).push(n);
  }
  const roots=nodes.filter(n=>kids.has(n.id) && (!n.edgeKind || !byId.has(n.parentId)));
  const stack=[...roots];
  while(stack.length) {
    const n=stack.pop();if (seen.has(n.id)) continue;
    seen.add(n.id);order.push(n);
    for (const child of kids.get(n.id)||[]) stack.push(child);
  }
  const bands=new Map(), offsets=new Map();
  for (let i=order.length-1;i>=0;i--) {
    const n=order[i], size=sizeOf(n), children=kids.get(n.id)||[];
    const main=children.find(child=>child.edgeKind==='trunk');
    const band={height:size.height,width:size.width,up:size.height/2,down:size.height/2};
    if (main) {
      const trunk=bands.get(main.id);
      band.up=Math.max(band.up,trunk.up);band.down=Math.max(band.down,trunk.down);
    }
    for (const child of children) {
      if (child===main) continue;
      const other=bands.get(child.id), above=child.branchSide===-1;
      const min=above ? band.up+gap+other.down : band.down+gap+other.up;
      const distance=Math.max(min,tidy?0:Number(child.branchDistance)||0);
      offsets.set(child.id,above?-distance:distance);
      if (above) band.up=distance+other.up;else band.down=distance+other.down;
    }
    bands.set(n.id,band);
  }
  const placed=new Map();
  for (const n of order) {
    const parent=placed.get(n.id)||n, size=bands.get(n.id);
    for (const child of kids.get(n.id)||[]) {
      const x=Math.max(parent.x+size.width+96,child.x);
      const y=parent.y+(size.height-bands.get(child.id).height)/2+(offsets.get(child.id)||0);
      if (x!==child.x || Math.abs(y-child.y)>.001 || (tidy && child.branchDistance)) {
        const next={...child,x,y};if(tidy)delete next.branchDistance;
        placed.set(child.id,next);
      }
    }
  }
  const aligned=placed.size ? nodes.map(n=>placed.get(n.id)||n) : nodes;
  return tidy ? stackTrees(aligned,sizeOf) : aligned;
}

// The initial tidy layout also contains standalone thoughts and diagrams. A
// one-sided branch can extend beyond that layout's original vertical range.
function stackTrees(nodes,sizeOf) {
  const children=new Map(nodes.map(n=>[n.id,[]]));
  const roots=[];
  for (const n of nodes) {
    const siblings=children.get(n.parentId);
    if (siblings) siblings.push(n);else roots.push(n);
  }
  const offsets=new Map();
  let bottom=-Infinity;
  for (const root of roots.sort((a,b)=>a.y-b.y)) {
    let min=Infinity,max=-Infinity;
    const tree=[root];
    for (const n of tree) {
      min=Math.min(min,n.y);max=Math.max(max,n.y+sizeOf(n).height);
      for(const child of children.get(n.id)) tree.push(child);
    }
    const dy=Math.max(0,bottom+72-min);
    if (dy) for (const n of tree) offsets.set(n.id,dy);
    bottom=max+dy;
  }
  return offsets.size ? nodes.map(n=>offsets.has(n.id)?{...n,y:n.y+offsets.get(n.id)}:n) : nodes;
}

export function dragTrunks(ids,graph) {
  const moving=new Set(ids);
  for (const id of moving) {
    const n=graph.byId.get(id);
    if (n?.edgeKind==='trunk') moving.add(n.parentId);
    for (const child of graph.children.get(id)||[]) if (graph.byId.get(child).edgeKind==='trunk') moving.add(child);
  }
  return [...moving];
}
