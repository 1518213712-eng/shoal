// 手机网页和电脑之间那条加密通道的位置。网页其余部分照常跑，只有「怎么连」换成问外面要。
import type { ClientCallbacks, ClientSnapshot } from "../../../../phone/src/client";
import type { DeskPush } from "../../../../product/desk";
import { pointer, type LocalInput } from "../../../../phone/src/pointer";

const port = (window.frameElement as HTMLIFrameElement).shoal!.port!;
export class RemoteClient {
  push?: (p: DeskPush) => void;
  /** 没有上次存着的内容要先摆出来。 */
  readonly known = false;
  releaseKeys?: () => void;
  locale?: "zh" | "en";
  private epoch = 0;
  private snap: ClientSnapshot;
  constructor(private readonly on: ClientCallbacks) {
    this.snap = { phase: "connecting", usingDevice: true, mac: "", screen: { dark: false, locked: false, lost: false }, displays: [], display: "", screenW: 0, screenH: 0, link: null, rttMs: null, perms: { screen: true, input: true }, asks: [], talks: [], detail: null, quality: "auto" };
  }
  start() {
    port.join({
      push: p => { if (p.t === "mac") { this.snap = { ...this.snap, screen: { dark: p.dark, locked: !!p.locked, lost: false } }; this.on.onState(this.snap); } this.push?.(p); },
      change: () => {
        const was = this.snap.phase; this.snap = { ...this.snap, pair: undefined, ...port.snap() };
        if (was === "live" && this.snap.phase !== "live") { this.epoch = 0; pointer.begin("", 0, false); this.releaseKeys?.(); this.on.onSwap?.(); }
        this.on.onState(this.snap);
      },
      frame: (jpeg, size) => {
        if (this.snap.phase !== "live") return;
        if (this.snap.screenW !== size.w || this.snap.screenH !== size.h) { this.snap = { ...this.snap, screenW: size.w, screenH: size.h }; this.epoch = 0; this.on.onState(this.snap); }
        if (!this.epoch) pointer.begin(this.snap.display, this.epoch = ++count, true, size);
        this.on.onJpeg(jpeg, () => {}, () => {});
      },
    });
  }
  snapshot() { return this.snap; }
  call = (op: string, arg: unknown) => port.call(op, arg);
  eyes(on: boolean) { port.eyes(on); }
  sendInput(e: LocalInput) { port.input("k" in e && e.k !== "raw" && e.k !== "media" ? pointer.encode(e) as LocalInput : e); }
  answerAsk(id: string, ok: boolean, picks?: string[]) { port.answer(id, ok, picks); }
  selectDisplay() {} fit() {} setQuality(quality: ClientSnapshot["quality"]) { this.snap = { ...this.snap, quality }; this.on.onState(this.snap); }
  watchTalk() {} reconnectNow() { port.call("wake", {}).catch(() => {}); } disconnect() { port.call("leave", {}).catch(() => {}); }
  pair() { this.reconnectNow(); } restore() {}
}
let count = 0;
