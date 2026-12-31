interface Edge { a:string; b:string; caption:string; dashed:boolean }
export interface Diagram { sequence:boolean; nodes:Map<string,string>; edges:Edge[]; levels:string[][]; decisions:Set<string> }

// 只认短小的有向图。整段匹配，不能跳过未知指令后画出残缺的关系。
export function parse(source:string): Diagram|undefined {
  if (source.length>4000) return;
  const [header,...lines]=source.split(/[;\n]/).map(x=>x.trim()).filter(Boolean);
  const sequence=header==="sequenceDiagram";
  if (!sequence && !/^(?:flowchart|graph) (?:LR|TD|TB)$/.test(header)) return;
  const nodes=new Map<string,string>(),edges:Edge[]=[],decisions=new Set<string>();
  function node(text:string) {
    const m=/^([\p{L}\d_-]+)(?:\[([^\[\]]+)\]|\{([^{}]+)\}|\(([^()]+)\))?$/u.exec(text.trim());
    if (!m) return;
    const id=m[1], label=m[2]||m[3]||m[4];
    if (label && nodes.has(id) && nodes.get(id)!==id && nodes.get(id)!==label) return;
    if (m[3]) decisions.add(id);
    nodes.set(id,label || nodes.get(id) || id);
    return id;
  }
  for (const line of lines) {
    if (sequence) {
      const who=/^participant ([\p{L}\d_-]+)(?: as (.+))?$/u.exec(line);
      if (who) { nodes.set(who[1],who[2]||who[1]); continue; }
      const message=/^([\p{L}\d_]+)\s*(--?>>)\s*([\p{L}\d_]+)\s*:\s*(.+)$/u.exec(line);
      if (!message) return;
      const a=node(message[1]),b=node(message[3]);
      if (!a || !b || a===b) return;
      edges.push({a,b,caption:message[4],dashed:message[2]==="-->>"});
    } else {
      const chain=line.split(/\s*-->\s*/);
      if (chain.length<2) return;
      let a=node(chain[0]);
      for (const step of chain.slice(1)) {
        const caption=/^\|([^|]+)\|\s*/.exec(step);
        const b=node(step.slice(caption?.[0].length??0));
        if (!a || !b || a===b) return;
        edges.push({a,b,caption:caption?.[1]??"",dashed:false});
        a=b;
      }
    }
  }
  if (!edges.length || nodes.size>(sequence?6:12) || edges.length>16) return;
  const levels:string[][]=[];
  if (!sequence) {
    const left=new Set(nodes.keys());
    while (left.size) {
      const layer=[...left].filter(id=>!edges.some(e=>e.b===id && left.has(e.a)));
      if (!layer.length) return;
      levels.push(layer);
      for (const id of layer) left.delete(id);
    }
  }
  return {sequence,nodes,edges,levels,decisions};
}
