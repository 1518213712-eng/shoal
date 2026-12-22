// 聊天记录按显示顺序保存。查重只在较长的活动列表上建索引，淘汰时不持有历史内容。
type Row = { id:string };
type RecordSet = { size:number; entries:Map<string,Row> };
const hot = new WeakMap<Row[], RecordSet>();
const lists:WeakRef<Row[]>[] = [];
function tracked(list:Row[]) {
  let record = hot.get(list);
  if (record && (record.size !== list.length || list.length > 48000)) { hot.delete(list); record = undefined; }
  if (!record && list.length >= 192 && list.length <= 48000) {
    const previous=lists.findIndex(ref=>ref.deref()===list);
    if (previous>=0) lists.splice(previous,1);
    while (lists.length >= 4) {
      const old = lists.shift()?.deref();
      if (old) hot.delete(old);
    }
    const entries = new Map<string,Row>();
    for (const row of list) entries.set(row.id,row);
    record = {size:list.length,entries};
    hot.set(list,record); lists.push(new WeakRef(list));
  }
  return record;
}

export function atId<T extends Row>(list:T[], id:string): T|undefined {
  const tail = list.at(-1);
  if (tail?.id===id) return tail;
  const index = tracked(list);
  return index ? index.entries.get(id) as T|undefined : list.findLast(row=>row.id===id);
}

// 改时间的消息移到队尾。索引保存对象，移动时不用顺次修正后面几千个下标。
export function putRow<T extends Row>(list:T[], row:T, move?: (old:T)=>boolean): T|undefined {
  const old=atId(list,row.id);
  if (!old) list.push(row);
  else {
    const i=list.lastIndexOf(old);
    if (i<0) { hot.delete(list); return putRow(list,row,move); }
    if (move?.(old)) { list.splice(i,1); list.push(row); }
    else list[i]=row;
  }
  const index=hot.get(list);
  if (index) { index.entries.set(row.id,row); index.size=list.length; }
  return old;
}
export function removeRow<T extends Row>(list:T[], id:string): T|undefined {
  const old=atId(list,id);
  if (!old) return;
  const i=list.lastIndexOf(old);
  if (i<0) {hot.delete(list);return removeRow(list,id);}
  list.splice(i,1);
  const index=hot.get(list);
  if (index) {index.entries.delete(id);index.size=list.length;}
  return old;
}
export function forgetRows(list: Row[]) {hot.delete(list);}

