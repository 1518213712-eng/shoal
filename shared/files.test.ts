import { expect, it } from "vitest";
import { filesIn, kindOf, plain, runs } from "./files";

it("从回复里找出提到的文件：链接、代码、直接写的路径", () => {
  expect(filesIn("看 [样片](</Users/a/My Film/样片 1.mp4>)、`out/表.xlsx`，压缩包在 /Users/a/b c/all.zip，还有 ~/x.pdf。")).toEqual(["/Users/a/My Film/样片 1.mp4", "out/表.xlsx", "/Users/a/b c/all.zip", "~/x.pdf"]);
  expect(filesIn("[a](file:///tmp/a%20b.mp3) `/tmp/a b.mp3`")).toEqual(["/tmp/a b.mp3"]);
});
it("网址、代码块、源代码和命令不算", () => {
  expect(filesIn("https://x.com/a/b.mp4 和 [b](https://x.com/b.pdf)、`https://x.com/c.zip`")).toEqual([]);
  expect(filesIn("```sh\nopen /tmp/a.mp4\n```\n`src/main.ts` `*.mp4` `ffmpeg -i a.mp4`")).toEqual([]);
});
it("行号和转码去掉，会跑起来的认得出", () => {
  expect(plain("/a/b.ts:12")).toBe("/a/b.ts"); expect(plain("/a/b.ts#L3-L9")).toBe("/a/b.ts"); expect(plain("/a/100%.txt")).toBe("/a/100%.txt");
  expect([runs("/a/x.command"), runs("/a/x.app"), runs("/a/x.docx")]).toEqual([true, true, false]);
  expect([kindOf("a.MP4"), kindOf("a.wav"), kindOf("a.ts")]).toEqual(["video", "audio", undefined]);
});
