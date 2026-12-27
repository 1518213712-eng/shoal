// 桌面和手机两份网页，用眼下的源码现编到临时目录。dist 只在打包时更新，拿它来试，试的是旧代码。
import { spawn } from "node:child_process";
import { access, cp, mkdir, readdir, realpath, symlink } from "node:fs/promises";
import path from "node:path";

/** 构建脚本按自身路径找输出目录，手机那份还会改写自己的源码：这几样复制，别的只链接。 */
export async function pages(repo, out) {
  // 临时目录常常是个链接，手机的构建脚本拿启动路径和真路径比，不一样就什么也不做
  await mkdir(out, { recursive: true }); out = await realpath(out);
  const from = (...p) => path.join(repo, ...p), to = (...p) => path.join(out, ...p);
  for (const dir of ["tools", "app", "phone"]) await mkdir(to(dir), { recursive: true });
  for (const f of ["tools/build.mjs", "tools/mobile.mjs", "tools/look.mjs", "phone/build.mjs", "phone/src"]) await cp(from(f), to(f), { recursive: true });
  for (const f of await readdir(from("app"))) if (f !== "dist") await symlink(from("app", f), to("app", f));
  for (const f of ["shared", "product", "ios", "package.json", "tsconfig.json", "node_modules"]) await symlink(from(f), to(f));
  await Promise.all([["tools/build.mjs", "--app"], ["phone/build.mjs"]].map(([file, ...args]) => new Promise((ok, no) => {
    spawn(process.execPath, [to(file), ...args], { cwd: out, stdio: ["ignore", "ignore", "inherit"] }).once("error", no).once("exit", (code) => code ? no(new Error(`${file} 没编译成`)) : ok());
  })));
  await Promise.all(["app/dist/main.js", "phone/dist/phone.js"].map((f) => access(to(f))));
  return out;
}
