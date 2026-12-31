import { disks } from "../disk";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Item, Talk } from "../../../product/contract";
import { plain } from "../../../shared/files";
import { t } from "../../../product/i18n";
import { Gone, Refusal } from "./files";

export interface Conversation {
  root: string;
  talk: Pick<Talk, "id" | "gone" | "jobs" | "ses">;
  thread(id: string): Item[];
  /** 自己发的附件存在哪儿。没带就不认附件。 */
  pasted?: string;
}

const secret = /(?:^|[-_. ])(?:credentials?|secrets?|passwords?|tokens?|id_(?:rsa|ed25519|ecdsa|dsa|xmss)|private[-_]?key|api[-_]?key|service[-_]?account|auth|oauth|channels|keychain|kubeconfig|passwd|netrc|npmrc|ssh|cookies?|env|shadow|authorized_keys|known_hosts|access[-_]?key|login[-_]?data)(?:$|[-_. ])|\.(?:pem|key|p12|pfx|jks|keystore|keychain-db|kdbx?|ppk|der|gpg|asc|ovpn|mobileprovision)(?:$|[._-])/i;
const denied = () => new Refusal(t("只能取这段对话提到或改过的项目普通文件，不能取凭据"));

/** own：自己发的附件。名字里带 auth、token 的截图很常见，已经认准是这段对话的，就不按名字拦。 */
function relative(base: string, name: string, own = false) {
  if (!name || name.length > 4096 || /[\x00-\x1f\\]|\p{Cs}/u.test(name) || name.startsWith("~")
      || name.split("/").includes("..")) return;
  const rel = path.relative(base, path.resolve(base, name));
  if (!rel || path.isAbsolute(rel) || rel.split("/").some(p => p.startsWith(".") || !own && secret.test(p))) return;
  return rel;
}

function mentioned(text: string, matches: (name: string) => boolean) {
  // 只认完整的链接目标、引号内路径或独立路径，不能拿同名后缀授权。
  for (const m of text.matchAll(/\]\((<[^>\n]+>|[^)\s]+)\)/g)) {
    if (matches(plain(m[1]))) return true;
  }
  for (const m of text.matchAll(/[`"']([^`"'\n]+)[`"']/g)) if (matches(m[1])) return true;
  return text.split(/[\s，。；：「」“”‘’（）]+/u).some(p => matches(p.replace(/[.,;:!?]$/, "")));
}

function allowed({ root, talk, thread }: Conversation, rel: string) {
  const matches = (p: string) => relative(root, p) === rel;
  const scan = (id: string, recorded: boolean) => {
    let attempted = false;
    for (const item of thread(id)) {
      if (item.t === "me" && item.files?.some(matches)) return true;
      if ((item.t === "me" || item.t === "say") && mentioned(item.text, matches)) return true;
      if (item.t !== "steps") continue;
      for (const step of item.list) {
        if (step.verb !== "edit" || !matches(step.what)) continue;
        attempted = true;
        if (step.ok === true) return true;
      }
    }
    return !attempted && recorded;
  };
  if (scan(talk.id, false)) return true;
  return talk.jobs.some(job => !job.dir && talk.ses.some(s => s.id === job.ses && !s.dir)
    && scan(job.ses, job.state === "done" && !job.cut && job.files.some(matches)));
}

const real = (p: string) => { try { return fs.realpathSync.native(p); } catch { return p; } };

// 附件按记下来的原文整串对，别的对话的、换个写法的都不算。
function attachment({ talk, thread, pasted }: Conversation, name: string) {
  if (!pasted || !thread(talk.id).some(item => item.t === "me" && item.files?.includes(name))) return;
  // 记的可能是解析前的目录，也可能是解析后的。
  return path.isAbsolute(name) ? relative(pasted, name, true) ?? relative(real(pasted), name, true) : undefined;
}

/** 这段对话准看、准存的文件。sent 是自己发的附件，不在项目里。 */
export async function permitted(context: Conversation | undefined, id: string, name: string) {
  if (!context || context.talk.id !== id || context.talk.gone === "deleted") throw denied();
  const { root, pasted } = context, attached = attachment(context, name), sent = attached !== undefined;
  const base = sent ? pasted! : root, rel = attached ?? relative(root, name);
  if (!rel || !path.isAbsolute(base) || !sent && !allowed(context, rel)) throw denied();
  if (!sent && pasted) {
    const dir = (await disks.info(root))?.real ?? root;
    if (path.join(dir, rel).toLowerCase().startsWith((real(pasted) + path.sep).toLowerCase())) throw denied();
  }
  try {
    const st = await checkedPath(base, rel, sent);
    if (sent && !st.file) throw denied();
    if (!sent && pasted && st.real.toLowerCase().startsWith((real(pasted) + path.sep).toLowerCase())) throw denied();
    return { file: st.real, st, sent };
  } catch (e) {
    if (["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "")) throw new Gone(t("文件已经不在了"));
    throw denied();
  }
}

export async function checkedPath(base: string, rel: string, own = false, exact = false) {
  if (relative(base, rel, own) !== rel) throw denied();
  const st = await disks.check(base, rel, exact);
  const root = st.real.slice(0, -rel.length - 1);
  if (!root || root === os.homedir() ||
      root.split("/").some(p => /^\.(ssh|aws|kube|gnupg|docker|cloudflared|azure|config|codex|claude|gemini|grok)$/i.test(p))) throw denied();
  return st;
}
