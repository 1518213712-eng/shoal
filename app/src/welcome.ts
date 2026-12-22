// 新手引导走到哪一步、该不该出现。画面在 welcome-view.ts。
export const WELCOME_STEPS = ["start", "connect", "project", "lanes", "first-task"] as const;
export type WelcomeStep = (typeof WELCOME_STEPS)[number];
export type WelcomeLang = "zh" | "en";
export interface WelcomeAccount {
  id: string;
  name: string;
  state: "ready" | "login" | "missing" | "checking" | "off";
  why?: string;
  need?: string;
  install?: boolean;
  installed?: boolean;
  group?: "ready" | "login" | "missing" | "checking";
  busy?: boolean;
  /** 能不能当总控。只连了不能当的，后面建不了项目。 */
  lead?: boolean;
}
export interface WelcomeData {
  step?: number;
  accounts?: WelcomeAccount[];
  projectPath?: string;
  projectName?: string;
  lanes?: { role: string; who: string }[];
  apiConnected?: boolean;
  /** 接好的 API：只用来显示名字和放鱼。 */
  apis?: WelcomeAccount[];
  language?: WelcomeLang;
  soloName?: string;
  hasFolderPicker?: boolean;
}
export interface WelcomeActions {
  onLanguage?: (lang: WelcomeLang) => void;
  onLogin?: (id: string) => void;
  onInstall?: (id: string) => void;
  onRetry?: (id: string) => void;
  onApi?: () => void;
  onChooseProject?: () => void;
  onProjectPath?: (path: string) => void;
  onContinue?: () => void;
  onClose?: (reason: "later" | "done") => void;
  onExample?: (text: string) => void;
  onNext?: (step: number, data: WelcomeData) => boolean | void;
  onStep?: (step: number) => void;
}

const STORE = "shark-welcome";
const STEP_KEY = "step";
const dismissedKey = "dismissed";
const read = (): Record<string, unknown> => { try { return JSON.parse(localStorage.getItem(STORE) ?? "{}") as Record<string, unknown>; } catch { return {}; } };
const write = (v: Record<string, unknown>) => { try { localStorage.setItem(STORE, JSON.stringify(v)); } catch { /* 私有窗口也应能继续使用引导。 */ } };
export function savedWelcomeStep(): number { const n = Number(read()[STEP_KEY]); return Number.isInteger(n) ? Math.max(0, Math.min(WELCOME_STEPS.length - 1, n)) : 0; }
export function saveWelcomeStep(step: number): void { write({ ...read(), [STEP_KEY]: Math.max(0, Math.min(WELCOME_STEPS.length - 1, Math.round(step))) }); }
export function clearWelcome(): void { try { localStorage.removeItem(STORE); } catch { /* 忽略存储不可用。 */ } }
export function dismissWelcome(): void { write({ ...read(), [dismissedKey]: true }); }
export function reopenWelcome(): void { write({ ...read(), [dismissedKey]: false }); }
/** 只看有没有项目、跳没跳过。不看连没连 AI：早就登录过 Claude、Codex 的人第一次打开群游，也是新用户。 */
export function shouldShowWelcome(projectCount: number, dismissed = Boolean(read()[dismissedKey])): boolean { return projectCount === 0 && !dismissed; }
export function welcomeProgress(step: number): { current: number; total: number; percent: number } { const current = Math.max(0, Math.min(WELCOME_STEPS.length - 1, step)); return { current, total: WELCOME_STEPS.length, percent: Math.round((current / (WELCOME_STEPS.length - 1)) * 100) }; }
export function canContinue(data: WelcomeData): boolean { return Boolean(data.apiConnected || [...(data.accounts ?? []), ...(data.apis ?? [])].some((a) => a.state === "ready" && a.lead !== false)); }
export function nextWelcomeStep(step: number, data: WelcomeData): number { if (step === 1 && !canContinue(data)) return step; return Math.min(WELCOME_STEPS.length - 1, Math.max(0, step + 1)); }
export function previousWelcomeStep(step: number): number { return Math.max(0, step - 1); }
