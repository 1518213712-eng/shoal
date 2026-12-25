/** ACK 是累计序号。忙时保留最新一张，上一张画完才能推进确认，不能让晚到的回调盖掉新屏幕。 */
export class FrameQueue<T> {
  private current?: { value: T; ack(): void };
  private pending?: { value: T; ack(): void };
  private interrupt?: () => void;
  constructor(private decode: (value: T, current: () => boolean) => Promise<void>, private timeoutMs: number | ((value: T) => number) = 2400) {}

  push(value: T, ack: () => void) {
    this.pending = { value, ack };
    if (!this.current) void this.drain();
  }
  reset() {
    const last = this.pending ?? this.current;
    this.pending = this.current = undefined;
    this.interrupt?.();
    this.interrupt = undefined;
    last?.ack();
  }
  private async drain() {
    while (this.pending) {
      const frame = this.pending;
      this.current = frame;
      this.pending = undefined;
      // 系统挂起图片解码时也要能腾出流控窗口，超时回来的旧图不能覆盖新图。
      const most = typeof this.timeoutMs === "number" ? this.timeoutMs : this.timeoutMs(frame.value);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const stop = new Promise<void>(r => { this.interrupt = r; timer = setTimeout(r, most); });
      try { await Promise.race([this.decode(frame.value, () => frame === this.current), stop]); }
      catch { /* 损坏的 JPEG 不阻塞后续帧。 */ }
      finally { clearTimeout(timer); }
      if (frame !== this.current) return;
      this.interrupt = undefined;
      this.current = undefined;
      frame.ack();
    }
  }
}
