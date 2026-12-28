import { newSendId, validSendId } from "../../../product/contract";
import type { DeskTalk, RemoteCalls } from "../../../product/desk";

export type Draft = {
  text: string;
  files: string[];
  retry?: { sid: string; recipient: string };
  sending?: boolean;
  fast?: boolean;
};

export function editDraft(draft: Draft, text: string, files = draft.files) {
  if (draft.text !== text || files.length !== draft.files.length || files.some((file, i) => file !== draft.files[i]))
    delete draft.retry;
  draft.text = text;
  draft.files = files;
}

export function restoreUnsent(draft: Draft, original: RemoteCalls["talk.unsay"][1]) {
  delete draft.retry;
  draft.text = [draft.text, original.text].filter(Boolean).join("\n");
  draft.files.push(...original.files ?? []);
}

type Send = RemoteCalls["talk.send"];
export async function sendDraft(s: DeskTalk, draft: Draft, supported: boolean, send: (args: Send[0]) => Promise<Send[1]>) {
  const recipient = JSON.stringify([s.project, s.id, s.mode ?? "solo", s.who]);
  if (!supported) delete draft.retry;
  else if (draft.retry?.recipient !== recipient || !validSendId(draft.retry.sid))
    draft.retry = { sid: newSendId(), recipient };
  const result = await send({
    project: s.project, to: s.id ? "same" : "new", talk: s.id || undefined, mode: s.mode ?? "solo",
    boss: s.who, model: s.model ?? "", effort: s.effort ?? "medium", fast: draft.fast,
    perm: s.perm === "bypass" ? "ask" : s.perm, text: draft.text.trim(), files: [...draft.files],
    ...(draft.retry ? { sid: draft.retry.sid } : {}),
  });
  delete draft.retry;
  draft.text = "";
  draft.files = [];
  return result;
}
