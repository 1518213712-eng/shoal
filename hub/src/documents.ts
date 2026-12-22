// 对话里的文本预览只走已验证的应用接口，不能通过媒体地址读取。
import type { Calls } from "../../product/contract";
import { ext } from "../../shared/files";
export const documentKind = (p: string) => {
  const suffix = ext(p);
  if (/^(md|markdown|mdown)$/.test(suffix)) return "md";
  if (/^html?$/.test(suffix)) return "html";
  if (/^(csv|tsv|json)$/.test(suffix)) return suffix;
  if (/^(txt|ts|tsx|jsx|js|mjs|cjs|rs|go|py|swift|rb|c|cpp|h|java|css|scss|xml|yaml|yml|toml|sql|sh|vue|svelte|srt|vtt)$/.test(suffix)) return "text";
};
export type DocumentResult = { path: string; text: string } | { problem: "outside" | "missing" | "large" | "binary" };
export type AppCalls = Calls & {
  "file.preview": [{ project: string; path: string }, DocumentResult];
};
