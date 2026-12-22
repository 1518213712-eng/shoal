// ISO/IEC 18004 二维码编码器：字节模式、纠错等级 Q、版本 1–10 自动选择、8 掩码最优评估。

/** 每个版本（1–10）在纠错等级 Q 下的参数：[每块纠错码字, 组1块数, 组1数据码字, 组2块数, 组2数据码字] */
const Q_SPEC: readonly [number, number, number, number, number][] = [
  [13, 1, 13, 0, 0], // V1  21x21, data 13
  [22, 1, 22, 0, 0], // V2  25x25, data 22
  [18, 2, 17, 0, 0], // V3  29x29, data 34
  [26, 2, 24, 0, 0], // V4  33x33, data 48
  [18, 2, 15, 2, 16], // V5  37x37, data 62
  [24, 4, 19, 0, 0], // V6  41x41, data 76
  [18, 2, 14, 4, 15], // V7  45x45, data 88
  [22, 4, 18, 2, 19], // V8  49x49, data 110
  [20, 4, 16, 4, 17], // V9  53x53, data 132
  [24, 6, 19, 2, 20], // V10 57x57, data 154
];

/** 版本 1–10 的对齐图形中心坐标表 */
const ALIGN_POS: readonly (readonly number[])[] = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

// ---------- GF(256) 有限域运算（本原多项式 0x11d） ----------
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let v = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = v;
    LOG[v] = i;
    v <<= 1;
    if (v & 0x100) v ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const gfMul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

function rsGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGenerator(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) rem[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return rem;
}

// ---------- 位流编码与分块交错 ----------
function encodeData(bytes: Uint8Array, ver: number, capacity: number): Uint8Array {
  const bits: number[] = [];
  const push = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  push(0b0100, 4); // Byte mode
  push(bytes.length, ver <= 9 ? 8 : 16);
  for (const b of bytes) push(b, 8);

  const maxBits = capacity * 8;
  const term = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const out = new Uint8Array(capacity);
  let idx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let k = 0; k < 8; k++) byte = (byte << 1) | bits[i + k];
    out[idx++] = byte;
  }
  let pad = 0;
  while (idx < capacity) {
    out[idx++] = pad % 2 === 0 ? 0xec : 0x11;
    pad++;
  }
  return out;
}

function buildCodewords(bytes: Uint8Array, ver: number): Uint8Array {
  const [ecLen, g1n, g1d, g2n, g2d] = Q_SPEC[ver - 1];
  const cap = g1n * g1d + g2n * g2d;
  const raw = encodeData(bytes, ver, cap);

  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let off = 0;
  for (let i = 0; i < g1n; i++) {
    const blk = raw.subarray(off, off + g1d);
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, ecLen));
    off += g1d;
  }
  for (let i = 0; i < g2n; i++) {
    const blk = raw.subarray(off, off + g2d);
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, ecLen));
    off += g2d;
  }

  const total = cap + (g1n + g2n) * ecLen;
  const out = new Uint8Array(total);
  let p = 0;
  const maxD = Math.max(g1d, g2d);
  for (let i = 0; i < maxD; i++) {
    for (const blk of dataBlocks) if (i < blk.length) out[p++] = blk[i];
  }
  for (let i = 0; i < ecLen; i++) {
    for (const blk of ecBlocks) out[p++] = blk[i];
  }
  return out;
}

// ---------- 矩阵构建、功能图形与掩码评估 ----------
function bchFormat(ecBits: number, mask: number): number {
  const data = (ecBits << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function bchVersion(ver: number): number {
  let rem = ver << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (ver << 12) | rem;
}

function placeFormat(mat: boolean[][], size: number, mask: number) {
  const fmt = bchFormat(0b11, mask); // EC Level Q = 11
  const bit = (i: number) => ((fmt >> i) & 1) === 1;

  // 第一处：左上定位角周围
  for (let i = 0; i <= 5; i++) mat[8][i] = bit(14 - i);
  mat[8][7] = bit(8);
  mat[8][8] = bit(7);
  mat[7][8] = bit(6);
  for (let i = 0; i <= 5; i++) mat[5 - i][8] = bit(5 - i);

  // 第二处：左下与右上
  for (let i = 0; i <= 6; i++) mat[size - 1 - i][8] = bit(14 - i);
  for (let i = 0; i <= 7; i++) mat[8][size - 8 + i] = bit(7 - i);

  // 固定暗模块
  mat[size - 8][8] = true;
}

function maskHit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function penalty(mat: boolean[][]): number {
  const n = mat.length;
  let score = 0;

  // 规则 1：同行/同列连续 5 个及以上同色模块
  for (let r = 0; r < n; r++) {
    let runR = 1;
    let runC = 1;
    for (let i = 1; i < n; i++) {
      if (mat[r][i] === mat[r][i - 1]) runR++;
      else {
        if (runR >= 5) score += 3 + (runR - 5);
        runR = 1;
      }
      if (mat[i][r] === mat[i - 1][r]) runC++;
      else {
        if (runC >= 5) score += 3 + (runC - 5);
        runC = 1;
      }
    }
    if (runR >= 5) score += 3 + (runR - 5);
    if (runC >= 5) score += 3 + (runC - 5);
  }

  // 规则 2：2×2 同色块
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = mat[r][c];
      if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) score += 3;
    }
  }

  // 规则 3：类似定位图形的 1:1:3:1:1 序列
  const checkSeq = (get: (i: number) => boolean) => {
    let bits = 0;
    for (let i = 0; i < n; i++) {
      bits = ((bits << 1) | (get(i) ? 1 : 0)) & 0x7ff;
      if (i >= 10 && (bits === 0b10111010000 || bits === 0b00001011101)) score += 40;
    }
  };
  for (let i = 0; i < n; i++) {
    checkSeq((c) => mat[i][c]);
    checkSeq((r) => mat[r][i]);
  }

  // 规则 4：深色模块占比偏离 50%
  let dark = 0;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (mat[r][c]) dark++;
  const pct = (dark * 100) / (n * n);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;

  return score;
}

/** 将 UTF-8 文本编码为 QR 矩阵（true = 深色模块，不含静区白边）。 */
export function qr(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  let ver = 0;
  for (let v = 1; v <= 10; v++) {
    const [, g1n, g1d, g2n, g2d] = Q_SPEC[v - 1];
    const capBits = (g1n * g1d + g2n * g2d) * 8;
    const needBits = 4 + (v <= 9 ? 8 : 16) + bytes.length * 8;
    if (needBits <= capBits) {
      ver = v;
      break;
    }
  }
  if (!ver) throw new RangeError(`QR payload too long: ${bytes.length} bytes`);

  const size = ver * 4 + 17;
  const base: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const func: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  const setFunc = (r: number, c: number, v: boolean) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      base[r][c] = v;
      func[r][c] = true;
    }
  };

  // 三个定位图形 + 1 格分隔白边
  const placeFinder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const ring = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const core = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(r0 + dr, c0 + dc, inside && (ring || core));
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // 定时图形
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // 对齐图形（仅跳过与三个定位角重叠的位置，允许中心落在定时线上）
  const centers = ALIGN_POS[ver - 1];
  for (const r of centers) {
    for (const c of centers) {
      if ((r <= 8 && c <= 8) || (r <= 8 && c >= size - 8) || (r >= size - 8 && c <= 8)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(r + dr, c + dc, dist !== 1);
        }
      }
    }
  }

  // 预留格式信息区 + 暗模块
  for (let i = 0; i <= 8; i++) {
    if (!func[8][i]) setFunc(8, i, false);
    if (!func[i][8]) setFunc(i, 8, false);
  }
  for (let i = 0; i < 8; i++) {
    setFunc(size - 1 - i, 8, false);
    setFunc(8, size - 1 - i, false);
  }
  setFunc(size - 8, 8, true);

  // 版本 7–10 写入版本信息
  if (ver >= 7) {
    const vinfo = bchVersion(ver);
    for (let i = 0; i < 18; i++) {
      const bit = ((vinfo >> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // 写入数据与纠错码字
  const codewords = buildCodewords(bytes, ver);
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (func[r][c]) continue;
        if (bitIdx < totalBits) {
          const byte = codewords[bitIdx >> 3];
          base[r][c] = ((byte >> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx++;
        } else {
          base[r][c] = false;
        }
      }
    }
    upward = !upward;
  }

  // 枚举 8 种掩码并挑选总罚分最低者
  let bestMask = 0;
  let bestScore = Infinity;
  let bestMat = base;
  for (let m = 0; m < 8; m++) {
    const cand = base.map((row, r) =>
      row.map((val, c) => (func[r][c] ? val : maskHit(m, r, c) ? !val : val)),
    );
    placeFormat(cand, size, m);
    const s = penalty(cand);
    if (s < bestScore) {
      bestScore = s;
      bestMask = m;
      bestMat = cand;
    }
  }
  // 保证 bestMask 已写入 bestMat（上面循环已写入）
  void bestMask;
  return bestMat;
}
