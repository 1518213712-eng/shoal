declare const SHOAL_VERSION: string;
export const webVersion = typeof SHOAL_VERSION === "string" ? SHOAL_VERSION : "";

export function versionHint(local: string, remote?: string) {
  const valid = /^\d+\.\d+\.\d+$/;
  if (!remote || !valid.test(local) || !valid.test(remote)) return;
  const mac = remote.split(".").map(Number);
  for (const [i, n] of local.split(".").map(Number).entries()) {
    if (n < mac[i]) return "请刷新网页";
    if (n > mac[i]) return "请更新电脑版";
  }
}
