// 真界面在应用里靠外壳做的几件事。这里给一份不碰来访者电脑的：没有它，界面会当自己在浏览器里开发，把入口藏起来。
const host = (window.frameElement as HTMLIFrameElement).shoal!;
const tell = () => Promise.reject(Error(host.first.lang === "en" ? "Not available in this demo. It works in the app." : "官网里的演示做不到这一步，下载后可以用"));
window.shark = {
  key: "", ...(host.far ? { far: host.far } : {}),
  pickFolder: () => tell() as Promise<null>, pickFiles: async () => ["/Users/demo/Projects/weather/forecast.csv"], pathOf: f => `/Users/demo/Desktop/${f.name}`, keepImage: async () => "/Users/demo/Desktop/week-card.png",
  open() {}, openBrowser: async () => "ok", file: async () => "ok", run: async () => "ok", theme() {}, notify() {}, onGo() {},
};
localStorage.setItem("shark-theme-mode", host.first.night ? "dark" : "light");
document.documentElement.dataset.theme = host.first.night ? "black" : "white";
