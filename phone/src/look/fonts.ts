// 用过的字才缓存。远程连接有时只有局域网或 HTTP，不能要求先注册推送 worker。
export function offlineFonts() {
  if (!("caches" in window) || !document.fonts) return;
  const seen = new Set<string>();
  async function remember() {
    const cache = await caches.open("shoal-fonts-1");
    for (const entry of performance.getEntriesByType("resource")) {
      if (seen.has(entry.name)) continue;
      const u = new URL(entry.name);
      if (u.origin!==location.origin || u.search || !/^\/f\/shoalserif-(400|600)-[\w-]+\.woff2$/.test(u.pathname)) continue;
      seen.add(u.href);
      // 从浏览器缓存取，不重复下载。
      const req=new Request(u.href,{cache:"only-if-cached",mode:"same-origin"});
      const res=await fetch(req);
      if (res.status===200 && !res.redirected && res.headers.get("content-type")?.includes("woff2"))
        await cache.put(req,res);
    }
  }
  async function restore() {
    const cache=await caches.open("shoal-fonts-1");
    const sheet=Array.from(document.styleSheets).find(s=>s.href && new URL(s.href).pathname==="/phone.css");
    if (!sheet) return;
    for (const rule of sheet.cssRules) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const url=rule.style.getPropertyValue("src").match(/\/f\/shoalserif-(400|600)-[\w-]+\.woff2/)?.[0];
      if(!url || seen.has(url)) continue;
      const res=await cache.match(url);
      if(!res) continue;
      seen.add(url);
      const font=new FontFace("Shark Serif",await res.arrayBuffer(),{
        weight:rule.style.fontWeight,unicodeRange:rule.style.getPropertyValue("unicode-range")
      });
      document.fonts.add(await font.load());
    }
  }
  document.fonts.addEventListener("loadingdone",()=>{void remember().catch(()=>{});});
  document.fonts.addEventListener("loadingerror",()=>{void restore().catch(()=>{});});
}
