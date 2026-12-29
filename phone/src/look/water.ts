// 每个窗口只 mountWater 一次。update 传 CSS 像素坐标或元素，动画期间自动重读框，卸载时 destroy。
import { look, pool, waters, glass, canRefract, type Hue } from './source';
import { shader } from './shader';
import { bend, wave } from './optics';
export type Frame = HTMLElement | {
  x: number;
  y: number;
  width: number;
  height: number;
  radius?: number;
};
type Point = {
  x: number;
  y: number;
};
type Scene = {
  hue: Hue;
  night: boolean;
  surface: number;
  quiet: Frame[];
  panes: Frame[];
  lamp: Point & {
    k: number;
  };
  fishAlpha: number;
  fish: string[];
  fin: number;
  shift: number;
  busy: number;
  powerSave: boolean;
  glows: (Point & {
    color: string;
    r: number;
    k: number;
  })[];
};
const rgb = (s: string) => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16) / 255);
export const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const solid = matchMedia('(prefers-reduced-transparency: reduce)');
function rect(f: Frame) { return f instanceof HTMLElement ? f.getBoundingClientRect() : f; }
function radius(f: Frame) { return f instanceof HTMLElement ? parseFloat(getComputedStyle(f).borderTopLeftRadius) || 0 : f.radius ?? 0; }
function renderer(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: true });
  if (!context)
    return;
  const g = context;
  const program = g.createProgram()!;
  for (const [type, code] of [[g.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'], [g.FRAGMENT_SHADER, shader]] as const) {
    const stage = g.createShader(type)!;
    g.shaderSource(stage, code.replace(/\/\/[^\n]*/g, ''));
    g.compileShader(stage);
    if (!g.getShaderParameter(stage, g.COMPILE_STATUS)) {
      console.warn(g.getShaderInfoLog(stage));
      return;
    }
    g.attachShader(program, stage);
  }
  g.linkProgram(program);
  if (!g.getProgramParameter(program, g.LINK_STATUS)) {
    console.warn(g.getProgramInfoLog(program));
    return;
  }
  g.useProgram(program);
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
  const a = g.getAttribLocation(program, 'a');
  g.vertexAttribPointer(a, 2, g.FLOAT, false, 0, 0);
  g.enableVertexAttribArray(a);
  const loc = new Map<string, WebGLUniformLocation>();
  const u = (key: string) => { if (!loc.has(key))
    loc.set(key, g.getUniformLocation(program, key)!); return loc.get(key)!; };
  const table = new Uint8Array(513 * 4);
  for (let i = 0; i <= 512; i++)
    table[4 * i] = Math.round(bend(i / 512) * 255 / look.refract.depth);
  g.bindTexture(g.TEXTURE_2D, g.createTexture());
  for (const key of [g.TEXTURE_MAG_FILTER, g.TEXTURE_MIN_FILTER])
    g.texParameteri(g.TEXTURE_2D, key, g.NEAREST);
  for (const key of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T])
    g.texParameteri(g.TEXTURE_2D, key, g.CLAMP_TO_EDGE);
  const boxes = new Float32Array(32), radii = new Float32Array(8);
  function frames(key: string, list: Frame[]) {
    boxes.fill(0);
    list.slice(0, 8).forEach((f, i) => {
      const { x, y, width: w, height: h } = rect(f);
      boxes.set([x + w / 2, y + h / 2, w / 2, h / 2], 4 * i);
      if (key === 'box')
        radii[i] = Math.min(w / 2, h / 2, radius(f));
    });
    g.uniform4fv(u(key), boxes);
  }
  const lights = new Float32Array(24), colors = new Float32Array(18);
  function lightsOf(key: string, list: Scene['glows']) {
    for (let i = 0; i < 6; i++) {
      const l = list[i];
      lights.set(l ? [l.x, l.y, l.r, l.k] : [0, 0, 1, 0], 4 * i);
      if (l)
        colors.set(rgb(l.color), 3 * i);
    }
    g.uniform4fv(u(key), lights);
    g.uniform3fv(u(key + 'C'), colors);
  }
  return (s: Scene, t: number, panes: Frame[], rings: Scene['glows']) => {
    const [cw, ch] = look.cell, w = Math.ceil(innerWidth / cw), h = Math.ceil(innerHeight / ch);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      canvas.style.width = w * cw + 'px';
      canvas.style.height = h * ch + 'px';
      g.viewport(0, 0, w, h);
    }
    const { hue, night, lamp } = s, mode = night ? 'night' : 'day', p = look.paint[hue][mode];
    g.uniform2f(u('uGrid'), w, h);
    g.uniform2f(u('uCell'), cw, ch);
    for (const [key, value] of Object.entries({ uNight: +night, uBusy: s.busy, uSky: s.surface, uT: t, offset: s.shift * .25, fin: s.fin, fishAlpha:s.fishAlpha, count: Math.min(5, s.fish.length), plain: +(hue === 'ink') }))
      g.uniform1f(u(key), value);
    g.uniform3f(u('uLamp'), lamp.x, lamp.y, lamp.k);
    g.uniform3fv(u('uBase'), rgb(p.light));
    g.uniform3fv(u('amber'), rgb(p.amber));
    for (const k of ['sky', 'wash'] as const)
      g.uniform3fv(u(k), look[k][hue][mode].flatMap(rgb));
    if (s.fish.length)
      g.uniform3fv(u('fish'), s.fish.slice(0, 5).flatMap(rgb));
    frames('box', panes);
    frames('quiet', s.quiet);
    g.uniform1fv(u('radius'), radii);
    lightsOf('uGlow', s.glows);
    lightsOf('uRing', rings);
    for (let i = 0; i <= 512; i++)
      table[4 * i + 1] = wave(i * 8 - 512, t);
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, 513, 1, 0, g.RGBA, g.UNSIGNED_BYTE, table);
    g.drawArrays(g.TRIANGLES, 0, 3);
  };
}
export function mountWater(host: HTMLElement, native = canRefract) {
  const canvas = document.createElement('canvas'), sea = document.createElement('div');
  sea.className = 'sea';
  sea.append(canvas);
  host.prepend(sea);
  const s: Scene = { hue: 'abyss', night: true, surface: 30, quiet: [], panes: [], fishAlpha: .82, fish: [], fin: -1, busy: 0, lamp: { x: 0, y: 0, k: 0 }, glows: [], shift: 0, powerSave: false };
  const filters = new Map<HTMLElement, ReturnType<typeof glass>>();
  const events = new AbortController(), signal = events.signal;
  let draw = renderer(canvas), last = 0, awake = 0, fast = 0, raf = 0, timer = 0, stopped = false, frames = 0, time = 0;
  let rings: (Scene['glows'][number] & {
    start: number;
  })[] = [];
  function paint() {
    if (stopped || document.hidden || !draw)
      return;
    const now = performance.now();
    if (!reduce.matches && !s.powerSave)
      time = now / 1000;
    last = now;
    rings = rings.filter(r => time - r.start < look.ring.reach / look.ring.speed);
    for (const r of rings) {
      r.r = (time - r.start) * look.ring.speed;
      r.k = .95 * (1 - r.r / look.ring.reach);
    }
    draw(s, time, native || solid.matches ? [] : s.panes, rings);
    frames++;
  }
  /** 每块玻璃现在在哪。画的时候框还在动，就得接着画，停在最后那个真正的位置上才算完。 */
  let spots = '';
  function moved() {
    const now = s.panes.map(p => { const { x, y, width, height } = rect(p); return [x, y, width, height].map(n => Math.round(n * 4)).join(); }).join('|');
    return spots !== (spots = now);
  }
  function cancel() { cancelAnimationFrame(raf); clearTimeout(timer); raf = timer = 0; }
  function loop() {
    raf = 0;
    if (!draw || stopped || document.hidden)
      return;
    const drifting = moved();
    paint();
    // 减弱动态时水不动，但框挪了玻璃还是要跟到位
    if (drifting || (last < fast || rings.length) && !still())
      raf = requestAnimationFrame(loop);
    // 有鱼在游才慢慢接着画，没活时画完就停
    else if (s.fish.length && last < awake && !still())
      timer = window.setTimeout(() => { timer = 0; raf = requestAnimationFrame(loop); }, 56);
  }
  const still = () => reduce.matches || s.powerSave;
  function wake(ms = 450) {
    awake = performance.now() + pool.idleMs;
    fast = performance.now() + ms;
    clearTimeout(timer);
    if (!raf && !stopped && !document.hidden)
      raf = requestAnimationFrame(loop);
  }
  function sync() {
    const thick = !draw || solid.matches;
    sizes.disconnect();
    for (const f of s.panes)
      if (f instanceof HTMLElement) sizes.observe(f);
    canvas.hidden = !draw;
    canvas.style.display = draw ? 'block' : 'none';
    host.classList.toggle('opaque', thick);
    const active = native && !thick ? s.panes.filter((f): f is HTMLElement => f instanceof HTMLElement) : [];
    for (const [el, filter] of filters)
      if (!active.includes(el) && (thick || !el.isConnected || !el.closest('.behind'))) {
        filter.destroy();
        filters.delete(el);
      }
    for (const el of active)
      if (!filters.has(el))
        filters.set(el, glass(el, { ...look.refract, radius: radius(el) }));
    wake();
  }
  function update(changes: Partial<Scene>) {
    Object.assign(s, changes);
    if (changes.fish)
      s.fish = [...new Set(changes.fish)].slice(0, 5);
    if (changes.hue || changes.night !== undefined || changes.surface !== undefined) {
      const { hue, night } = s, mode = night ? 'night' : 'day';
      host.dataset.night = String(night);
      const edge = look.edge[hue][mode].map((color, i) => color + ' ' + (night ? [0, 26, 48, 70, 100] : [0, 30, 55, 100])[i] + '%');
      for (const [k, v] of Object.entries({ ...look.paint[hue][mode], ...Object.fromEntries(Object.entries(waters[hue][mode]).map(([key, value]) => ['w-' + key, value])), edge: 'linear-gradient(155deg,' + edge + ')', surface: s.surface + 'px' }))
        host.style.setProperty(k === 'top' ? '--sky-top' : '--' + k, v);
    }
    if (changes.panes)
      sync();
    else
      wake();
  }
  const motion = () => wake(500);
  const visibility = () => { if (document.hidden)
    cancel();
  else
    wake(); };
  document.addEventListener('visibilitychange', visibility, { signal });
  for (const n of ['resize', 'scroll', 'transitionrun', 'animationstart', 'transitionend', 'transitioncancel', 'animationend', 'animationcancel'])
    window.addEventListener(n, motion, { capture: true, signal });
  // 字换了、键盘收了，框自己长高挪位也算
  const sizes = new ResizeObserver(motion);
  visualViewport?.addEventListener('resize', motion, { signal });
  solid.addEventListener('change', sync, { signal });
  reduce.addEventListener('change', motion, { signal });
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); draw = undefined; sync(); }, { signal });
  canvas.addEventListener('webglcontextrestored', () => { draw = renderer(canvas); sync(); }, { signal });
  update({ hue: s.hue, panes: [] });
  return { canvas, update, wake, paint, get frames() { return frames; }, get scene() { return s; },
    ripple(x: number, y: number, color: string) {
      if (reduce.matches || s.powerSave)
        return;
      rings.push({ x, y, color, start: performance.now() / 1000, r: 0, k: 1 });
      rings = rings.slice(-look.ring.most);
      wake(820);
    }, stop() { stopped = true; cancel(); }, start() { stopped = false; wake(); },
    destroy() { cancel(); events.abort(); sizes.disconnect(); for (const f of filters.values())
      f.destroy(); sea.remove(); host.classList.remove('opaque'); } };
}
