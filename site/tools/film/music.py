"""短片的配乐，全部现算：一架安静的钢琴、一层弦、海浪，和几声跟着动作走的轻响。75 拍一分钟，一拍 0.8 秒，和 cut.ts 的分镜同一把尺。"""
import sys, wave, numpy as np
out, seconds = sys.argv[1], float(sys.argv[2]); SR = 48000; N = int(SR * (seconds + .2)); B = .8; rng = np.random.default_rng(7)
dry = np.zeros((2, N)); wet = np.zeros((2, N))
def put(x, at, pan=0., vol=1., send=.5):
    i = int(at * SR)
    if i >= N or i < 0: return
    x = x[:N - i] * vol; l, r = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
    for c, k in ((0, l), (1, r)): dry[c, i:i + len(x)] += x * k; wet[c, i:i + len(x)] += x * k * send
hz = lambda m: 440 * 2 ** ((m - 69) / 12)
def piano(m, vel=.6, hold=3.6):
    t = np.arange(int(SR * hold)) / SR; f = hz(m); y = np.zeros_like(t); inh = .00035 * 2 ** ((m - 60) / 14)
    for n in range(1, 13):
        fn = f * n * np.sqrt(1 + inh * n * n)
        if fn > 14000: break
        a = (1 / n ** (1.5 + (1 - vel) * 1.1)) * (1 if n % 7 else .3); d = 1.0 + n * .55 + (m - 48) * .03
        for det in (-.35, .35): y += a * .5 * np.sin(2 * np.pi * (fn + det * f / 440) * t + rng.uniform(0, .4)) * (.75 * np.exp(-d * t) + .25 * np.exp(-d * .32 * t))
    k = int(.03 * SR); th = rng.normal(0, 1, k) * np.exp(-np.arange(k) / SR * 190); y[:k] += np.convolve(th, np.ones(24) / 24, 'same') * .22 * vel
    a = int(.003 * SR); y[:a] *= np.linspace(0, 1, a); r = int(.5 * SR); y[-r:] *= np.linspace(1, 0, r) ** 2
    return y * vel
def strings(ms, dur, vel):
    n = int(SR * dur); t = np.arange(n) / SR; y = np.zeros((2, n))
    for m in ms:
        for c in (0, 1):
            for d in (-.09, .0, .1):
                f = hz(m + d + (c - .5) * .05); ph = 2 * np.pi * f * t + .8 * np.sin(2 * np.pi * (4.6 + d) * t + c) * .12
                for h in range(1, 6): y[c] += np.sin(ph * h + h * d * 20) / h ** 2.1
    env = np.clip(t / (dur * .4), 0, 1) ** 1.4 * np.clip((dur - t) / (dur * .35), 0, 1) ** 1.2
    return y * env * vel / (len(ms) * 3)
def pad(ms, b0, b1, vel):
    y = strings(ms, (b1 - b0) * B + 1.2, vel); i = int(max(0, b0 * B - .3) * SR); k = min(y.shape[1], N - i); dry[:, i:i + k] += y[:, :k] * .7; wet[:, i:i + k] += y[:, :k] * .6
def notes(b, seq, vel, pan=.12, oct=0):
    for d, m, *v in seq: put(piano(m + oct, vel * (v[0] if v else 1)), (b + d) * B + rng.uniform(0, .012), pan + (m - 66) * .012, 1, .55)
def bass(b, m, vel=.5): put(piano(m, vel, 5.5), b * B, -.18, 1.1, .4)
# 主题：四个音往上，再落回来
TH = [(0, 69), (1, 74), (1.5, 76), (2, 77, 1.1), (3.5, 76, .8), (4, 72), (5.5, 74, .8), (6, 69, .9)]
# 一、夜（0–8）稀
bass(0, 38, .42); notes(1, [(0, 69, .8), (1, 74), (1.5, 76, .9), (2, 77)], .42); bass(4, 46, .42); notes(4, [(.5, 76, .7), (1, 72, .9), (2.5, 74, .7)], .4); pad([50, 57, 62], 2, 8.5, .035)
# 打字（8–13）：一颗一颗，发送落在第 13 拍
bass(8, 41, .42); notes(8, [(i * .5, m, .8 + .2 * (i % 2 == 0)) for i, m in enumerate([72, 77, 79, 81, 79, 77, 76, 72, 74])], .3, .25); bass(12, 48, .4); pad([53, 60, 65], 8, 13, .03)
# 二、散开（13–22）：主题走起来，左手分解和弦
CH = [(13, [38, 45, 50, 53, 57]), (17, [34, 41, 46, 50, 53]), (21, [41, 48, 53, 57, 60]), (25, [36, 43, 48, 52, 55]), (28, [34, 41, 46, 50, 53])]
for i, (b, c) in enumerate(CH):
    end = CH[i + 1][0] if i + 1 < len(CH) else 30; bass(b, c[0], .58); pad([c[1] + 12, c[2] + 12, c[4]], b, end, .05 + .008 * i)
    k = .5
    while b + k < end: put(piano(c[[1, 2, 3, 4, 3, 2][int(k * 2 - 1) % 6]] , .3 + .03 * i, 2.4), (b + k) * B, -.25, 1, .45); k += .5
notes(13, TH, .56); notes(21, [(0, 72), (1, 77), (1.5, 79), (2, 81, 1.1), (3.5, 79, .8), (4, 76), (5, 79, .9), (6, 77), (7, 74, .9), (8, 77, 1)], .6); notes(21, [(2, 69, .6), (4, 67, .6), (7, 65, .6)], .5)
# 四、停（30–36）：只剩一个低音和两颗悬着的音
bass(30, 45, .5); notes(30, [(1, 76, .7), (3, 76, .5)], .4, .3); pad([57, 64], 30, 36.4, .022)
# 点头之后（36）解决
bass(36, 38, .5); notes(36, [(0, 69, 1), (0, 74, 1), (.5, 77, .8), (1, 81, .9), (2, 79, .6)], .5); pad([50, 57, 65], 36, 40, .045)
# 五、手机（38.6–44）
bass(40, 46, .46); notes(39, [(0, 74, .7), (.5, 77, .8), (1, 81), (2, 82, .9), (3, 81, .9), (4, 77, .8)], .42, .3); pad([53, 58, 62], 40, 44, .045)
# 六、天亮（44–52）：主题升到大调，整架琴打开
D2 = [(44, [38, 45, 50, 54, 57]), (46, [43, 50, 55, 59, 62]), (48, [45, 52, 57, 61, 64]), (50, [43, 50, 55, 59, 62])]
for b, c in D2:
    bass(b, c[0], .72); pad([c[1] + 12, c[2] + 12, c[3] + 12], b, b + 2, .09)
    for i in range(1, 4): put(piano(c[i + 1], .44, 2.6), (b + i * .5) * B, -.25, 1, .5)
notes(44, [(0, 69), (1, 74), (1.5, 76), (2, 78, 1.15), (3.5, 76, .8), (4, 73, .9), (4, 81, .8), (5, 76, .9), (6, 74), (7, 71, .8), (7.5, 73, .8)], .72); notes(44, [(2, 74, .7), (4, 69, .7), (6, 71, .7)], .6)
# 七、名字（52–57）
bass(52, 38, .62); notes(52, [(0, 74, 1), (0, 78, .8), (1, 81, .7), (2, 86, .6), (3.2, 81, .4)], .52); bass(53, 45, .35); pad([50, 57, 62, 66], 52, 57.6, .07)
# 海：两层慢慢涨落的噪声
def noise(n, lo, hi):
    m = 1 << int(np.ceil(np.log2(n))); X = np.fft.rfft(rng.normal(0, 1, m)); f = np.fft.rfftfreq(m, 1 / SR); X *= 1 / (1 + (f / hi) ** 4) * (f / (f + lo)); y = np.fft.irfft(X, m)[:n]; return y / np.abs(y).max()
t = np.arange(N) / SR; beat = t / B
hush = np.interp(beat, [0, 1, 6, 8.6, 13, 14, 16, 22, 30, 31, 36, 38.6, 40, 44, 49, 52, 57, 58], [0, .7, .8, .35, .3, .9, .8, .4, .35, .08, .08, .7, .5, .8, .45, .8, .7, 0])
for c in (0, 1): dry[c] += (noise(N, 90, 520) * (.55 + .45 * np.sin(2 * np.pi * t / 6.4 + c * .7)) + noise(N, 500, 3200) * .16 * np.clip(np.sin(2 * np.pi * t / 6.4 + .9 + c * .7), 0, 1) ** 2) * hush * .1
# 动作的轻响
def drop(f0, f1, dur, v): n = int(SR * dur); x = np.arange(n) / SR; f = f1 + (f0 - f1) * np.exp(-x * 26); return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-x * 9 / dur * .8) * np.clip(x * 400, 0, 1) * v
for i in range(14): put(rng.normal(0, 1, 420) * np.exp(-np.arange(420) / 60) * .012, (8.45 + i * .272) * B, .1, 1, .2)
put(drop(300, 70, 1.4, .34), 13 * B, 0, 1, .9); put(drop(900, 420, .5, .10), 13 * B, .2, 1, .9)
put(drop(1250, 830, .5, .09), 36 * B, .15, 1, .9); put(drop(240, 80, 1.1, .2), 36 * B, 0, 1, .8); put(drop(1250, 830, .5, .08), 42 * B, .2, 1, .9)
for b in (6.4, 14, 20.4, 38.6, 48, 51.6):  # 水面涨落
    n = int(1.7 * SR); x = np.arange(n) / n; put(noise(n, 300, 1800) * np.sin(np.pi * x) ** 2 * .06, b * B, 0, 1, .7)
# 混响：衰减的噪声做成的一间安静的屋子
n = int(2.8 * SR); x = np.arange(n) / SR; L = 1 << int(np.ceil(np.log2(N + n)))
for c in (0, 1):
    ir = rng.normal(0, 1, n) * np.exp(-x * 2.5) * np.clip(x / .012, 0, 1); F = np.fft.rfft(ir, L); fr = np.fft.rfftfreq(L, 1 / SR); F *= 1 / (1 + (fr / 3800) ** 2) * (fr / (fr + 160)); y = np.fft.irfft(np.fft.rfft(wet[c], L) * F, L)[:N]; dry[c] += y * .02
dry *= np.clip((seconds - t) / 1.6, 0, 1) ** 1.3; dry /= np.abs(dry).max() / .8
with wave.open(out, 'wb') as f: f.setnchannels(2); f.setsampwidth(2); f.setframerate(SR); f.writeframes((dry.T * 32767).astype('<i2').tobytes())
