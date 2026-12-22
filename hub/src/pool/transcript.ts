import { forgetRows } from "../../../product/positions";
import type { Item, Step } from "../../../product/contract";

/** 外部会话整段回放时只建立一次索引。完成后交回数组，索引不进入常驻缓存。 */
export class Transcript {
  private positions: Map<string, number>;
  private steps = new WeakMap<Step[], Map<string,number>>();
  constructor(readonly items: Item[]) {
    forgetRows(items);
    this.positions = new Map(items.map((item,i) => [item.id,i]));
  }
  get(id:string) { const i = this.positions.get(id); return i === undefined ? undefined : this.items[i]; }
  item(value:Item) {
    const i = this.positions.get(value.id);
    if (i === undefined) {
      this.positions.set(value.id,this.items.length); this.items.push(value);
    } else if (this.items[i]!.at === value.at) this.items[i] = value;
    else {
      this.items.splice(i,1); this.items.push(value);
      for (let at = i; at < this.items.length; at++) this.positions.set(this.items[at]!.id,at);
    }
  }
  add(id:string,text:string) {
    const it = this.get(id);
    if (it?.t === "say") it.text += text;
  }
  step(id:string, step:Step) {
    const it = this.get(id);
    if (it?.t !== "steps") return;
    let index = this.steps.get(it.list);
    if (!index) {
      forgetRows(it.list);
      index = new Map(it.list.map((s,i) => [s.id,i]));
      this.steps.set(it.list,index);
    }
    const i = index.get(step.id);
    if (i === undefined) {
      index.set(step.id,it.list.length); it.list.push(step);
    } else it.list[i] = step;
  }
}
