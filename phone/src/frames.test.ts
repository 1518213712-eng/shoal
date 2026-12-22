import { expect, it, vi } from "vitest";
import { FrameQueue } from "./frames";
const drain=()=>new Promise(resolve=>setTimeout(resolve,0));
it("慢解码仅保留最新待画帧，按真实绘制顺序累计确认",async()=>{
  const painted:number[]=[],acks:number[]=[],done:(()=>void)[]=[];
  const q=new FrameQueue<number>(async(n,current)=>{
    await new Promise<void>(r=>done.push(r));
    if(current()) painted.push(n);
  });
  for(const n of [1,2,3]) q.push(n,()=>acks.push(n));
  expect(acks).toEqual([]);
  done.shift()!(); await drain();
  expect(acks).toEqual([1]);
  done.shift()!(); await drain();
  expect(painted).toEqual([1,3]);expect(acks).toEqual([1,3]);
});
it("切屏后旧回调失效，坏帧也会释放队列",async()=>{
  const painted:number[]=[],acks:number[]=[];
  let finish!:()=>void;
  const q=new FrameQueue<number>(async(n,current)=>{
    if(n===1) await new Promise<void>(r=>finish=r);
    if(n===3) throw Error("bad jpeg");
    if(current()) painted.push(n);
  });
  const push=(n:number)=>q.push(n,()=>acks.push(n));
  push(1);push(2);q.reset();push(3);push(4);finish();await drain();
  expect(acks).toEqual([2,3,4]);expect(painted).toEqual([4]);
});

it("系统挂起解码时放过下一帧，晚到的图不能倒灌",async()=>{
  vi.useFakeTimers();
  try {
    let unblock!:()=>void;
    const drawn:number[]=[],acks:number[]=[];
    const q=new FrameQueue<number>(async(n,current)=>{
      if(n===1)await new Promise<void>(r=>unblock=r);
      if(current())drawn.push(n);
    },1200);
    for(const n of [1,2])q.push(n,()=>acks.push(n));
    await vi.advanceTimersByTimeAsync(1300);
    expect(acks).toEqual([1,2]); expect(drawn).toEqual([2]);
    unblock(); await vi.advanceTimersByTimeAsync(5);
    expect(drawn).toEqual([2]); expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});
