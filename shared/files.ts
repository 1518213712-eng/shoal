// 对话里提到的本机文件：哪些值得单独摆出来、能不能就地播放。后台、外壳、界面看同一份。
export interface FileInfo { path: string; size: number; kind: "video" | "audio" | "image" | "file"; /** 能就地播放或显示的，从这里取；口令只认这一个文件。 */ src?: string }

const KINDS: [FileInfo["kind"], string][] = [
  ["video", "mp4 m4v mov webm"], ["audio", "mp3 m4a wav aac flac ogg opus"], ["image", "png jpg jpeg gif webp avif"],
  ["file", "pdf doc docx xls xlsx ppt pptx csv tsv rtf txt pages numbers key odt ods odp epub zip rar 7z tar gz tgz dmg psd ai sketch fig svg srt vtt ass mkv avi heic tif tiff bmp aiff ttf otf ics"],
];
const BY = new Map(KINDS.flatMap(([k, l]) => l.split(" ").map((x) => [x, k] as const)));
export const ext = (p: string) => /\.([a-z0-9]{1,12})$/i.exec(p)?.[1]?.toLowerCase() ?? "";
/** 不在表里的（源代码之类）只在正文里能点，不单独摆出来。 */
export const kindOf = (p: string): FileInfo["kind"] | undefined => BY.get(ext(p));
/** 双击就会跑起来的：只在访达里指给你看，不替你打开。 */
export const runs = (p: string) => /^(app|command|sh|zsh|bash|tool|terminal|workflow|action|scpt|scptd|applescript|jar|pkg|mpkg|prefpane|py|rb|pl|js|mjs|cjs|php|fileloc|inetloc|webloc|url|desktop|exe|bat|mobileconfig|shortcut)$/.test(ext(p));
export const MIME: Record<string, string> = {
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", aac: "audio/aac", flac: "audio/flac", ogg: "audio/ogg", opus: "audio/ogg",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif",
};

const ENDS = [...BY.keys()].sort((a, b) => b.length - a.length).join("|");
const LEAD = /(?:^|[\s:：（(「“"'])/;
const BARE = new RegExp(`${LEAD.source}((?:~|/[^\\s/\`"'<>|]+)/[^\\n\`"'<>|]*?\\.(?:${ENDS}))(?![a-z0-9./])`, "gim");
/** 写成链接的地址：去掉 file://、尖括号、行号和转码。 */
export const plain = (u: string) => { const p = u.replace(/^<|>$/g, "").replace(/^file:\/\//i, "").replace(/(?:#L\d+.*|:\d+(?::\d+)?)$/, ""); try { return decodeURIComponent(p); } catch { return p; } };
/** 一段回复里提到的、值得摆出来的文件，按出现先后。代码块里的不算。 */
export function filesIn(text: string): string[] {
  const s = text.replace(/^\s*(`{3,}|~{3,})[\s\S]*?^\s*\1\s*$/gm, ""), got: [number, string][] = [];
  for (const m of s.matchAll(/\[[^\]\n]*\]\((<[^>\n]+>|[^)\s]+)/g)) if (!/^(?!file:)[a-z][a-z0-9+.-]*:/i.test(m[1]!)) got.push([m.index, plain(m[1]!)]);
  for (const m of s.matchAll(/`([^`\n]{3,400})`/g)) if (!/^[a-z]+:\/\//i.test(m[1]!) && !/[*{}|]|^\S+ -/.test(m[1]!)) got.push([m.index, m[1]!.trim()]);
  for (const m of s.matchAll(BARE)) got.push([m.index, m[1]!]);
  return [...new Set(got.sort((a, b) => a[0] - b[0]).map((x) => x[1]).filter((p) => kindOf(p)))].slice(0, 40);
}
