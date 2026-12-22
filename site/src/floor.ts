// 海底：聊过的话一层压一层沉在这里，越往下压得越实。常见问题就夹在层与层之间。
import { onChange } from "./prefs";
import { t } from "./i18n";

const LAYERS: { q: string; a: string }[] = [
  { q: "对话保存在哪里", a: "对话和设置保存在本机。发送给各 AI 的内容由对应服务商处理。" },
  { q: "使用群游需要哪些账号", a: "至少需要一个受支持的 AI 订阅，或一个 API 密钥。模型费用由对应服务商收取。" },
  { q: "是否支持第三方中转", a: "支持。填写接口地址和密钥即可，兼容 OpenAI 与 Anthropic 格式。" },
  { q: "已有的插件和 MCP 是否需要重新配置", a: "订阅账号沿用各自命令行工具中的现有配置。" },
  { q: "手机如何连接", a: "同一 Wi-Fi 下扫描二维码即可连接。不在同一网络时可使用远程连接，不需要自己的域名或服务器。" },
  { q: "支持哪些系统", a: "macOS 13 或更高版本，Apple 芯片。" },
];
const TALK = ["输入任务", "等待确认", "执行命令", "查看进度", "额度恢复", "任务暂停", "继续执行", "保存结果", "选择项目", "检查改动", "更新分工", "查看日志"];

export function initFloor() {
  const host = document.querySelector<HTMLElement>("#strata")!;
  const render = () => {
    const open = [...host.querySelectorAll("details")].findIndex((d) => d.open);
    host.replaceChildren(...LAYERS.map((l, i) => {
      const d = document.createElement("details"); d.open = i === open; d.style.setProperty("--deep", String(i / (LAYERS.length - 1)));
      const silt = Array.from({ length: 3 + i }, (_, r) => `<span>${Array.from({ length: 9 }, (_, k) => t(TALK[(i * 5 + r * 7 + k * 5) % TALK.length]!)).join(" · ")}</span>`).join("");
      d.innerHTML = `<summary><b></b><i class="silt" aria-hidden="true">${silt}</i></summary><p></p>`; d.querySelector("b")!.textContent = t(l.q); d.querySelector("p")!.textContent = t(l.a); return d;
    }));
  };
  render(); onChange(render);
}
