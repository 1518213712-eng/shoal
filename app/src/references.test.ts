import { expect,it } from "vitest";
import { replyPaths } from "./references";

it("有空格和中文标点的裸路径、行号、带括号的链接都按正文顺序出现",()=>{
  const text="详情在 /目录/参数.json ，以及 /目录/海上 日出.png。\n![画面](a(b).jpg) [表格](<书 单.csv>) [注释](README.md#L4) \x60样片.mp4\x60";
  expect(replyPaths(text)).toEqual(["/目录/参数.json","/目录/海上 日出.png","a(b).jpg","书 单.csv","README.md","样片.mp4"]);
});
it("网址、围栏代码、源代码和重复附件都不产生额外卡片",()=>{
  const text="[图片](https://example.org/photo.png) [code](file:///tmp/a.ts:23) [画面](</a/%E5%9B%BE.png>)\n/a/图.png\n~~~sh\n/tmp/sample.jpg\n~~~\n\x60\x60\x60text\n/another.mp4";
  expect(replyPaths(text)).toEqual(["/a/图.png"]);
});
