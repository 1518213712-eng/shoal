import antigravity from "../../app/icons/antigravity.png";
import api from "../../app/icons/api.svg";
import claude from "../../app/icons/claude.png";
import deepseek from "../../app/icons/deepseek.png";
import doubao from "../../app/icons/doubao.png";
import gemini from "../../app/icons/gemini.png";
import kimi from "../../app/icons/kimi.png";
import minimax from "../../app/icons/minimax.svg";
import openai from "../../app/icons/openai.png";
import opencode from "../../app/icons/opencode.png";
import openrouter from "../../app/icons/openrouter.png";
import qwen from "../../app/icons/qwen.png";
import siliconflow from "../../app/icons/siliconflow.png";
import workbuddy from "../../app/icons/workbuddy.svg";
import xai from "../../app/icons/xai.svg";
import zcode from "../../app/icons/zcode.svg";
import zhipu from "../../app/icons/zhipu.png";

export interface FaceLook {
  key: string;
  src: string;
  invert: boolean;
}

const ICONS: Record<string, string> = {
  claude,
  openai,
  antigravity,
  gemini,
  xai,
  opencode,
  kimi,
  qwen,
  minimax,
  workbuddy,
  zcode,
  deepseek,
  zhipu,
  doubao,
  openrouter,
  siliconflow,
};

const ALIAS: Record<string, string> = {
  claude: "claude",
  anthropic: "claude",
  codex: "openai",
  openai: "openai",
  antigravity: "antigravity",
  gemini: "gemini",
  stitch: "gemini",
  grok: "xai",
  xai: "xai",
  moonshot: "kimi",
  千问: "qwen",
  智谱: "zhipu",
  豆包: "doubao",
  硅基流动: "siliconflow",
};

// 纯黑透明底的图标，夜里要反色才看得见（style.css 里跟着深浅走）
const INVERT_KEYS = new Set(["openai", "xai"]);

export function resolveFace(face: string): FaceLook {
  const raw = (face || "").trim().toLowerCase();
  const mapped = ALIAS[raw] ?? raw;
  const src = ICONS[mapped];
  if (!src) {
    return { key: "api", src: api, invert: false };
  }
  return {
    key: mapped,
    src,
    invert: INVERT_KEYS.has(mapped),
  };
}

/** 请求里只有名字，没有图标：认得出是哪家才配图标，认不出就不配，免得配错。 */
export function knownFace(name: string): string | undefined {
  const look = resolveFace(name.split(/[\s·（(]/)[0] ?? "");
  return look.key === "api" ? undefined : look.key;
}

export function applyFaceIcon(img: HTMLImageElement, face: string): void {
  const look = resolveFace(face);
  if (img.dataset.faceKey !== look.key) {
    img.dataset.faceKey = look.key;
    img.src = look.src;
  }
  img.dataset.invert = look.invert ? "true" : "false";
}

export function createFaceIcon(face: string, className: string): HTMLImageElement {
  const img = document.createElement("img");
  img.className = className;
  img.alt = "";
  img.decoding = "async";
  img.draggable = false;
  applyFaceIcon(img, face);
  return img;
}
