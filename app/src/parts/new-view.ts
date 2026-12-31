import { S } from "../state";

// 新建只是当前项目的临时入口，直到发送才会有对话 id。
export function composingNew() {
  if (S.talk || S.page && !document.querySelector<HTMLTextAreaElement>("#text")?.value.trim())
    document.body.classList.remove("new-view");
  return document.body.classList.contains("new-view");
}
