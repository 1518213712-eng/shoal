export interface GlassOptions {
  radius: number;      // 圆角 px，和元素自己的 border-radius 一致
  bezel?: number;      // 边缘弯折的宽度 px，默认 22
  depth?: number;      // 最大位移 px，默认 26
  blur?: number;       // 背景模糊 px，默认 3
  saturate?: number;   // 默认 1.5
  cell?: number;       // 折射按多大的格子断开 px，默认 3；0 是完全光滑
  magnify?: number;    // 中间整体放大倍率，默认 1；大于 1 时像放大镜（时间轴上拖动的镜片要用，典型 1.25）
}

export interface Glass {
  set(o: Partial<GlassOptions>): void;
  refresh(): void;
  destroy(): void;
}

interface ResolvedOptions {
  radius: number;
  bezel: number;
  depth: number;
  blur: number;
  saturate: number;
  cell: number;
  magnify: number;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const FALLBACK_FILTER = "blur(16px) saturate(1.6)";
const RESIZE_SETTLE_MS = 100;
const LUT_SIZE = 512;

// 仅 Chromium / Electron 稳定支持在 backdrop-filter 中挂载 SVG url() 滤镜
const isChromium =
  typeof navigator !== "undefined" &&
  /Chrom(?:e|ium)|Electron/i.test(navigator.userAgent);

export const canRefract: boolean =
  typeof window !== "undefined" &&
  typeof document !== "undefined" &&
  typeof CSS !== "undefined" &&
  typeof CSS.supports === "function" &&
  isChromium &&
  (CSS.supports("backdrop-filter", "url(#_)") ||
    CSS.supports("-webkit-backdrop-filter", "url(#_)"));

// 预先检测端序，便于用 Uint32Array 一次性填充和写入像素
const IS_LITTLE_ENDIAN =
  new Uint32Array(new Uint8Array([1, 2, 3, 4]).buffer)[0] === 0x04030201;

function packRGBA(r: number, g: number): number {
  return IS_LITTLE_ENDIAN
    ? (0xff << 24) | (0x80 << 16) | (g << 8) | r
    : (r << 24) | (g << 16) | (0x80 << 8) | 0xff;
}

const NEUTRAL_PIXEL = packRGBA(128, 128);

// 预计算超椭圆（n=3）截面配合斯涅尔定律的折射查找表，避免在像素循环里反复执行三角与幂函数
// n=3 保证在 bezel 内缘（u=1）处一阶和二阶导数同时为零，过渡到中间平面时无可见接缝
const REFRACT_LUT = new Float32Array(LUT_SIZE + 1);
(() => {
  const ior = 1.5;
  const slopeGain = 2.6;
  const maxDeflect = Math.sqrt(ior * ior - 1);
  for (let i = 0; i <= LUT_SIZE; i++) {
    const u = i / LUT_SIZE;
    const t = 1 - u;
    if (t <= 0) {
      REFRACT_LUT[i] = 0;
    } else if (t >= 1) {
      REFRACT_LUT[i] = 1;
    } else {
      const denom = Math.pow(1 - t * t * t, 2 / 3);
      const slope = (t * t) / denom;
      const theta1 = Math.atan(slopeGain * slope);
      const theta2 = Math.asin(Math.sin(theta1) / ior);
      REFRACT_LUT[i] = Math.tan(theta1 - theta2) / maxDeflect;
    }
  }
})();

let sharedSvg: SVGSVGElement | null = null;
let sharedDefs: SVGDefsElement | null = null;
let activeCount = 0;
let nextInstanceId = 1;

// 复用单一离屏画布减少大尺寸重画时的内存分配与 GC 抖动
let scratchCanvas: HTMLCanvasElement | null = null;
let scratchCtx: CanvasRenderingContext2D | null = null;

function acquireDefs(): SVGDefsElement {
  if (!sharedSvg || !sharedDefs || !sharedSvg.isConnected) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("aria-hidden", "true");
    // 不能用 display:none，否则 Chromium 会跳过内部 filter 资源的解析与渲染
    svg.style.cssText =
      "position:fixed;left:-9999px;top:-9999px;width:0;height:0;overflow:hidden;pointer-events:none;";
    const defs = document.createElementNS(SVG_NS, "defs");
    svg.appendChild(defs);
    (document.body ?? document.documentElement).appendChild(svg);
    sharedSvg = svg;
    sharedDefs = defs;
  }
  activeCount += 1;
  return sharedDefs;
}

function releaseDefs(): void {
  activeCount = Math.max(0, activeCount - 1);
  if (activeCount === 0 && sharedSvg) {
    sharedSvg.remove();
    sharedSvg = null;
    sharedDefs = null;
  }
}

function getScratchContext(w: number, h: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  if (!scratchCanvas) {
    scratchCanvas = document.createElement("canvas");
    scratchCtx = scratchCanvas.getContext("2d");
  }
  if (!scratchCtx) {
    throw new Error("无法创建 2D 画布上下文");
  }
  if (scratchCanvas.width !== w) scratchCanvas.width = w;
  if (scratchCanvas.height !== h) scratchCanvas.height = h;
  return { canvas: scratchCanvas, ctx: scratchCtx };
}

function resolveOptions(o: GlassOptions): ResolvedOptions {
  return {
    radius: Number.isFinite(o.radius) ? Math.max(0, o.radius) : 0,
    bezel: o.bezel !== undefined && Number.isFinite(o.bezel) ? Math.max(0, o.bezel) : 22,
    depth: o.depth !== undefined && Number.isFinite(o.depth) ? Math.max(0, o.depth) : 26,
    blur: o.blur !== undefined && Number.isFinite(o.blur) ? Math.max(0, o.blur) : 3,
    saturate: o.saturate !== undefined && Number.isFinite(o.saturate) ? Math.max(0, o.saturate) : 1.5,
    cell: o.cell !== undefined && Number.isFinite(o.cell) ? Math.max(0, o.cell) : 3,
    magnify: o.magnify !== undefined && Number.isFinite(o.magnify) && o.magnify > 0 ? o.magnify : 1,
  };
}

function setBackdrop(el: HTMLElement, value: string): void {
  el.style.backdropFilter = value;
  el.style.setProperty("-webkit-backdrop-filter", value);
}

function buildFilterChain(filterId: string | null, opts: ResolvedOptions): string {
  const parts: string[] = [];
  // 先模糊再位移，这样按 cell 断开的边缘阶梯折射不会被后续模糊糊掉，同时自带防黑边边缘延展
  if (opts.blur > 0) parts.push(`blur(${opts.blur}px)`);
  if (filterId) parts.push(`url(#${filterId})`);
  if (opts.saturate !== 1) parts.push(`saturate(${opts.saturate})`);
  return parts.length > 0 ? parts.join(" ") : "none";
}

function clampByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return v | 0;
}

// 计算圆角矩形边界到内部点的边缘弯折向量（指向元素内部，避免采样越界产生黑边）
function evalBezel(
  px: number,
  py: number,
  bx: number,
  by: number,
  r: number,
  effBezel: number,
  invBezel: number,
  effDepth: number,
  out: Float64Array,
): boolean {
  const ax = px < 0 ? -px : px;
  const ay = py < 0 ? -py : py;
  const qx = ax - bx;
  const qy = ay - by;

  let dist: number;
  let nx: number;
  let ny: number;

  if (qx > 0 && qy > 0) {
    const len = Math.hypot(qx, qy);
    dist = r - len;
    if (dist >= effBezel) return false;
    const inv = len > 1e-6 ? 1 / len : 0;
    nx = (px >= 0 ? -qx : qx) * inv;
    ny = (py >= 0 ? -qy : qy) * inv;
  } else {
    const m = qx > qy ? qx : qy;
    dist = r - m;
    if (dist >= effBezel) return false;
    if (qx > 0) {
      nx = px >= 0 ? -1 : 1;
      ny = 0;
    } else if (qy > 0) {
      nx = 0;
      ny = py >= 0 ? -1 : 1;
    } else {
      // 当 bezel > radius 时在 45° 对角线附近做平滑混合，避免出现斜接棱线
      const diff = qx - qy;
      const t = diff <= -4 ? 0 : diff >= 4 ? 1 : 0.5 + diff * 0.125;
      const s = t * t * (3 - 2 * t);
      const vx = (px >= 0 ? -1 : 1) * s;
      const vy = (py >= 0 ? -1 : 1) * (1 - s);
      const vlen = Math.hypot(vx, vy) || 1;
      nx = vx / vlen;
      ny = vy / vlen;
    }
  }

  // 圆角外侧像素延续边界位移值，防止抗锯齿圆角边缘插值回 128 产生毛边
  const u = dist <= 0 ? 0 : dist * invBezel;
  const mag = REFRACT_LUT[(u * LUT_SIZE + 0.5) | 0] * effDepth;
  out[0] = nx * mag;
  out[1] = ny * mag;
  return true;
}

const scratchVec = new Float64Array(2);

function generateDisplacementMap(
  w: number,
  h: number,
  opts: ResolvedOptions,
): { dataUrl: string; scale: number } {
  const { canvas, ctx } = getScratchContext(w, h);
  const img = ctx.createImageData(w, h);
  const u32 = new Uint32Array(img.data.buffer);

  const halfW = w * 0.5;
  const halfH = h * 0.5;
  const minHalf = Math.min(halfW, halfH);
  const r = Math.min(opts.radius, minHalf);
  const effBezel = Math.min(opts.bezel, minHalf);
  // 窄小状态下（如收起成 120x36 按钮）按比例收敛深度，防止对侧边缘折射互相穿透翻折
  const rawDepth = opts.bezel > 0 ? opts.depth * (effBezel / opts.bezel) : 0;
  const effDepth = Math.min(rawDepth, minHalf * 0.85);
  const hasBezel = effBezel > 0 && effDepth > 0;
  const invBezel = effBezel > 0 ? 1 / effBezel : 0;

  const hasMag = Math.abs(opts.magnify - 1) > 1e-4;
  const magFactor = hasMag ? (opts.magnify - 1) / opts.magnify : 0;
  const maxMag = hasMag ? halfW * Math.abs(magFactor) : 0;
  const maxDisp = (hasBezel ? effDepth : 0) + maxMag;

  if (maxDisp <= 1e-4) {
    u32.fill(NEUTRAL_PIXEL);
    ctx.putImageData(img, 0, 0);
    return { dataUrl: canvas.toDataURL("image/png"), scale: 0 };
  }

  const scale = maxDisp * 2;
  const invScale = 127.5 / maxDisp;
  const bx = halfW - r;
  const by = halfH - r;
  const step = opts.cell > 1 ? Math.round(opts.cell) : 0;

  if (!hasMag) {
    // 无全局放大时中间区域全为 128 不动，先整块填满再只遍历边缘 bezel 条带以压缩耗时
    u32.fill(NEUTRAL_PIXEL);
    if (hasBezel) {
      if (step > 1) {
        const margin = Math.ceil((effBezel + step) / step) * step;
        const rightStart = Math.max(margin, Math.floor((w - margin) / step) * step);
        for (let y0 = 0; y0 < h; y0 += step) {
          const y1 = y0 + step < h ? y0 + step : h;
          const py = (y0 + y1) * 0.5 - halfH;
          const fullRow = y0 < margin || y1 > h - margin;

          if (fullRow) {
            for (let x0 = 0; x0 < w; x0 += step) {
              const x1 = x0 + step < w ? x0 + step : w;
              const px = (x0 + x1) * 0.5 - halfW;
              if (!evalBezel(px, py, bx, by, r, effBezel, invBezel, effDepth, scratchVec)) continue;
              const pixel = packRGBA(
                clampByte(128 + scratchVec[0] * invScale),
                clampByte(128 + scratchVec[1] * invScale),
              );
              for (let y = y0; y < y1; y++) {
                u32.fill(pixel, y * w + x0, y * w + x1);
              }
            }
          } else {
            for (let x0 = 0; x0 < margin && x0 < w; x0 += step) {
              const x1 = x0 + step < w ? x0 + step : w;
              const px = (x0 + x1) * 0.5 - halfW;
              if (!evalBezel(px, py, bx, by, r, effBezel, invBezel, effDepth, scratchVec)) continue;
              const pixel = packRGBA(
                clampByte(128 + scratchVec[0] * invScale),
                clampByte(128 + scratchVec[1] * invScale),
              );
              for (let y = y0; y < y1; y++) {
                u32.fill(pixel, y * w + x0, y * w + x1);
              }
            }
            for (let x0 = rightStart; x0 < w; x0 += step) {
              const x1 = x0 + step < w ? x0 + step : w;
              const px = (x0 + x1) * 0.5 - halfW;
              if (!evalBezel(px, py, bx, by, r, effBezel, invBezel, effDepth, scratchVec)) continue;
              const pixel = packRGBA(
                clampByte(128 + scratchVec[0] * invScale),
                clampByte(128 + scratchVec[1] * invScale),
              );
              for (let y = y0; y < y1; y++) {
                u32.fill(pixel, y * w + x0, y * w + x1);
              }
            }
          }
        }
      } else {
        const margin = Math.min(w, Math.ceil(effBezel) + 1);
        const rightStart = Math.max(margin, w - margin);
        for (let y = 0; y < h; y++) {
          const py = y + 0.5 - halfH;
          const row = y * w;
          const fullRow = y < margin || y >= h - margin;
          if (fullRow) {
            for (let x = 0; x < w; x++) {
              if (!evalBezel(x + 0.5 - halfW, py, bx, by, r, effBezel, invBezel, effDepth, scratchVec)) continue;
              u32[row + x] = packRGBA(
                clampByte(128 + scratchVec[0] * invScale),
                clampByte(128 + scratchVec[1] * invScale),
              );
            }
          } else {
            for (let x = 0; x < margin; x++) {
              if (!evalBezel(x + 0.5 - halfW, py, bx, by, r, effBezel, invBezel, effDepth, scratchVec)) continue;
              u32[row + x] = packRGBA(
                clampByte(128 + scratchVec[0] * invScale),
                clampByte(128 + scratchVec[1] * invScale),
              );
            }
            for (let x = rightStart; x < w; x++) {
              if (!evalBezel(x + 0.5 - halfW, py, bx, by, r, effBezel, invBezel, effDepth, scratchVec)) continue;
              u32[row + x] = packRGBA(
                clampByte(128 + scratchVec[0] * invScale),
                clampByte(128 + scratchVec[1] * invScale),
              );
            }
          }
        }
      }
    }
  } else if (step > 1) {
    // 镜片放大保持内部平滑，只对边缘折射按 cell 离散采样以保留数码格感而不切碎中心放大画面
    for (let y0 = 0; y0 < h; y0 += step) {
      const y1 = y0 + step < h ? y0 + step : h;
      const cellPy = (y0 + y1) * 0.5 - halfH;
      for (let x0 = 0; x0 < w; x0 += step) {
        const x1 = x0 + step < w ? x0 + step : w;
        const cellPx = (x0 + x1) * 0.5 - halfW;
        let bdx = 0;
        let bdy = 0;
        if (hasBezel && evalBezel(cellPx, cellPy, bx, by, r, effBezel, invBezel, effDepth, scratchVec)) {
          bdx = scratchVec[0];
          bdy = scratchVec[1];
        }
        for (let y = y0; y < y1; y++) {
          const row = y * w;
          const my = 0; // 只横向放大：镜片很高，竖着放大会让泳道错位
          const gb = clampByte(128 + (bdy + my) * invScale);
          for (let x = x0; x < x1; x++) {
            const mx = -(x + 0.5 - halfW) * magFactor;
            u32[row + x] = packRGBA(clampByte(128 + (bdx + mx) * invScale), gb);
          }
        }
      }
    }
  } else {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      const py = y + 0.5 - halfH;
      const my = 0;
      for (let x = 0; x < w; x++) {
        const px = x + 0.5 - halfW;
        let dx = -px * magFactor;
        let dy = my;
        if (hasBezel && evalBezel(px, py, bx, by, r, effBezel, invBezel, effDepth, scratchVec)) {
          dx += scratchVec[0];
          dy += scratchVec[1];
        }
        u32[row + x] = packRGBA(
          clampByte(128 + dx * invScale),
          clampByte(128 + dy * invScale),
        );
      }
    }
  }

  ctx.putImageData(img, 0, 0);
  return { dataUrl: canvas.toDataURL("image/png"), scale };
}

function createFilterNode(
  id: string,
  w: number,
  h: number,
  dataUrl: string,
  scale: number,
): { filter: SVGFilterElement; feImage: SVGFEImageElement } {
  const filter = document.createElementNS(SVG_NS, "filter");
  filter.setAttribute("id", id);
  // 固定滤镜区域与元素边界 1:1 对齐，避免 SVG 默认 -10%~110% 区域导致整图偏移
  filter.setAttribute("x", "0");
  filter.setAttribute("y", "0");
  filter.setAttribute("width", "100%");
  filter.setAttribute("height", "100%");
  filter.setAttribute("filterUnits", "objectBoundingBox");
  filter.setAttribute("primitiveUnits", "userSpaceOnUse");
  // 必须使用 sRGB，否则 linearRGB 下 128/255 会变成 ~0.216 造成整体剧烈错位
  filter.setAttribute("color-interpolation-filters", "sRGB");

  const feImage = document.createElementNS(SVG_NS, "feImage");
  feImage.setAttribute("x", "0");
  feImage.setAttribute("y", "0");
  feImage.setAttribute("width", String(w));
  feImage.setAttribute("height", String(h));
  feImage.setAttribute("preserveAspectRatio", "none");
  feImage.setAttribute("result", "dispMap");
  feImage.setAttribute("href", dataUrl);

  const feDisp = document.createElementNS(SVG_NS, "feDisplacementMap");
  feDisp.setAttribute("in", "SourceGraphic");
  feDisp.setAttribute("in2", "dispMap");
  feDisp.setAttribute("scale", String(scale));
  feDisp.setAttribute("xChannelSelector", "R");
  feDisp.setAttribute("yChannelSelector", "G");
  feDisp.setAttribute("color-interpolation-filters", "sRGB");

  filter.appendChild(feImage);
  filter.appendChild(feDisp);
  return { filter, feImage };
}

function decodeDataUrl(dataUrl: string): Promise<void> {
  return new Promise((resolve) => {
    const img = new Image();
    img.src = dataUrl;
    if (typeof img.decode === "function") {
      img.decode().then(resolve, resolve);
    } else {
      img.onload = () => resolve();
      img.onerror = () => resolve();
    }
  });
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

function readBorderBoxSize(el: HTMLElement, entry?: ResizeObserverEntry): [number, number] {
  if (entry?.borderBoxSize && entry.borderBoxSize.length > 0) {
    const box = entry.borderBoxSize[0];
    return [Math.round(box.inlineSize), Math.round(box.blockSize)];
  }
  const rect = el.getBoundingClientRect();
  return [Math.round(el.offsetWidth || rect.width), Math.round(el.offsetHeight || rect.height)];
}

export function glass(el: HTMLElement, o: GlassOptions): Glass {
  if (!canRefract) {
    setBackdrop(el, FALLBACK_FILTER);
    return {
      set() {},
      refresh() {},
      destroy() {
        setBackdrop(el, "");
      },
    };
  }

  const instId = nextInstanceId++;
  const defs = acquireDefs();
  let opts = resolveOptions(o);
  let destroyed = false;
  let gen = 0;
  let resizeTimer: number | null = null;

  let curW = 0;
  let curH = 0;
  let activeFilter: SVGFilterElement | null = null;
  let activeFeImage: SVGFEImageElement | null = null;
  let activeFilterId: string | null = null;

  // 首帧位移图尚未解码时先用纯模糊与饱和度兜底，避免未就绪滤镜引起一帧错位
  setBackdrop(el, buildFilterChain(null, opts));

  const redraw = (w: number, h: number): void => {
    if (destroyed || w < 1 || h < 1) return;
    const myGen = ++gen;
    const snapshot = { ...opts };
    const { dataUrl, scale } = generateDisplacementMap(w, h, snapshot);
    const nextId = `glass-${instId}-${myGen}`;
    const { filter: stagingFilter, feImage: stagingFeImage } = createFilterNode(
      nextId,
      w,
      h,
      dataUrl,
      scale,
    );
    // 用双缓冲新节点预加载，待解码完成后再原子切换，防止直接改 href 时闪黑或跳帧
    defs.appendChild(stagingFilter);

    decodeDataUrl(dataUrl)
      .then(() => nextFrame())
      .then(() => {
        if (destroyed || myGen !== gen) {
          stagingFilter.remove();
          return;
        }
        // 若解码期间元素又开始缩放，立刻把新图对齐到当前实时尺寸
        if (curW > 0 && curH > 0) {
          stagingFeImage.setAttribute("width", String(curW));
          stagingFeImage.setAttribute("height", String(curH));
        }
        setBackdrop(el, buildFilterChain(nextId, opts));
        if (activeFilter && activeFilter !== stagingFilter) {
          activeFilter.remove();
        }
        activeFilter = stagingFilter;
        activeFeImage = stagingFeImage;
        activeFilterId = nextId;
      });
  };

  const scheduleRedraw = (): void => {
    if (resizeTimer !== null) {
      window.clearTimeout(resizeTimer);
    }
    resizeTimer = window.setTimeout(() => {
      resizeTimer = null;
      if (!destroyed && curW > 0 && curH > 0) {
        redraw(curW, curH);
      }
    }, RESIZE_SETTLE_MS);
  };

  const ro = new ResizeObserver((entries) => {
    if (destroyed) return;
    const entry = entries[entries.length - 1];
    const [w, h] = readBorderBoxSize(el, entry);
    if (w < 1 || h < 1) return;
    if (w === curW && h === curH && (activeFilter || gen > 0)) return;

    const isInitial = curW === 0 && curH === 0 && !activeFilter && gen === 0;
    curW = w;
    curH = h;

    if (isInitial) {
      redraw(w, h);
      return;
    }

    // 尺寸动画中只拉伸现有位移图，停下约 100ms 后再重画以保持 60fps 流畅
    if (activeFeImage) {
      activeFeImage.setAttribute("width", String(w));
      activeFeImage.setAttribute("height", String(h));
    }
    scheduleRedraw();
  });

  ro.observe(el);

  const [initW, initH] = readBorderBoxSize(el);
  if (initW > 0 && initH > 0) {
    curW = initW;
    curH = initH;
    redraw(initW, initH);
  }

  return {
    set(partial: Partial<GlassOptions>): void {
      if (destroyed) return;
      const next = resolveOptions({ ...opts, ...partial });
      const mapChanged =
        next.radius !== opts.radius ||
        next.bezel !== opts.bezel ||
        next.depth !== opts.depth ||
        next.cell !== opts.cell ||
        next.magnify !== opts.magnify;
      if (!mapChanged && next.blur === opts.blur && next.saturate === opts.saturate) return;
      opts = next;

      if (!mapChanged) {
        setBackdrop(el, buildFilterChain(activeFilterId, opts));
        return;
      }
      if (resizeTimer !== null) {
        window.clearTimeout(resizeTimer);
        resizeTimer = null;
      }
      const [w, h] = curW > 0 && curH > 0 ? [curW, curH] : readBorderBoxSize(el);
      if (w > 0 && h > 0) {
        curW = w;
        curH = h;
        redraw(w, h);
      }
    },

    refresh(): void {
      if (destroyed) return;
      const [w, h] = readBorderBoxSize(el);
      if (resizeTimer === null && gen && w === curW && h === curH) return;
      if (resizeTimer !== null) {
        window.clearTimeout(resizeTimer);
        resizeTimer = null;
      }
      if (w > 0 && h > 0) {
        curW = w;
        curH = h;
        redraw(w, h);
      }
    },

    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      gen += 1;
      ro.disconnect();
      if (resizeTimer !== null) {
        window.clearTimeout(resizeTimer);
        resizeTimer = null;
      }
      if (activeFilter) {
        activeFilter.remove();
        activeFilter = null;
      }
      activeFeImage = null;
      activeFilterId = null;
      setBackdrop(el, "");
      releaseDefs();
    },
  };
}
