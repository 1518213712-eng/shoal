import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket, WebSocketServer } from "ws";
import { buildAll } from "../build.mjs";
import { CdpClient, dispatchTouch, evalIn, launchChrome, sleep, waitFor } from "./chrome.mjs";
import {
  Channel,
  b64,
  ephemeral,
  newSecret,
  openHello,
  sealHello,
  text,
  utf8,
} from "../../shared/secure.ts";

const FRAME_JSON = 0;
const FRAME_JPEG = 1;
const CSP_HEADER =
  "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self' wss: ws:; manifest-src 'self'; img-src 'self' blob: data:; media-src blob:";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const phoneDist = path.join(rootDir, "phone", "dist");
const captureDir = path.join(rootDir, "shell", "capture");
const shotsDir = path.resolve(process.env.OUT || path.join(rootDir, "dist", "pocket", "three", "run"));

async function createFakeGateway() {
  const psk = newSecret();
  const sessionToken = b64(newSecret());
  const deviceId = b64(randomBytes(8));
  const deviceKey = new Uint8Array(randomBytes(32));
  const keep = { id: deviceId, key: b64(deviceKey) };

  const state = {
    psk,
    pskB64: b64(psk),
    token: sessionToken,
    keep,
    deviceKey,
    home: false,
    homeRequests: [],
    homeId: b64(randomBytes(8)),
    homeKey: new Uint8Array(randomBytes(32)),
    phoneConnections: 0,
    approved: false,
    blockRtc: false,
    forgetDevice: false,
    giveKeep: false,
    rejectBeforeHandshake: false,
    displays: [],
    currentDisplay: "",
    currentQuality: "sharp",
    hostWs: null,
    phoneWs: null,
    phoneChannel: null,
    hostReady: false,
    hostStopCount: 0,
    rests: 0,
    relaySerial: 0,
    relayOffset: 0,
    inputs: [],
    answers: [],
    acks: [],
    relayJpegCount: 0,
    phoneHelloCount: 0,
    phoneReconnectWithToken: 0,
    firstCipherFrames: [],
    deviceHellos: [],
    forgottenReplyCount: 0,
    handshakeRejectCount: 0,
    lastLook: null,
    lastLink: null,
  };

  const staticFiles = new Map([
    ["/", { file: path.join(phoneDist, "index.html"), type: "text/html; charset=utf-8" }],
    ["/index.html", { file: path.join(phoneDist, "index.html"), type: "text/html; charset=utf-8" }],
    ["/phone.js", { file: path.join(phoneDist, "phone.js"), type: "text/javascript; charset=utf-8" }],
    ["/phone.css", { file: path.join(phoneDist, "phone.css"), type: "text/css; charset=utf-8" }],
  ]);

  for (const name of ["manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png"]) {
    staticFiles.set("/" + name, { file: path.join(phoneDist, name), type: name.endsWith(".png") ? "image/png" : "application/manifest+json" });
  }

  const captureFiles = new Map([
    ["/capture/index.html", { file: path.join(captureDir, "index.html"), type: "text/html; charset=utf-8" }],
    [
      "/capture/dist/capture.js",
      { file: path.join(shotsDir, "capture.js"), type: "text/javascript; charset=utf-8" },
    ],
  ]);

  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
    const phoneEntry = /^\/f\/shoalserif-[\w-]+\.woff2$/.test(pathname)
      ? {file:path.join(phoneDist,pathname),type:"font/woff2"} : staticFiles.get(pathname);
    if (phoneEntry) {
      const data = await readFile(phoneEntry.file);
      res.writeHead(200, {
        "Content-Type": phoneEntry.type,
        "Content-Security-Policy": CSP_HEADER,
        "Referrer-Policy": "no-referrer",
        // 对齐电脑网关的静态字体响应。页面和远程内容一律不缓存。
        "Cache-Control": phoneEntry.type === "font/woff2"
          ? "public, max-age=31536000, immutable, no-transform" : "no-store",
        "X-Frame-Options": "DENY",
      });
      res.end(data);
      return;
    }
    const capEntry = captureFiles.get(pathname);
    if (capEntry) {
      const data = await readFile(capEntry.file);
      res.writeHead(200, { "Content-Type": capEntry.type, "Cache-Control": "no-store" });
      res.end(data);
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });

  const wss = new WebSocketServer({ noServer: true });

  function sendHost(msg) {
    if (state.hostWs && state.hostWs.readyState === WebSocket.OPEN) {
      state.hostWs.send(JSON.stringify(msg));
    }
  }

  function sendPhoneJson(msg) {
    if (state.phoneWs && state.phoneWs.readyState === WebSocket.OPEN && state.phoneChannel) {
      state.phoneWs.send(state.phoneChannel.seal(FRAME_JSON, utf8(JSON.stringify(msg))));
    }
  }

  function sendPhoneJpeg(bytes) {
    if (state.phoneWs && state.phoneWs.readyState === WebSocket.OPEN && state.phoneChannel) {
      state.relaySerial++;
      state.phoneWs.send(state.phoneChannel.seal(FRAME_JPEG, bytes));
    }
  }

  function startSessionForPhone(includeKeep = false) {
    const display = state.currentDisplay || state.displays[0]?.id || "fake-1";
    state.currentDisplay = display;
    state.relaySerial = state.relayOffset = 0;
    sendPhoneJson({
      t: "ok",
      token: state.token,
      mac: "MacBook Pro",
      lang: "zh",
      displays: state.displays,
      display,
      ice: [],
      ...(state.home ? { home: true } : {}),
      ...(includeKeep ? { keep: state.keep } : {}),
    });
    sendHost({ t: "start", display, quality: state.currentQuality, ice: [] });
  }

  server.on("upgrade", (req, socket, head) => {
    const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
    if (pathname !== "/remote/host" && pathname !== "/p") {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (pathname === "/remote/host") {
        state.hostWs = ws;
        ws.on("message", (data, isBinary) => {
          if (isBinary) {
            if (state.pauseFrames) return;
            state.relayJpegCount++;
            sendPhoneJpeg(new Uint8Array(data));
            return;
          }
          const msg = JSON.parse(data.toString());
          if (msg.t === "ready") {
            state.displays = msg.displays;
            state.currentDisplay = msg.displays[0]?.id || "";
            state.hostReady = true;
          } else if (msg.t === "rtc") {
            if (!state.blockRtc) sendPhoneJson(msg);
          } else if (msg.t === "look") {
            state.lastLook = msg;
            state.lastLink = msg.link;
            sendPhoneJson(msg);
          } else if (msg.t === "input") {
            state.inputs.push({ via: "webrtc", e: msg.e });
          } else if (msg.t === "failed") {
            console.error("[host failed]", msg.why);
          }
        });
        return;
      }

      // 手机端加密连接 /p
      state.phoneConnections++;
      let claiming = false;
      let channel = null;
      let confirmed = false;
      let connVia = "qr";
      let helloBody = null;
      ws.on("message", (data, isBinary) => {
        if (!channel) {
          if (state.rejectBeforeHandshake) {
            state.handshakeRejectCount++;
            ws.close();
            return;
          }
          const parsed = JSON.parse(data.toString());
          const hasDevice = typeof parsed?.d === "string" && parsed.d.length > 0;
          if (hasDevice) {
            claiming = state.homeKey && parsed.d === state.homeId;
            if (state.forgetDevice || (!claiming && parsed.d !== state.keep.id)) {
              state.forgottenReplyCount++;
              ws.send(JSON.stringify({ no: "forgotten" }));
              ws.close();
              return;
            }
            const devicePsk = claiming ? state.homeKey : state.deviceKey;
            const opened = openHello(devicePsk, "phone", parsed);
            if (!opened) {
              ws.close();
              return;
            }
            connVia = "device";
            helloBody = opened.body;
            state.phoneHelloCount++;
            state.deviceHellos.push({ d: parsed.d, body: opened.body });
            const mine = ephemeral();
            ws.send(JSON.stringify(sealHello(devicePsk, "mac", mine, {})));
            channel = new Channel("mac", devicePsk, mine, opened.key);
            return;
          }

          const opened = openHello(psk, "phone", parsed);
          if (!opened) {
            ws.close();
            return;
          }
          connVia = "qr";
          helloBody = opened.body;
          state.phoneHelloCount++;
          const mine = ephemeral();
          ws.send(JSON.stringify(sealHello(psk, "mac", mine, {})));
          channel = new Channel("mac", psk, mine, opened.key);
          return;
        }

        if (!isBinary) return;
        const frame = channel.open(new Uint8Array(data));
        if (!frame || frame.kind !== FRAME_JSON) {
          ws.close();
          return;
        }
        const msg = JSON.parse(text(frame.body));
        if (!confirmed) {
          // 收到第一帧能解开的密文才确认连上，与真实网关保持一致
          confirmed = true;
          state.firstCipherFrames.push({ via: connVia, kind: frame.kind, msg });
          state.phoneWs = ws;
          state.phoneChannel = channel;
          if (connVia === "device") {
            if (claiming) {
              state.homeKey = null;
              state.deviceKey = new Uint8Array(randomBytes(32));
              state.keep = { id: state.homeId, key: b64(state.deviceKey) };
            }
            startSessionForPhone(claiming);
          } else if (state.approved && helloBody?.token === state.token) {
            state.phoneReconnectWithToken++;
            startSessionForPhone(state.giveKeep);
          } else if (state.approved) {
            startSessionForPhone(false);
          } else {
            sendPhoneJson({ t: "wait" });
          }
        }
        switch (msg.t) {
          case "rtc":
            if (!state.blockRtc) sendHost(msg);
            break;
          case "relay":
            sendHost({ t: "relay" });
            break;
          case "ack":
            if (!state.acks.length) state.firstAck = performance.now();
            state.acks.push(msg.n);
            if (msg.n > state.relayOffset) sendHost({ t: "ack", n: msg.n - state.relayOffset });
            break;
          case "input":
            state.inputs.push({ via: "ws", e: msg.e });
            break;
          case "rest":
            state.rests++; sendHost({t:"stop"});
            break;
          case "look":
            state.relayOffset = state.relaySerial;
            if (msg.display) state.currentDisplay = msg.display;
            if (msg.quality) state.currentQuality = msg.quality;
            sendHost({
              t: "start",
              display: state.currentDisplay,
              quality: state.currentQuality,
              ice: [],
            });
            break;
          case "home":
            state.homeRequests.push(msg);
            break;
          case "answer":
            state.answers.push({ id: msg.id, ok: msg.ok, ...(msg.picks ? { picks: msg.picks } : {}) });
            break;
          case "ping":
            sendPhoneJson({ t: "pong", at: msg.at });
            break;
          case "bye":
            state.hostStopCount++;
            sendHost({ t: "stop" });
            break;
        }
      });
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  return {
    port,
    state,
    sendPhoneJpeg,
    approve() {
      state.approved = true;
      startSessionForPhone(false);
    },
    sendHome() {
      const code = state.homeId + "." + b64(state.homeKey);
      sendPhoneJson({ t: "home", code });
      return code;
    },
    pushAsks(list) {
      sendPhoneJson({ t: "asks", list });
    },
    dropPhone() {
      state.hostStopCount++;
      sendHost({ t: "stop" });
      if (state.phoneWs) {
        try {
          state.phoneWs.close();
        } catch {}
        state.phoneWs = null;
        state.phoneChannel = null;
      }
    },
    async close() {
      for (const client of wss.clients) {
        try {
          client.terminate();
        } catch {}
      }
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function saveShot(cdp, sid, filename) {
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }, sid);
  const full = path.join(shotsDir, filename);
  await writeFile(full, Buffer.from(data, "base64"));
  return full;
}

/** 正对着人的那张待确认卡片里的东西。 */
const ask = (sel = "") => `document.querySelector('#ask-track > .ask-card[data-front="true"]:not([data-leaving]) ${sel}')`;

async function main() {
  await buildAll(shotsDir);
  await mkdir(shotsDir, { recursive: true });

  const gw = await createFakeGateway();
  const userDataDir = await mkdtemp(path.join(os.tmpdir(), "sharkpool-phone-test-"));
  let chrome = null;
  let cdp = null;
  let unsupportedTargetId = null;
  const pageErrors = [];

  const cleanup = async () => {
    cdp?.close();
    if (chrome?.proc && chrome.proc.exitCode === null) {
      chrome.proc.kill("SIGTERM");
      await Promise.race([
        new Promise((r) => chrome.proc.once("exit", r)),
        sleep(2500).then(() => {
          if (chrome.proc.exitCode === null) chrome.proc.kill("SIGKILL");
        }),
      ]);
    }
    await gw.close();
    await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  };

  try {
    chrome = await launchChrome(userDataDir);
    cdp = new CdpClient(chrome.wsUrl);
    await cdp.connect();

    // 1. 打开采集窗口标签页 (?fake)
    const captureUrl = `http://127.0.0.1:${gw.port}/capture/index.html?fake&ws=${encodeURIComponent(
      `ws://127.0.0.1:${gw.port}/remote/host`,
    )}`;
    const { targetId: capTarget } = await cdp.send("Target.createTarget", { url: captureUrl });
    const { sessionId: capSid } = await cdp.send("Target.attachToTarget", {
      targetId: capTarget,
      flatten: true,
    });
    await cdp.send("Runtime.enable", {}, capSid);
    cdp.on(capSid, "Runtime.exceptionThrown", (p) => {
      pageErrors.push(`[capture] ${p.exceptionDetails?.text || "exception"}`);
    });

    await waitFor("采集窗口上报 ready", () => gw.state.hostReady);
    assert.equal(gw.state.displays.length, 2, "假采集源应返回 2 块屏幕");
    console.log("PASS 1/15 采集窗口就绪:", gw.state.displays.map((d) => d.name).join(", "));

    // 2. 打开手机标签页（390×844 触摸模拟）
    const phoneUrl = `http://127.0.0.1:${gw.port}/#${gw.state.pskB64}`;
    const { targetId: phoneTarget } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId: phoneSid } = await cdp.send("Target.attachToTarget", {
      targetId: phoneTarget,
      flatten: true,
    });
    await cdp.send("Page.enable", {}, phoneSid);
    await cdp.send("Runtime.enable", {}, phoneSid);
    await cdp.send("Log.enable", {}, phoneSid);
    await cdp.send(
      "Emulation.setDeviceMetricsOverride",
      { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
      phoneSid,
    );
    await cdp.send(
      "Emulation.setTouchEmulationEnabled",
      { enabled: true, maxTouchPoints: 5 },
      phoneSid,
    );

    cdp.on(phoneSid, "Runtime.exceptionThrown", (p) => {
      pageErrors.push(`[phone exception] ${p.exceptionDetails?.text || "exception"}`);
    });
    cdp.on(phoneSid, "Log.entryAdded", (p) => {
      if (p.entry?.level === "error") {
        pageErrors.push(`[phone log] ${p.entry.text}`);
      }
    });

    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `Object.defineProperty(navigator, "language", {value: "zh-CN"});`,
    }, phoneSid);
    await cdp.send("Page.navigate", { url: phoneUrl }, phoneSid);

    // 验证口令已从地址栏抹掉，且停在「等电脑前的人点允许」
    await waitFor("进入等待允许页", async () => {
      const txt = await evalIn(cdp, phoneSid, `document.getElementById("status-title")?.textContent`);
      return txt === "等电脑上点「允许」";
    });
    const currentHash = await evalIn(cdp, phoneSid, `location.hash`);
    assert.equal(currentHash, "", "口令必须从地址栏抹掉");
    assert.ok(gw.state.firstCipherFrames.length >= 1, "握手后第一帧必须是能解开的密文帧");
    assert.equal(gw.state.firstCipherFrames[0].via, "qr");
    assert.equal(gw.state.firstCipherFrames[0].msg.t, "ping", "握手后第一帧应为 ping");
    await saveShot(cdp, phoneSid, "01-wait.png");
    console.log("PASS 2/15 握手后立刻发密文第一帧并进入等待允许，地址栏口令已抹除");

    // 3. 电脑端点击允许 → WebRTC 直连出画面
    gw.approve();
    try {
      await waitFor("直连视频出画面", async () => {
        return await evalIn(
          cdp,
          phoneSid,
          `(() => {
            const v = document.getElementById("video");
            const s = document.getElementById("status-layer");
            const meta = document.getElementById("link-meta")?.textContent || "";
            return !v.hidden && v.videoWidth > 0 && v.readyState >= 2 && s.hidden && meta.includes("直连");
          })()`,
        );
      });
    } catch (err) {
      const diag = await evalIn(
        cdp,
        phoneSid,
        `(() => {
          const v = document.getElementById("video");
          const s = document.getElementById("status-layer");
          const c = document.getElementById("relay-canvas");
          return {
            videoHidden: v.hidden,
            videoWidth: v.videoWidth,
            videoHeight: v.videoHeight,
            readyState: v.readyState,
            paused: v.paused,
            hasSrcObject: Boolean(v.srcObject),
            statusHidden: s.hidden,
            statusTitle: document.getElementById("status-title")?.textContent,
            meta: document.getElementById("link-meta")?.textContent,
            canvasHidden: c.hidden,
            canvasW: c.width,
          };
        })()`,
      );
      console.error("DIAG phone:", diag, "gw:", {
        lastLook: gw.state.lastLook,
        lastLink: gw.state.lastLink,
        relayJpegCount: gw.state.relayJpegCount,
        pageErrors,
      });
      throw err;
    }
    await sleep(300);
    assert.equal(await evalIn(cdp, phoneSid, `localStorage.getItem("sp_remote_device")`), null, "只允许这一次的，不记钥匙");
    assert.ok(await evalIn(cdp, phoneSid, `document.querySelector("#btn-home").hidden`));
    await saveShot(cdp, phoneSid, "02-live-direct.png");
    console.log("PASS 3/15 批准后直连出画面，只允许一次的不记钥匙");

    // 4. 触控板手势：轻点、双击、单指滑动、长按 350ms 拖拽、双指右键、双指滚动、直接点
    const clearInputs = () => {
      gw.state.inputs.length = 0;
    };

    // 触控板模式下点画面、滑画面都不响应
    clearInputs();
    await dispatchTouch(cdp, phoneSid, "touchStart", [{ id: 1, x: 195, y: 160 }]);
    await sleep(40);
    await dispatchTouch(cdp, phoneSid, "touchEnd", []);
    await dispatchTouch(cdp, phoneSid, "touchStart", [{ id: 1, x: 195, y: 160 }]);
    await dispatchTouch(cdp, phoneSid, "touchMove", [{ id: 1, x: 240, y: 200 }]);
    await dispatchTouch(cdp, phoneSid, "touchEnd", []);
    await sleep(200);
    assert.equal(gw.state.inputs.length, 0, "触控板模式下画面不应响应");

    // 4a 轻点 → 左键单击
    clearInputs();
    await dispatchTouch(cdp, phoneSid, "touchStart", [{ id: 1, x: 195, y: 550 }]);
    await sleep(40);
    await dispatchTouch(cdp, phoneSid, "touchEnd", []);
    await waitFor("单击事件", () =>
      gw.state.inputs.some((x) => x.e.k === "click" && x.e.b === "left" && x.e.n === 1),
    );

    // 4b 连点第二下 → 双击 (n=2)
    await sleep(80);
    await dispatchTouch(cdp, phoneSid, "touchStart", [{ id: 1, x: 195, y: 550 }]);
    await sleep(40);
    await dispatchTouch(cdp, phoneSid, "touchEnd", []);
    await waitFor("双击事件", () =>
      gw.state.inputs.some((x) => x.e.k === "click" && x.e.b === "left" && x.e.n === 2),
    );

    // 4c 单指滑动 → 移动鼠标
    clearInputs();
    await dispatchTouch(cdp, phoneSid, "touchStart", [{ id: 1, x: 120, y: 570 }]);
    for (let i = 1; i <= 6; i++) {
      await sleep(16);
      await dispatchTouch(cdp, phoneSid, "touchMove", [{ id: 1, x: 120 + i * 18, y: 570 + i * 8 }]);
    }
    await dispatchTouch(cdp, phoneSid, "touchEnd", []);
    await waitFor("移动事件", () =>
      gw.state.inputs.some((x) => x.e.k === "move" && x.e.dx > 0 && x.e.dy > 0),
    );

    // 4d 按住 350ms 再滑 → 拖拽 (down → move → up)
    clearInputs();
    await dispatchTouch(cdp, phoneSid, "touchStart", [{ id: 1, x: 150, y: 570 }]);
    await sleep(410);
    await dispatchTouch(cdp, phoneSid, "touchMove", [{ id: 1, x: 210, y: 600 }]);
    await sleep(30);
    await dispatchTouch(cdp, phoneSid, "touchEnd", []);
    await waitFor("拖拽序列", () => {
      const kinds = gw.state.inputs.map((x) => x.e.k);
      return kinds.includes("down") && kinds.includes("move") && kinds.includes("up");
    });

    clearInputs();
    await dispatchTouch(cdp, phoneSid, "touchStart", [{ id: 1, x: 150, y: 570 }]);
    await sleep(410);
    await dispatchTouch(cdp, phoneSid, "touchMove", [{ id: 1, x: 210, y: 600 }]);
    await waitFor("开始拖动", () => gw.state.inputs.some(x => x.e.k === "down"));
    await dispatchTouch(cdp, phoneSid, "touchCancel", []);
    await waitFor("来电取消拖动要松手", () => gw.state.inputs.some(x => x.e.k === "up"));
    clearInputs();
    await dispatchTouch(cdp, phoneSid, "touchStart", [1,2,3].map(id => ({ id, x: 90 * id, y: 550 })));
    await dispatchTouch(cdp, phoneSid, "touchEnd", []);
    await sleep(150);
    assert.equal(gw.state.inputs.length, 0, "第三指取消，不能点到电脑");

    // 4e 双指轻点 → 右键
    clearInputs();
    await dispatchTouch(cdp, phoneSid, "touchStart", [
      { id: 1, x: 160, y: 570 },
      { id: 2, x: 230, y: 570 },
    ]);
    await sleep(50);
    await dispatchTouch(cdp, phoneSid, "touchEnd", []);
    await waitFor("双指右键", () =>
      gw.state.inputs.some((x) => x.e.k === "click" && x.e.b === "right"),
    );

    // 4f 双指滑动 → 滚动
    clearInputs();
    await dispatchTouch(cdp, phoneSid, "touchStart", [
      { id: 1, x: 160, y: 610 },
      { id: 2, x: 230, y: 610 },
    ]);
    for (let i = 1; i <= 5; i++) {
      await sleep(16);
      await dispatchTouch(cdp, phoneSid, "touchMove", [
        { id: 1, x: 160, y: 610 - i * 20 },
        { id: 2, x: 230, y: 610 - i * 20 },
      ]);
    }
    await dispatchTouch(cdp, phoneSid, "touchEnd", []);
    await waitFor("双指滚动", () =>
      gw.state.inputs.some((x) => x.e.k === "scroll" && Math.abs(x.e.dy) > 0),
    );

    // 双指滑动时间距跟着变（手指总会张开一点）→ 只滚动，不缩放；真捏合 → 只缩放，不滚动
    const zoomed = `!document.getElementById("btn-zoom").hidden`;
    const two = async (points) => {
      await dispatchTouch(cdp, phoneSid, "touchStart", points[0]);
      for (const p of points.slice(1)) {
        await sleep(16);
        await dispatchTouch(cdp, phoneSid, "touchMove", p);
      }
      await dispatchTouch(cdp, phoneSid, "touchEnd", []);
      await sleep(80);
    };
    const pair = (x1, y1, x2, y2) => [{ id: 1, x: x1, y: y1 }, { id: 2, x: x2, y: y2 }];
    const steps = [0, 1, 2, 3, 4, 5, 6];
    const drift = steps.map((i) => pair(160 - i * 4, 700 - i * 20, 230 + i * 4, 690 - i * 24));
    const spread = steps.map((i) => pair(175 - i * 14, 600, 215 + i * 14, 600));
    clearInputs();
    await two(drift);
    assert.equal(await evalIn(cdp, phoneSid, zoomed), false, "双指滑动不应缩放");
    assert.ok(gw.state.inputs.length > 0 && gw.state.inputs.every((x) => x.e.k === "scroll"), "双指滑动只发滚动");
    clearInputs();
    await two(spread);
    assert.equal(await evalIn(cdp, phoneSid, zoomed), true, "捏合应放大");
    assert.equal(gw.state.inputs.length, 0, "捏合不应发给电脑");
    const scale = await evalIn(cdp, phoneSid, `document.getElementById("btn-zoom").textContent`);
    await two(drift);
    assert.equal(await evalIn(cdp, phoneSid, `document.getElementById("btn-zoom").textContent`), scale, "放大后双指滑动不应改变倍数");
    await two([...spread].reverse());
    assert.equal(await evalIn(cdp, phoneSid, zoomed), false, "捏回去应回到整屏");
    // 触控板按住再原地松手 → 右键
    clearInputs();
    await dispatchTouch(cdp, phoneSid, "touchStart", [{ id: 1, x: 195, y: 550 }]);
    await sleep(430);
    await dispatchTouch(cdp, phoneSid, "touchEnd", []);
    await waitFor("触控板按住右键", () => gw.state.inputs.map((x) => `${x.e.k}${x.e.b ?? ""}`).join() === "clickright");

    // 4g 横过来就是触屏 → 绝对坐标 + 单击，并闪一句提示
    const turn = (width, height) => cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true }, phoneSid);
    const hint = `[document.getElementById("turn-hint").dataset.on, document.getElementById("turn-hint").textContent].join()`;
    await turn(844, 390);
    await waitFor("横屏提示", async () => (await evalIn(cdp, phoneSid, hint)) === "true,触屏：直接点按画面");
    await sleep(250);
    await saveShot(cdp, phoneSid, "02a-turn-hint.png");
    clearInputs();
    await dispatchTouch(cdp, phoneSid, "touchStart", [{ id: 1, x: 376, y: 195 }]);
    await sleep(40);
    await dispatchTouch(cdp, phoneSid, "touchEnd", []);
    await waitFor("直接点绝对定位与单击", () => {
      const hasTo = gw.state.inputs.some((x) => x.e.k === "to" && x.e.x > 0.4 && x.e.x < 0.6);
      const hasClick = gw.state.inputs.some((x) => x.e.k === "click" && x.e.b === "left");
      return hasTo && hasClick;
    });
    // 画面外的黑边不响应
    clearInputs();
    await dispatchTouch(cdp, phoneSid, "touchStart", [{ id: 1, x: 20, y: 195 }]);
    await sleep(40);
    await dispatchTouch(cdp, phoneSid, "touchEnd", []);
    await sleep(200);
    assert.equal(gw.state.inputs.length, 0, "触屏模式下黑边不应响应");
    // 按住再滑 → 拖拽；按住再松手 → 右键
    await dispatchTouch(cdp, phoneSid, "touchStart", [{ id: 1, x: 376, y: 195 }]);
    await sleep(480);
    await dispatchTouch(cdp, phoneSid, "touchMove", [{ id: 1, x: 421, y: 215 }]);
    await dispatchTouch(cdp, phoneSid, "touchEnd", []);
    await waitFor("触屏拖拽", () => gw.state.inputs.map((x) => x.e.k).join() === "to,down,to,up");
    clearInputs();
    await dispatchTouch(cdp, phoneSid, "touchStart", [{ id: 1, x: 376, y: 195 }]);
    await sleep(480);
    await dispatchTouch(cdp, phoneSid, "touchEnd", []);
    await waitFor("触屏右键", () => gw.state.inputs.map((x) => `${x.e.k}${x.e.b ?? ""}`).join() === "to,clickright");
    await saveShot(cdp, phoneSid, "02b-touch.png");
    // 4h 直接点模式单指上下滑 → 滚轮，不点击
    clearInputs();
    await dispatchTouch(cdp, phoneSid, "touchStart", [{ id: 1, x: 376, y: 195 }]);
    for (const y of [180, 160, 140]) {
      await sleep(20);
      await dispatchTouch(cdp, phoneSid, "touchMove", [{ id: 1, x: 376, y }]);
    }
    await dispatchTouch(cdp, phoneSid, "touchEnd", []);
    await waitFor("直接点单指滚动", () =>
      gw.state.inputs.some((x) => x.e.k === "to") &&
      gw.state.inputs.some((x) => x.e.k === "scroll" && x.e.dy < 0) &&
      !gw.state.inputs.some((x) => x.e.k === "click" || x.e.k === "move"),
    );
    await turn(390, 844);
    await waitFor("竖屏提示", async () => (await evalIn(cdp, phoneSid, hint)) === "true,触控板：在下方滑动和点按");
    await waitFor("提示自己收起", async () => (await evalIn(cdp, phoneSid, hint)).startsWith("false"));
    console.log("PASS 4/15 触控板（单击/双击/滑动/拖拽/双指右键/双指滚动）与直接点模式均核对通过");

    // 5. 键盘：中文输入法（选好词才发）、删除/回车、快捷键、三态修饰键
    clearInputs();
    await evalIn(cdp, phoneSid, `document.getElementById("btn-kb").click()`);
    await waitFor("快捷键条展开且输入框聚焦", () =>
      evalIn(
        cdp,
        phoneSid,
        `!document.getElementById("keybar").hidden && document.activeElement?.id === "ime-input"`,
      ),
    );
    await saveShot(cdp, phoneSid, "03-keyboard.png");

    // 模拟中文输入法：组合中不发，选词结束才发
    await evalIn(
      cdp,
      phoneSid,
      `(() => {
        const el = document.getElementById("ime-input");
        el.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
        el.value = "\\u200bnihao";
        el.dispatchEvent(new InputEvent("input", { inputType: "insertCompositionText", isComposing: true, data: "nihao" }));
      })()`,
    );
    await sleep(120);
    assert.equal(gw.state.inputs.length, 0, "中文输入法未选词时不应提前发送");

    await evalIn(
      cdp,
      phoneSid,
      `(() => {
        const el = document.getElementById("ime-input");
        el.value = "\\u200b你好鲨鱼池";
        el.dispatchEvent(new CompositionEvent("compositionend", { data: "你好鲨鱼池" }));
        el.dispatchEvent(new InputEvent("input", { inputType: "insertLineBreak" }));
        el.value = "你好鲨鱼池";
        el.dispatchEvent(new InputEvent("input", { inputType: "insertFromComposition", data: "你好鲨鱼池" }));
      })()`,
    );
    await waitFor("中文选词文本到达", () =>
      gw.state.inputs.some((x) => x.e.k === "text" && x.e.s === "你好鲨鱼池"),
    );

    await sleep(100);
    assert.equal(gw.state.inputs.length, 1, "选词不多发回车或重复文字");

    // 模拟 iOS 删除占位符触发 Backspace 和回车 Enter
    clearInputs();
    await evalIn(
      cdp,
      phoneSid,
      `(() => {
        const el = document.getElementById("ime-input");
        el.value = "";
        el.dispatchEvent(new InputEvent("input", { inputType: "deleteContentBackward" }));
        el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
      })()`,
    );
    await waitFor("删除与回车键到达", () => {
      const keys = gw.state.inputs.filter((x) => x.e.k === "key").map((x) => x.e.key);
      return keys.includes("Backspace") && keys.includes("Enter");
    });

    // 快捷键 ⌘C、⌘空格，以及修饰键「按一次 / 锁住」
    clearInputs();
    await evalIn(
      cdp,
      phoneSid,
      `(() => {
        document.querySelector('[data-key="c"][data-mods="cmd"]').click();
        document.getElementById("btn-cmd-space").click();
        const shiftBtn = document.querySelector('[data-mod="shift"]');
        shiftBtn.click(); // 按一次
        document.querySelector('[data-key="Tab"]').click();
        const cmdBtn = document.querySelector('[data-mod="cmd"]');
        cmdBtn.click(); // 按一次
        cmdBtn.click(); // 锁住
        document.querySelector('[data-key="ArrowLeft"]').click();
        document.querySelector('[data-key="ArrowRight"]').click();
        cmdBtn.click(); // 解锁
      })()`,
    );
    await waitFor("快捷键与修饰键全部到达", () => gw.state.inputs.length >= 5);
    const keyMsgs = gw.state.inputs.map((x) => x.e);
    assert.ok(keyMsgs.some((m) => m.k === "key" && m.key === "c" && m.mods?.includes("cmd")), "⌘C");
    assert.ok(keyMsgs.some((m) => m.k === "key" && m.key === "Space" && m.mods?.includes("cmd")), "⌘空格");
    assert.ok(keyMsgs.some((m) => m.k === "key" && m.key === "Tab" && m.mods?.includes("shift")), "⇧Tab");
    assert.ok(keyMsgs.some((m) => m.k === "key" && m.key === "ArrowLeft" && m.mods?.includes("cmd")), "锁住⌘+←");
    assert.ok(keyMsgs.some((m) => m.k === "key" && m.key === "ArrowRight" && m.mods?.includes("cmd")), "锁住⌘+→");
    const shiftState = await evalIn(
      cdp,
      phoneSid,
      `document.querySelector('[data-mod="shift"]').dataset.state`,
    );
    assert.equal(shiftState, "off", "按一次的修饰键用完应自动弹起");
    await evalIn(cdp, phoneSid, `document.getElementById("btn-kb-hide").click()`);
    console.log("PASS 5/15 中文输入法、删除/回车、快捷键与三态修饰键核对通过");

    // 6. 「等你点头」横条 + 多屏切换 + 横屏适配截图
    gw.pushAsks([
      {
        id: "ask-1",
        who: "Claude",
        title: "在终端运行单元测试",
        detail: "执行 vitest run 检查远程网关握手和输入校验",
      },
    ]);
    await waitFor("等你点头横条出现", () =>
      evalIn(cdp, phoneSid, `!document.getElementById("ask-bar").hidden`),
    );
    await sleep(220);
    await saveShot(cdp, phoneSid, "04-ask-banner.png");

    // 横屏视角检查（844×390）
    await cdp.send(
      "Emulation.setDeviceMetricsOverride",
      { width: 844, height: 390, deviceScaleFactor: 2, mobile: true },
      phoneSid,
    );
    await sleep(220);
    await saveShot(cdp, phoneSid, "05-landscape.png");
    const look = `[document.getElementById("app").dataset.mode, document.getElementById("pad").hidden, getComputedStyle(document.getElementById("topbar")).display].join()`;
    assert.equal(await evalIn(cdp, phoneSid, look), "direct,true,none", "横屏只有触屏，没有顶栏");
    const rail = `(() => { const s = document.getElementById("stage").getBoundingClientRect(); return ["btn-more", "btn-display", "btn-progress", "btn-kb"].every((id) => { const r = document.getElementById(id).getBoundingClientRect(); return r.width > 40 && r.height >= 44 && r.left >= s.right && r.bottom <= innerHeight; }); })()`;
    assert.equal(await evalIn(cdp, phoneSid, rail), true, "按钮都在右边那列，不压画面");
    await cdp.send(
      "Emulation.setDeviceMetricsOverride",
      { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
      phoneSid,
    );
    await sleep(150);
    assert.equal(await evalIn(cdp, phoneSid, look), "trackpad,false,block", "转回竖屏恢复触控板");

    // 转屏后旧位置的点按不算，等卡片重新稳定。
    await evalIn(cdp, phoneSid, `${ask(".ask-allow")}.click()`);
    await sleep(850);
    assert.equal(gw.state.answers.length, 0);
    // 点「允许一次」
    await evalIn(cdp, phoneSid, `${ask(".ask-allow")}.click()`);
    await waitFor("收到允许回复", () =>
      gw.state.answers.some((a) => a.id === "ask-1" && a.ok === true),
    );

    // 按着按钮时请求同号换内容，哪怕按到保护期过去再抬手，也不答新请求。
    await sleep(900);
    const change = title => gw.pushAsks([{id:"replace",who:"Codex",title}]);
    change("first");
    await waitFor("第一版",()=>evalIn(cdp,phoneSid,`${ask(".ask-title")}?.textContent==="first"`));
    await sleep(850);
    const atButton = await evalIn(cdp,phoneSid,`(()=>{const b=${ask(".ask-allow")}.getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2,id:1}})()`);
    await dispatchTouch(cdp, phoneSid, "touchStart", [atButton]);
    change("second");
    await waitFor("第二版",()=>evalIn(cdp,phoneSid,`${ask(".ask-title")}?.textContent==="second"`));
    await sleep(850);
    await dispatchTouch(cdp, phoneSid, "touchEnd", []);
    await sleep(150);
    assert.ok(!gw.state.answers.some(a=>a.id==="replace"));
    gw.pushAsks([]);

    // 长命令先核对，完整内容包含最后一项，双击不跨条目。
    await sleep(510);
    gw.pushAsks([{id:"full",who:"Codex",project:"壁纸生成",title:"检查输出",detail:"检查图片尺寸\n".repeat(50)+"--final"},
      {id:"disabled",who:"Claude",title:"长请求",desktopOnly:true}]);
    await waitFor("等待完整内容按钮",()=>evalIn(cdp,phoneSid,`${ask(".ask-allow")}.textContent==="先核对详情"`));
    await evalIn(cdp,phoneSid,`${ask(".ask-allow")}.click()`);
    const reviewed=await evalIn(cdp,phoneSid,`${ask()}.dataset.open==="true" && ${ask(".ask-detail")}.textContent.endsWith("--final")`);
    assert.ok(reviewed && !gw.state.answers.some(a=>a.id==="full"));
    await sleep(610);
    await evalIn(cdp,phoneSid,`${ask(".ask-allow")}.click()`);
    assert.ok(await evalIn(cdp,phoneSid,`${ask(".ask-body")}.scrollTop > 0`), "内容还没看全只能继续翻");
    await evalIn(cdp,phoneSid,`${ask(".ask-body")}.scrollTop = 99999`);
    await sleep(850);
    await evalIn(cdp,phoneSid,`${ask(".ask-allow")}.click();${ask(".ask-deny")}?.click()`);
    await waitFor("只确认当前一项",()=>gw.state.answers.some(a=>a.id==="full"&&a.ok));
    assert.ok(!gw.state.answers.some(a=>a.id==="disabled"));
    assert.ok(await evalIn(cdp,phoneSid,`${ask(".ask-allow")}.disabled`));
    gw.pushAsks([]);
    console.log("PASS 长请求展开核对、连点保护和超长请求限制");

    // 选择题：收起时不露选项，点开才列；单选点一下就是回答，多选先勾再确认
    await sleep(510);
    const byText = (sel, s) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.offsetParent && x.textContent.includes(${JSON.stringify(s)}))`;
    const options = [{ title: "首页最上面", why: "一打开就看到，当天的往下挪", best: true }, { title: "当天天气下面", why: "不动现在的布局" }, { title: "单独一页" }];
    gw.pushAsks([{ id: "pick", who: "Claude", project: "天气小站", title: "七天的卡片放在哪儿？", question: true, desktopOnly: true, options }]);
    await waitFor("选择题只露出看选项", () => evalIn(cdp, phoneSid, `${ask(".ask-allow")}.textContent === "看选项" && !${byText(".ask-option", "")} && ${ask(".ask-deny")}.hidden`));
    await saveShot(cdp, phoneSid, "04-choice-folded.png");
    await evalIn(cdp, phoneSid, `${ask(".ask-allow")}.click(); ${byText(".ask-option", "单独一页")}.click()`);
    await sleep(560);
    assert.ok(!gw.state.answers.some((a) => a.id === "pick"), "展开的同时点到的不算");
    await saveShot(cdp, phoneSid, "04-choice-open.png");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 844, height: 390, deviceScaleFactor: 2, mobile: true }, phoneSid);
    await sleep(250);
    await saveShot(cdp, phoneSid, "05-choice-landscape.png");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, phoneSid);
    await sleep(560);
    await evalIn(cdp, phoneSid, `${byText(".ask-option", "当天天气下面")}.click()`);
    await waitFor("收到选的那一项", () => gw.state.answers.some((a) => a.id === "pick" && a.ok && a.picks?.join() === "当天天气下面"));
    await sleep(510);
    gw.pushAsks([{ id: "many", who: "Claude", title: "先上哪几样？", question: true, desktopOnly: true, multi: true, options }]);
    await waitFor("多选题出现", () => evalIn(cdp, phoneSid, `${ask(".ask-allow")}.textContent === "看选项"`));
    await evalIn(cdp, phoneSid, `${ask(".ask-allow")}.click()`);
    await sleep(820);
    assert.ok(await evalIn(cdp, phoneSid, `${ask(".ask-allow")}.disabled && ${ask(".ask-deny")}.textContent === "都不选"`));
    await evalIn(cdp, phoneSid, `${byText(".ask-option", "首页最上面")}.click(); ${byText(".ask-option", "单独一页")}.click()`);
    assert.equal(await evalIn(cdp, phoneSid, `${ask(".ask-allow")}.textContent`), "确认已选 2 项");
    await saveShot(cdp, phoneSid, "04-choice-multi.png");
    await evalIn(cdp, phoneSid, `${ask(".ask-allow")}.click()`);
    await waitFor("收到选的两项", () => gw.state.answers.some((a) => a.id === "many" && a.ok && a.picks?.join() === "首页最上面,单独一页"));
    await sleep(510);
    gw.pushAsks([{ id: "own", who: "Claude", title: "这个页面叫什么名字？", question: true, desktopOnly: true }]);
    await waitFor("没有选项的回电脑上答", () => evalIn(cdp, phoneSid, `${ask(".ask-allow")}.textContent === "在电脑上回答" && ${ask(".ask-allow")}.disabled && ${ask(".ask-deny")}.hidden`));
    gw.pushAsks([]);
    console.log("PASS 选择题：收起不露选项、单选、多选、要自己写的回电脑上答");

    // 切到第二块屏幕
    await evalIn(cdp, phoneSid, `document.getElementById("btn-display").click()`);
    await waitFor("切屏到 fake-2", () => gw.state.lastLook?.display === "fake-2");
    const size = `document.getElementById("video").videoWidth`;
    await waitFor("第二块屏幕出画面", async () => (await evalIn(cdp, phoneSid, size)) === 1440);
    await evalIn(cdp, phoneSid, `document.getElementById("btn-quality").click(); ${byText(".panel-content .choice", "流畅")}.click()`);
    await waitFor("流畅档缩到长边 1280", async () => (await evalIn(cdp, phoneSid, size)) === 1280);
    await evalIn(cdp, phoneSid, `document.getElementById("btn-quality").click(); ${byText(".panel-content .choice", "清晰")}.click()`);
    await waitFor("清晰档恢复", async () => (await evalIn(cdp, phoneSid, size)) === 1440);
    console.log("PASS 6/15 等你点头审批、横屏适配与多屏切换通过");

    // 7. 断线自动重连（带 token 直接接上，不再等允许）
    const prevTokenReconnect = gw.state.phoneReconnectWithToken;
    gw.state.giveKeep = true;
    await evalIn(cdp, phoneSid, `document.getElementById("btn-progress").click()`);
    await sleep(450);
    gw.dropPhone();
    await waitFor("进入重连提示状态", () =>
      evalIn(
        cdp,
        phoneSid,
        `[document.getElementById("turn-hint"), document.getElementById("status-title")].some((el) => el.textContent === "断了，正在重连")`,
      ),
    );
    await saveShot(cdp, phoneSid, "07-reconnecting.png");
    await waitFor("自动携带 token 重连并恢复直连画面", async () => {
      if (gw.state.phoneReconnectWithToken <= prevTokenReconnect) return false;
      return await evalIn(
        cdp,
        phoneSid,
        `(() => {
          const v = document.getElementById("video");
          const s = document.getElementById("status-layer");
          return !v.hidden && v.videoWidth > 0 && s.hidden;
        })()`,
      );
    });
    const savedDeviceAfterOk = await evalIn(cdp, phoneSid, `localStorage.getItem("sp_remote_device")`);
    assert.ok(savedDeviceAfterOk, "收到带 keep 的 ok 后应写入 localStorage");
    assert.deepEqual(JSON.parse(savedDeviceAfterOk), gw.state.keep, "存进 localStorage 的设备信息应与 keep 一致");
    assert.ok(await evalIn(cdp, phoneSid, `document.getElementById("progress-layer").dataset.open === "true"`), "断一下网，进度面板不该被关掉");
    await evalIn(cdp, phoneSid, `document.getElementById("btn-progress-close").click()`);
    await sleep(450);
    console.log("PASS 7/15 断线后携带 token 自动重连并恢复画面，电脑给了钥匙就记住");

    // 8. 屏蔽 WebRTC，验证中转首帧和累计回执。
    const relayT0 = performance.now();
    gw.state.blockRtc = true;
    gw.state.relayJpegCount = 0;
    gw.state.acks.length = 0;
    clearInputs();
    gw.dropPhone();

    const helloBefore8 = gw.state.deviceHellos.length;
    await waitFor(
      "强制中转出画面并回传 ack",
      async () => {
        if (gw.state.relayJpegCount < 2 || gw.state.acks.length < 2) return false;
        return await evalIn(
          cdp,
          phoneSid,
          `(() => {
            const c = document.getElementById("relay-canvas");
            const s = document.getElementById("status-layer");
            const meta = document.getElementById("link-meta")?.textContent || "";
            if (c.hidden || !s.hidden || !meta.includes("中转")) return false;
            return c.width > 0 && c.height > 0;
          })()`,
        );
      },
      18000,
    );

    assert.ok(gw.state.deviceHellos.length > helloBefore8, "拿到钥匙以后断线，用钥匙重连，不再用作废的口令");
    // 在中转模式下再轻点一次，验证输入改走 WebSocket 密文通路
    console.log("METRIC reconnectToFirstAckMs="+Math.round(gw.state.firstAck-relayT0));
    await dispatchTouch(cdp, phoneSid, "touchStart", [{ id: 1, x: 195, y: 550 }]);
    await sleep(40);
    await dispatchTouch(cdp, phoneSid, "touchEnd", []);
    await waitFor("中转模式下输入走 WebSocket 到达", () =>
      gw.state.inputs.some((x) => x.via === "ws" && x.e.k === "click"),
    );

    await sleep(200);
    await saveShot(cdp, phoneSid, "08-live-relay.png");

    // 解码比中继帧间隔长时，桌面静止后的最后一帧也必须送达。
    gw.state.pauseFrames = true;
    await sleep(360);
    const samples = await evalIn(cdp, phoneSid, `(() => {
      const original = window.createImageBitmap;
      window.__originalBitmap = original;
      window.createImageBitmap = async (...args) => {
        const im = await original.call(window, ...args);
        await new Promise(r => setTimeout(r, 240));
        return im;
      };
      const c = document.createElement("canvas"), g = c.getContext("2d");
      c.width = c.height = 24;
      return ["red", "blue"].map(color => {
        g.fillStyle = color; g.fillRect(0,0,24,24);
        return c.toDataURL("image/jpeg").split(",")[1];
      });
    })()`);
    const beforeAcks = gw.state.acks.length;
    gw.sendPhoneJpeg(Buffer.from(samples[0], "base64"));
    await sleep(90);
    gw.sendPhoneJpeg(Buffer.from(samples[1], "base64"));
    await waitFor("忙时保留最新蓝帧", async () => gw.state.acks.length >= beforeAcks + 2, 3000);
    const pixel = await evalIn(cdp, phoneSid, 'Array.from(document.getElementById("relay-canvas").getContext("2d").getImageData(5,5,1,1).data)');
    const acks = gw.state.acks.slice(beforeAcks);
    assert.ok(pixel[2] > 240 && pixel[0] < 16, "应显示蓝色末帧");
    assert.ok(acks[1] > acks[0], "确认序号必须递增");
    console.log("PASS 慢解码末帧", pixel, "确认序号", acks);
    // 相同尺寸的连续画面，只该动视频层。标记普通状态更新，避免把心跳误计在内。
    await evalIn(cdp, phoneSid, `(() => {
      window.createImageBitmap = window.__originalBitmap;
      window.__writes = 0;
      window.__observer = new MutationObserver(list => { window.__writes += list.length });
      for (const id of ["mac-name","quality-label","progress-label"]) window.__observer.observe(document.getElementById(id),{childList:true});
    })()`);
    const frameCount = 16, warm = gw.state.acks.length;
    for (let i=0;i<frameCount;i++) {
      gw.sendPhoneJpeg(Buffer.from(samples[i%2],"base64"));
      await waitFor("连续帧确认",()=>gw.state.acks.length > warm+i,2000,12);
    }
    const writes = await evalIn(cdp,phoneSid,"window.__observer.disconnect(); window.__writes");
    console.log("METRIC frames="+frameCount+" unrelatedWrites="+writes);
    assert.ok(writes < frameCount, "不能随每帧重新绘制工具栏");
    const previousSerial = gw.state.acks.at(-1);
    const previousConnections = gw.state.phoneConnections;
    await evalIn(cdp,phoneSid,'window.dispatchEvent(new Event("pagehide"));window.dispatchEvent(new Event("pagehide"))');
    await waitFor("后台只暂停一次",()=>gw.state.rests===1,3000);
    assert.ok(await evalIn(cdp,phoneSid,'!document.getElementById("hold-canvas").hidden && document.getElementById("hold-canvas").width>0 && document.getElementById("status-layer").hidden'), "切到后台时留住最后一帧，回来不黑屏");
    gw.state.pauseFrames = false;
    await evalIn(cdp,phoneSid,'window.dispatchEvent(new Event("pageshow"))');
    await waitFor("回前台后中转至少连续出三帧",()=>gw.state.acks.at(-1)>=previousSerial+3,9000);
    assert.equal(gw.state.phoneConnections, previousConnections, "正常回前台应保留连接");
    assert.ok(await evalIn(cdp,phoneSid,'document.getElementById("status-layer").hidden && !document.getElementById("relay-canvas").hidden'));
    console.log("PASS 后台恢复保留连接和中转编号");

    // 主动点「断开」，确认采集窗口收到 stop，且扫码断开不显示重连按钮、不删 localStorage 里的设备
    const prevStops = gw.state.hostStopCount;
    await evalIn(cdp, phoneSid, `document.getElementById("btn-disconnect").click()`);
    await waitFor("断开后停止采集", () => gw.state.hostStopCount > prevStops);
    const qrDisconnectState = await evalIn(
      cdp,
      phoneSid,
      `({
        title: document.getElementById("status-title")?.textContent,
        btnHidden: document.getElementById("btn-status-action").hidden,
        dev: localStorage.getItem("sp_remote_device"),
      })`,
    );
    assert.equal(qrDisconnectState.title, "已断开连接");
    // 这一次是扫码连的，但电脑已经记住了这台手机：断开以后能直接重连
    assert.equal(qrDisconnectState.btnHidden, false, "已经被记住的手机，断开后要有重连按钮");
    assert.ok(qrDisconnectState.dev, "断开不应删除 localStorage 里的记住设备");
    console.log(
      `PASS 8/15 强制中转出画面通过（收到 ${gw.state.relayJpegCount} 帧 JPEG，回传 ${gw.state.acks.length} 次 ack，WebSocket 输入正常）`,
    );

    // 9. 重新打开不带 #口令 的网址：走记住的设备钥匙（Hello 带 d 且无 token），首帧密文后出画面
    gw.state.blockRtc = false;
    const prevDevHellos = gw.state.deviceHellos.length;
    const prevFirstFrames = gw.state.firstCipherFrames.length;
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${gw.port}/` }, phoneSid);
    await waitFor("记住的手机直接连上并出画面", async () => {
      if (gw.state.deviceHellos.length <= prevDevHellos) return false;
      return await evalIn(
        cdp,
        phoneSid,
        `(() => {
          const v = document.getElementById("video");
          const s = document.getElementById("status-layer");
          return !v.hidden && v.videoWidth > 0 && v.readyState >= 2 && s.hidden;
        })()`,
      );
    });
    const lastDevHello = gw.state.deviceHellos.at(-1);
    assert.equal(lastDevHello.d, gw.state.keep.id, "设备 Hello 必须带明文字段 d");
    assert.equal(lastDevHello.body.token, undefined, "用设备钥匙时 Hello 不应带 token");
    assert.ok(gw.state.firstCipherFrames.length > prevFirstFrames, "设备握手后应立刻发第一帧密文");
    const lastFirstFrame = gw.state.firstCipherFrames.at(-1);
    assert.equal(lastFirstFrame.via, "device");
    assert.equal(lastFirstFrame.msg.t, "ping", "设备握手后第一帧应为 ping");
    await sleep(200);
    await saveShot(cdp, phoneSid, "09-device-live.png");
    console.log("PASS 9/15 不带 #口令 重新打开：Hello 带 d 用设备钥匙解开，首帧密文后直连出画面");

    // 10. 设备钥匙连上后点「断开」：保留 localStorage，出现「重新连接」按钮，点了能重连
    const prevStopsDev = gw.state.hostStopCount;
    const prevDevHellos10 = gw.state.deviceHellos.length;
    await evalIn(cdp, phoneSid, `document.getElementById("btn-disconnect").click()`);
    await waitFor("设备断开后停止采集", () => gw.state.hostStopCount > prevStopsDev);
    const devDisconnectState = await evalIn(
      cdp,
      phoneSid,
      `({
        title: document.getElementById("status-title")?.textContent,
        btnHidden: document.getElementById("btn-status-action").hidden,
        btnText: document.getElementById("btn-status-action")?.textContent,
        dev: localStorage.getItem("sp_remote_device"),
      })`,
    );
    assert.equal(devDisconnectState.title, "已断开连接");
    assert.equal(devDisconnectState.btnHidden, false, "设备断开后应显示重新连接按钮");
    assert.equal(devDisconnectState.btnText, "重新连接");
    assert.deepEqual(JSON.parse(devDisconnectState.dev), gw.state.keep, "设备断开后不能删除 localStorage");
    await evalIn(cdp, phoneSid, `document.getElementById("btn-status-action").click()`);
    await waitFor("点击重新连接后恢复画面", async () => {
      if (gw.state.deviceHellos.length <= prevDevHellos10) return false;
      return await evalIn(
        cdp,
        phoneSid,
        `(() => {
          const v = document.getElementById("video");
          const s = document.getElementById("status-layer");
          return !v.hidden && v.videoWidth > 0 && s.hidden;
        })()`,
      );
    });
    console.log("PASS 10/15 设备断开后保留 localStorage 并提供「重新连接」，点击后恢复画面");

    // 11. 设备钥匙连不上（握手前连续被断开）：进 away 状态且自动重试，不落入 bad-secret
    gw.state.rejectBeforeHandshake = true;
    gw.state.handshakeRejectCount = 0;
    gw.dropPhone();
    await waitFor("握手前连续被断开仍保持 away 状态", async () => {
      if (gw.state.handshakeRejectCount < 2) return false;
      return await evalIn(
        cdp,
        phoneSid,
        `(() => {
          const title = document.getElementById("status-title")?.textContent || "";
          const desc = document.getElementById("status-desc")?.textContent || "";
          return title === "无法连接电脑" && desc.includes("允许记住的手机随时连接") && desc.includes("自动重试");
        })()`,
      );
    });
    const devStillSaved = await evalIn(cdp, phoneSid, `localStorage.getItem("sp_remote_device")`);
    assert.ok(devStillSaved, "away 状态不能删除 localStorage 里的设备");
    await saveShot(cdp, phoneSid, "10-away.png");
    gw.state.rejectBeforeHandshake = false;
    await waitFor("电脑恢复后 away 自动重试连上并出画面", () =>
      evalIn(
        cdp,
        phoneSid,
        `(() => {
          const v = document.getElementById("video");
          const s = document.getElementById("status-layer");
          return !v.hidden && v.videoWidth > 0 && s.hidden;
        })()`,
      ),
    );
    console.log("PASS 11/15 设备连不上时进入 away（不误判口令失效），恢复后自动重试出画面");

    // 12. 电脑对带 d 的 Hello 回明文 {"no":"forgotten"}：删 localStorage、进 forgotten、不再重连
    gw.state.forgetDevice = true;
    gw.state.forgottenReplyCount = 0;
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${gw.port}/` }, phoneSid);
    await waitFor("进入 forgotten 状态页", () =>
      evalIn(
        cdp,
        phoneSid,
        `(() => {
          const title = document.getElementById("status-title")?.textContent || "";
          const desc = document.getElementById("status-desc")?.textContent || "";
          return title === "电脑不认这部手机了" && desc.includes("重新扫一次码");
        })()`,
      ),
    );
    const forgottenState = await evalIn(
      cdp,
      phoneSid,
      `({
        dev: localStorage.getItem("sp_remote_device"),
        btnText: document.getElementById("btn-status-action").textContent,
      })`,
    );
    assert.equal(forgottenState.dev, null, "收到 forgotten 后必须删除 localStorage 里的设备");
    assert.equal(forgottenState.btnText, "看怎么重新扫码", "forgotten 状态不提供重连，只说怎么重新扫");
    await evalIn(cdp, phoneSid, `document.getElementById("btn-status-action").click()`);
    assert.ok(await evalIn(cdp, phoneSid, `!document.getElementById("rescan-steps").hidden && document.getElementById("btn-status-action").hidden`));
    assert.equal(gw.state.forgottenReplyCount, 1);
    await saveShot(cdp, phoneSid, "11-forgotten.png");
    await sleep(1500);
    assert.equal(gw.state.forgottenReplyCount, 1, "forgotten 状态不应再自动重连");
    console.log("PASS 12/15 收到 forgotten 后删除设备、显示提示文案且停止自动重连");

    // 用假的剪贴板，测试不改电脑上的剪贴板。
    const page = (expression) => evalIn(cdp, phoneSid, expression);
    const visit = () => cdp.send("Page.navigate", { url: `http://127.0.0.1:${gw.port}/` }, phoneSid);
    const portrait = { width: 393, height: 659, deviceScaleFactor: 1, mobile: true };
    await cdp.send("Emulation.setDeviceMetricsOverride", portrait, phoneSid);
    await cdp.send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile Safari/604.1" }, phoneSid);
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `Object.defineProperty(navigator, "clipboard", {value: {writeText: async value => {window.copied = value}}});`,
    }, phoneSid);
    gw.state.forgetDevice = false;
    gw.state.home = true;
    await page(`sessionStorage.clear(); localStorage.setItem("sp_remote_device", ${JSON.stringify(JSON.stringify(gw.state.keep))})`);
    await visit();
    await waitFor("固定地址显示放到主屏幕", () => page(`!document.querySelector("#btn-home").hidden && document.querySelector("#btn-home").textContent === "放到主屏幕" && document.querySelector("#status-layer").hidden`));
    await page(`document.querySelector("#btn-home").click()`);
    await waitFor("密文请求配对码", () => gw.state.homeRequests.length);
    assert.deepEqual(gw.state.homeRequests, [{ t: "home" }]);
    assert.ok(await page(`document.querySelector("#btn-home-copy").disabled && document.querySelector("#btn-home-copy").textContent === "正在准备"`));
    const code = gw.sendHome();
    await waitFor("收到码后可以复制", () => page(`!document.querySelector("#btn-home-copy").disabled && document.querySelector("#btn-home-copy").textContent === "复制配对码"`));
    await saveShot(cdp, phoneSid, "12-home-panel.png");
    await page(`document.querySelector("#btn-home-copy").click()`);
    await waitFor("复制配对码", () => page(`document.querySelector("#btn-home-copy").textContent === "已复制"`));
    assert.ok(await page("window.copied") === code);
    assert.ok(await page(`location.pathname === "/" && !location.search && !location.hash && !document.body.textContent.includes(window.copied)`));
    console.log("PASS 13/15 固定地址下显示放到主屏幕，收到密文配对码后才能复制");

    // 主屏幕版有独立存储，先清掉 Safari 的配对。
    await page("localStorage.clear(); sessionStorage.clear()");
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `Object.defineProperty(navigator, "standalone", {value: true});`,
    }, phoneSid);
    await visit();
    await waitFor("从 Safari 带配对过来", () => page(`!document.querySelector("#home-form").hidden && document.querySelector("#status-title").textContent === "从 Safari 带配对过来"`));
    await saveShot(cdp, phoneSid, "13-home-pair.png");
    const paste = (value) => page(`(() => {
      const input = document.querySelector("#home-code");
      input.value = ${JSON.stringify("  " + value + "  ")};
      input.dispatchEvent(new Event("input"));
      const trimmed = input.value === input.value.trim();
      document.querySelector("#btn-home-connect").click();
      return trimmed;
    })()`);
    const before = gw.state.phoneConnections;
    for (const invalid of ["bad", "abcdefgh.short", code + ".extra"]) {
      assert.ok(await paste(invalid));
      assert.ok(await page(`!document.querySelector("#home-error").hidden && document.querySelector("#home-error").textContent === "配对码不对，回 Safari 重新复制"`));
    }
    assert.equal(gw.state.phoneConnections, before);
    gw.state.forgetDevice = true;
    assert.ok(await paste(code));
    await waitFor("旧码作废，回到输入页", () => page(`!document.querySelector("#home-form").hidden && document.querySelector("#home-error").textContent === "配对码过期或用过了，回 Safari 重新复制"`));
    gw.state.forgetDevice = false;
    assert.ok(await paste(code));
    await waitFor("主屏幕用配对码握手后保存新钥匙", async () =>
      gw.state.deviceHellos.at(-1)?.d === gw.state.homeId &&
      await page(`JSON.parse(localStorage.getItem("sp_remote_device"))?.key`) === gw.state.keep.key &&
      await page(`!document.querySelector("#topbar").hidden && document.querySelector("#btn-home").hidden && !location.hash && !location.search`));
    const helloCount = gw.state.deviceHellos.length;
    gw.dropPhone();
    await waitFor("主屏幕自动重连用新钥匙", () => gw.state.deviceHellos.length > helloCount && gw.state.deviceHellos.at(-1).d === gw.state.homeId);
    console.log("PASS 14/15 主屏幕校验配对码、过期重填、用 d 握手并用新钥匙重连");

    // 15. 没有 WebSocket 的旧浏览器应明确说明兼容性问题和下一步，不进入无休止重连。
    const unsupportedTarget = await cdp.send("Target.createTarget", { url: "about:blank" });
    unsupportedTargetId = unsupportedTarget.targetId;
    const { sessionId: unsupportedSid } = await cdp.send("Target.attachToTarget", {
      targetId: unsupportedTargetId,
      flatten: true,
    });
    await cdp.send("Page.enable", {}, unsupportedSid);
    await cdp.send("Runtime.enable", {}, unsupportedSid);
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `Object.defineProperty(window, "WebSocket", { configurable: true, value: undefined });`,
    }, unsupportedSid);
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${gw.port}/#${gw.state.pskB64}` }, unsupportedSid);
    await waitFor("显示浏览器不支持", () => evalIn(cdp, unsupportedSid, `document.getElementById("status-title")?.textContent === "浏览器不支持"`));
    const unsupportedDesc = await evalIn(cdp, unsupportedSid, `document.getElementById("status-desc")?.textContent || ""`);
    assert.ok(unsupportedDesc.includes("最新版 Safari 或 Chrome"), "不支持状态应说明改用受支持的浏览器");
    console.log("PASS 15/15 浏览器不支持时说明原因和下一步，不启动重连");

    assert.equal(pageErrors.length, 0, `页面存在报错或 CSP 违规:\n${pageErrors.join("\n")}`);
    console.log("ALL PASSED — 15 步全部通过，无控制台报错、无 CSP 违规，截图已写入 " + path.relative(rootDir, shotsDir));
  } finally {
    await cleanup();
  }
}

main().catch((err) => {
  console.error("FAILED:", err);
  process.exit(1);
});
