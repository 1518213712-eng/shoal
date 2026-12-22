import { beforeAll, expect, it, vi } from "vitest";
let md: (s: string) => string;
beforeAll(async () => { vi.stubGlobal("document", { addEventListener() {} }); vi.stubGlobal("window", { shark: { key: "", run() {} } }); vi.stubGlobal("location", { hash: "", pathname: "", search: "" }); md = (await import("./md")).md; });
it("写完的终端命令是能运行的小卡，内容照样转义", () => {
  const h = md("先跑：\n\n```bash\necho '<b>' && ls\n```"); expect(h).toContain('data-cmd="run"'); expect(h).toContain("echo '&lt;b&gt;' &amp;&amp; ls</code>");
  expect(md("```console\n$ ls\n$ pwd\n```")).toContain("<code>ls\npwd</code>");
});
it("没写完的、夹着输出的、别的语言只当代码", () => { for (const s of ["```bash\nrm -", "```bash\n$ ls\na.txt\n```", "```console\na.txt\n```", "```ts\nlet a\n```", "```\nls\n```"]) expect(md(s)).not.toContain("data-cmd"); });
it("媒体和文档能点开，源代码、md 这类只当文字，不跳去别的应用", () => {
  expect(md("[样片](</a/样片.mp4>)")).toContain("data-file"); expect(md("[分镜](</a/分镜.md>) [主程序](/a/main.ts)")).not.toContain("data-file");
});
it("中文路径、相对链接、代码行号可以预览，网址显示真实主机，无危险协议", async () => {
  const h = md("[报告](</a/我的 文件.md>) [代码](src/a.ts#L42) [预览](./site.html) [官网](https://example.org/?q=a&v=b) <https://example.org/a>");
  expect(h.match(/data-preview=/g)).toHaveLength(3);
  expect(h).toContain("example.org</small>"); expect(h).toContain("data-copy-link");
  expect(h).toContain('data-href="https://example.org/a"');
  expect(md("[x](javascript:a.md) [y](//evil.tld/x.md) [z](https://safe.com@fake.com/)")).not.toContain("<a ");
  expect((await import("./md")).md("> " + "```bash\necho ok\n```",true)).not.toContain("data-cmd");
  expect(md("## \n# ")).toContain("#");
});
it("表格保留引号内换行和逗号，单元格不注入标签",async()=>{
  const {grid}=await import("./reader");
  const html=grid('表,备注\n"项目,一","a\nb""c<script>"',",");
  expect(html).toContain("项目,一</td>"); expect(html).toContain("a\nb&quot;c&lt;script&gt;");
});
it("直接贴出的文件地址与带空格的链接保留路径",()=>{
  const links=md("查看：file:///Users/test/%E5%9B%BE.md、./src/main.ts:17 或 [说明](版本 二.md)");
  expect(links.match(/data-preview=/g)).toHaveLength(3);
  expect(links).toContain('data-preview="版本 二.md"');
  expect(md("https://example.org/main.ts")).not.toContain("data-preview");
});

it("网址保留配对括号和查询参数，中文引号与句末标点均留在链接外",()=>{
  const html=md("详见「https://example.org/pic_(crop)」，(https://example.org/a?x=1&b=3). 另见 https://example.org/说明！");
  expect(html).toContain('data-href="https://example.org/pic_(crop)"');
  expect(html).toContain('data-href="https://example.org/a?x=1&amp;b=3"');
  expect(html).toContain('data-href="https://example.org/说明"');
});

