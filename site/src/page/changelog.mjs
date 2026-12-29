const groups = { added: "新增", improved: "改进", fixed: "修复" };

export function published(entries, release) {
  const logs = entries.filter(e => !e.draft);
  function missing(version) {
    throw Error(`请在 site/changelog.json 补齐 ${version} 的正式条目，填写北京时间日期和中英文更新内容，并删除 draft 字段。`);
  }
  for (const item of logs) {
    if (!/^\d+\.\d+\.\d+$/.test(item.version) || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) missing(item.version);
    for (const lang of ["zh", "en"]) {
      const parts = Object.entries(item[lang] ?? {});
      if (!parts.length || parts.some(([key, lines]) => !Object.hasOwn(groups, key) || !Array.isArray(lines) ||
          !lines.length || lines.some(s => typeof s !== "string" || !s.trim()))) missing(item.version);
    }
  }
  for (const version of [release?.version, release?.mac?.version, release?.iphone?.version]) {
    if (version && !logs.some(e => e.version === version)) missing(version);
  }
  return logs.sort((a, b) => b.version.localeCompare(a.version, "en", { numeric: true }));
}

export function changelog(logs, lang, t, esc) {
  const en = lang === "en";
  const articles = logs.map(entry => {
    const v = "v" + entry.version;
    const body = Object.entries(groups).map(([key, label]) => {
      const lines = entry[lang][key];
      return lines ? `<h3>${t(label)}</h3><ul>${lines.map(s => `<li>${esc(s)}</li>`).join("")}</ul>` : "";
    }).join("");
    return `<article id="${v}">
      <header><time datetime="${entry.date}">${entry.date}</time>
      <h2><a href="#${v}">${v}</a></h2>
      <a href="https://github.com/1518213712-eng/shoal/releases/tag/${v}">${t("发布说明")}</a></header>
      <div>${body}</div></article>`;
  }).join("\n");
  return `<body class="changes">
<div class="sea-still" aria-hidden="true"></div>
<header id="bar"><div class="bar glass">
  <a class="logo" href="../?lang=${lang}"><img src="media/icon.webp" width="28" height="28" alt=""><b>群游</b><span>Shoal</span></a>
  <nav aria-label="${t("页面导航")}">
    <button hidden id="mode" aria-label="${t("切换昼夜")}"></button>
    <a id="translation" href="${en ? "../../changelog/" : "../en/changelog/"}" lang="${en ? "zh-CN" : "en"}">${en ? "中文" : "English"}</a>
  </nav>
  <a class="btn go" href="../?lang=${lang}#download">${t("下载")}</a>
</div></header>
<main><h1>${t("更新日志")}</h1>${articles}</main>
<script>
const mode=document.getElementById("mode"), root=document.documentElement;
const label=()=>{mode.textContent=root.dataset.theme==="black"?"${en ? "Day" : "白天"}":"${en ? "Night" : "夜晚"}"};
mode.hidden=false;label();
mode.onclick=()=>{
  const night=root.dataset.theme==="white";
  root.dataset.theme=night?"black":"white";
  try{localStorage.setItem("shoal.night",night?"1":"0")}catch{}
  label();
};
document.getElementById("translation").hash=location.hash;
addEventListener("hashchange",()=>document.getElementById("translation").hash=location.hash);
</script>
</body></html>`;
}
