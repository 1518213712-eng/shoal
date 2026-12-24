import { button, close, el, face, panel, small, t } from "./base";
import { clean, faceOf, moment, nameOf } from "./facts";
import { call, desk, run } from "./api";
export function search(open: (id: string, item?: string, sub?: string) => void) {
  const body = panel(t("搜索")), input = el("input"), results = el("div");
  input.type = "search";
  input.placeholder = t("搜索说过的话");
  input.setAttribute("aria-label", input.placeholder);
  let timer = 0;
  input.oninput = () => {
    clearTimeout(timer);
    const q = input.value.trim();
    results.replaceChildren();
    if (q)
      timer = window.setTimeout(() => run(async () => {
        if (!body.isConnected)
          return;
        const { hits } = await call("talk.find", { q });
        if (q !== input.value.trim())
          return;
        for (const h of hits) {
          const s = desk.talks.find(x => x.id === h.talk);
          if (s)
            results.append(button(s.title, () => { close(); open(s.id, h.item, h.sub); }, "choice", face(h.who && h.who !== "me" ? faceOf(h.who) : s.face), el("div", "grow",
              s.jobs.find(j => j.id === h.sub)?.title ?? s.title, small(clean(h.text)), small([h.who && h.who !== "me" ? nameOf(h.who) : "", h.at ? moment(h.at) : ""].filter(Boolean).join(" · ")))));
        }
        if (!results.childElementCount)
          results.append(el("div", "empty", t("没有找到对话"), small(t("换个词试试"))));
      }), 220);
  };
  body.append(input, results);
  input.focus();
}
