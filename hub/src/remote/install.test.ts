import { describe, expect, it } from "vitest";
import { allowedDownloadUrl, CLOUDFLARE_TEAM_ID, hasCloudflareSignature, installCloudflared } from "./install";
import { selectLanAddress, selectLanAddresses } from "./remote";
import { lanAddress } from "./validate";
import { findTunnel } from "./tunnel";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

describe("remote network and cloudflared download guards", () => {
  it("only allows GitHub HTTPS hosts and rejects credentials or ports", () => {
    expect(allowedDownloadUrl("https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-arm64.tgz")).toBe(true);
    expect(allowedDownloadUrl("https://objects.githubusercontent.com/file")).toBe(true);
    expect(allowedDownloadUrl("http://github.com/file")).toBe(false);
    expect(allowedDownloadUrl("https://github.com:443/file")).toBe(false);
    expect(allowedDownloadUrl("https://github.com@evil.example/file")).toBe(false);
  });
  it("requires the verified Cloudflare Developer ID", () => {
    expect(hasCloudflareSignature(`Authority=Developer ID Application: Cloudflare Inc. (${CLOUDFLARE_TEAM_ID})\nTeamIdentifier=${CLOUDFLARE_TEAM_ID}`)).toBe(true);
    expect(hasCloudflareSignature("Authority=Developer ID Application: Other\nTeamIdentifier=AAAAAAAAAA")).toBe(false);
  });
  it("prefers en interfaces and ignores virtual adapters", () => {
    const all = { utun0: [{ address: "10.0.0.2", family: "IPv4", internal: false, netmask: "", mac: "" }], en0: [{ address: "192.168.1.8", family: "IPv4", internal: false, netmask: "", mac: "" }, { address: "192.168.1.9", family: "IPv4", internal: false, netmask: "", mac: "" }], bridge0: [{ address: "192.168.1.10", family: "IPv4", internal: false, netmask: "", mac: "" }], awdl0: [{ address: "169.254.1.2", family: "IPv4", internal: false, netmask: "", mac: "" }] } as never;
    expect(selectLanAddress(all)).toBe("192.168.1.8");
    expect(selectLanAddresses(all)).toEqual(["192.168.1.8", "192.168.1.9"]);
  });
  it("accepts only private IPv4 address hints", () => {
    expect(lanAddress("10.0.0.1")).toBe(true);
    expect(lanAddress("192.168.1.8")).toBe(true);
    expect(lanAddress("172.31.2.3")).toBe(true);
    expect(lanAddress("169.254.1.2")).toBe(false);
    expect(lanAddress("8.8.8.8")).toBe(false);
  });
  it("rejects oversized downloads, wrong signatures and symlinks without writing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "install-test-"));
    try {
      const oversized = () => installCloudflared({ dir, signal: new AbortController().signal, fetchFn: async () => new Response(new Uint8Array([1]), { headers: { "content-length": String(65 * 1024 * 1024) } }) });
      await expect(oversized()).rejects.toThrow("安装包过大");
      const make = (link: boolean) => {
        const source = join(dir, link ? "src-link" : "src"); mkdirSync(source, { recursive: true });
        const file = join(source, "cloudflared");
        if (link) { writeFileSync(join(source, "real"), "x"); symlinkSync("real", file); } else writeFileSync(file, "x");
        const tgz = join(dir, link ? "link.tgz" : "plain.tgz"); execFileSync("tar", ["-czf", tgz, "-C", source, "cloudflared"]); return tgz;
      };
      const bad = make(false);
      await expect(installCloudflared({ dir: join(dir, "out"), signal: new AbortController().signal, fetchFn: async () => new Response((await import("node:fs")).readFileSync(bad)), codesign: async () => "bad" })).rejects.toThrow("签名");
      const link = make(true);
      await expect(installCloudflared({ dir: join(dir, "out2"), signal: new AbortController().signal, fetchFn: async () => new Response((await import("node:fs")).readFileSync(link)), codesign: async () => `Authority=Developer ID Application: Cloudflare Inc.\nTeamIdentifier=${CLOUDFLARE_TEAM_ID}` })).rejects.toThrow("安装包内容不安全");
      expect(existsSync(join(dir, "out2", "cloudflared"))).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("rejects a redirect that changes to an unapproved host", async () => {
    const dir = mkdtempSync(join(tmpdir(), "install-redirect-"));
    try {
      const fetchFn = async () => new Response(null, { status: 302, headers: { location: "https://evil.example/cloudflared.tgz" } });
      await expect(installCloudflared({ dir, signal: new AbortController().signal, fetchFn })).rejects.toThrow("下载地址不在允许的范围内");
      expect(existsSync(join(dir, "cloudflared"))).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("cancellation leaves no destination file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "install-cancel-")); const ac = new AbortController(); ac.abort();
    try { await expect(installCloudflared({ dir, signal: ac.signal })).rejects.toThrow(); expect(existsSync(join(dir, "cloudflared"))).toBe(false); } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("finds the bundled cloudflared when system paths are unavailable", () => {
    const dir = mkdtempSync(join(tmpdir(), "find-tunnel-")); const old = process.env.SHARK_HOME, path = process.env.PATH;
    try { mkdirSync(join(dir, "bin")); const file = join(dir, "bin", "cloudflared"); writeFileSync(file, "x", { mode: 0o755 }); process.env.SHARK_HOME = dir; process.env.PATH = ""; expect(findTunnel(dir, false)).toBe(file); }
    finally { if (old === undefined) delete process.env.SHARK_HOME; else process.env.SHARK_HOME = old; if (path === undefined) delete process.env.PATH; else process.env.PATH = path; rmSync(dir, { recursive: true, force: true }); }
  });
});
