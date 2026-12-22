// 只把本地页面的排版带进阅读器。源节点、链接地址、事件及第三方资源都不挂到窗口。
const elements = new Set(("p div section article aside header nav footer main address blockquote pre figure figcaption " +
  "h1 h2 h3 h4 h5 h6 ul ol li dl dt dd b strong em i small u s mark span code time kbd samp cite br hr sub sup a " +
  "table tbody thead tfoot tr th td caption button label").split(" "));
const skip = /^(script|style|title|link|base|meta|template|object|embed|noscript|iframe|form|video|audio|picture|source|canvas|portal|frame)$/;
const appearance = /^(?:--[\w-]+|(?:margin|padding|border|outline|grid|flex|align|justify|place|column|row|text|font|list-style|overflow|word|inset|background|box|transform)(?:-[a-z-]+)?|display|opacity|position|z-index|top|left|right|bottom|gap|color|order|float|clear|line-height|white-space|letter-spacing|vertical-align|aspect-ratio|object-fit|(?:min-|max-)?(?:width|height|inline-size|block-size))$/;
// 只接受常规 CSS 值。禁用 URL、资源函数、自定义转义和跨节点取值。
function declarations(style:CSSStyleDeclaration):string {
  const result:string[]=[];
  for (const name of style) {
    if (!appearance.test(name)) continue;
    const value=style.getPropertyValue(name);
    if (value.length>1200 || /[\\@{}<>;]|(?:url|image|image-set|src|element|paint|attr|expression|cross-fade)\s*\(|\/\*/i.test(value)) continue;
    // 不让一个页面的视口单位撑开整个应用窗口。
    const scaled=value.replace(/(\d)v(w|h)\b/gi, "$1cq$2").replace(/\bfixed\b/g,"absolute");
    result.push(name+":"+scaled+(style.getPropertyPriority(name) ? " !important" : ""));
  }
  return result.join(";");
}
function sheetText(source:string) {
  if (source.length > 90000 || /@import|\\|\/\*[^*]*$/.test(source)) return "";
  const sheet=new CSSStyleSheet();
  sheet.replaceSync(source);
  const selected:string[]=[];
  for (const rule of sheet.cssRules) {
    if (selected.length>=500) break;
    if (!(rule instanceof CSSStyleRule)) continue;
    const selector=rule.selectorText.replace(/:root\b/g,"html");
    if (selector.length>220 || !/^[\w\s.#>+~,*\u4e00-\u9fff-]+$/.test(selector)) continue;
    const css=declarations(rule.style);
    if (css) selected.push(selector+"{"+css+"}");
  }
  return selected.join("\n");
}

/** 独立的绘制范围，内容不接收焦点。阅读版的链接仍可由用户自己打开。 */
export function layoutPage(text:string):HTMLElement | undefined {
  const source=document.createElement("template");
  source.innerHTML=text;
  const host=document.createElement("div");
  host.className="layout-preview";
  const root=host.attachShadow({mode:"closed"});
  const page=document.createElement("html"),body=document.createElement("body");
  let count=0;
  function render(n: Node, parent: Node, depth:number) {
    if (++count>7000 || depth>42) throw Error("limit");
    if (n.nodeType===Node.TEXT_NODE) { parent.appendChild(document.createTextNode(n.textContent??"")); return; }
    if (!(n instanceof HTMLElement) || skip.test(n.localName)) return;
    if (n.localName==="img") {
      const alt=n.getAttribute("alt");
      if (alt) parent.appendChild(document.createTextNode(alt));
      return;
    }
    const tag=elements.has(n.localName) ? n.localName : "div";
    const el=document.createElement(tag);
    if (n.id) el.id=n.id;
    if (n.className) el.className=n.className;
    if (n.hasAttribute("style")) el.style.cssText=declarations(n.style);
    for (const child of n.childNodes) render(child,el,depth+1);
    parent.appendChild(el);
  }
  for(const child of source.content.childNodes) render(child,body,0);
  if (!body.textContent?.trim()) return;
  const styles=new CSSStyleSheet();
  const css=Array.from(source.content.querySelectorAll("style")).slice(0,16)
    .map(tag=>sheetText(tag.textContent ?? "")).join("\n");
  styles.replaceSync(`html { all:initial; position:relative; display:block; min-height:100%; color:#191d21;
    background:#fff; font:16px/1.5 system-ui,sans-serif; overflow-wrap:anywhere; }
    body { margin:0; padding:12px; min-height:100cqh }
    *,*::before,*::after { box-sizing:border-box; pointer-events:none; }
    a { color:#27645c; text-decoration:underline; }
    ${css}`);
  root.adoptedStyleSheets=[styles];
  page.inert=true; page.append(body); root.append(page);
  return host;
}
