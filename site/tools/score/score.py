"""从本目录的 cues.json 渲染。python3 score.py [film|douyin]，需要 ffmpeg。"""
import json
import os
import re
import subprocess
import sys
from pathlib import Path

for var in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "VECLIB_MAXIMUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[var] = "1"

import numpy as np
from scipy import signal, ndimage
from scipy.io import wavfile

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[2] / "dist/score"
SHEET = json.loads((HERE / "cues.json").read_text())
SR = 48000
FPS = SHEET["fps"]
F = SR // FPS
BEAT = SHEET["beatFrames"]
BAR = SHEET["barFrames"]
TAU = 2*np.pi
# Dm9。每家保留同一音高，换用不同的调制比、边带强度和衰减。
VOICES = {
    "codex": (62, 2, 1.7, .11), "antigravity": (69, 3.01, .85, .19),
    "claude": (65, 1, 2.3, .15), "grok": (72, 4, 1.3, .09),
    "opencode": (57, 5, 1.2, .14), "kimi": (74, 1.5, 1.6, .16),
    "qwen": (60, 3, .65, .22), "minimax": (76, 2, .7, .12),
    "workbuddy": (77, 2.5, 1.1, .08)
}


def timebase(seconds):
    return np.arange(round(seconds*SR)) / SR


def hz(midi):
    return 440 * 2**((midi-69)/12)


def env(t, attack, decay, release=.012):
    return np.minimum(t/attack, 1)*np.exp(-t/decay)*np.minimum((t[-1]-t)/release, 1)


def fall(t, start, end, speed):
    return np.sin(TAU*(end*t + (start-end)*(1-np.exp(-speed*t))/speed))


def hit(low, power=1):
    t = timebase(.47)
    x = fall(t, 199, low, 44) + .26*fall(t, 435, low*2, 58)
    return power*np.tanh(1.5*x)*env(t, .0014, .115)


def ping(midi, length, ratio=2, depth=.6, decay=.16):
    t = timebase(length)
    a = TAU*hz(midi)*t
    return np.sin(a + depth*np.sin(a*ratio)*np.exp(-t*29))*env(t, .002, decay)


class Track:
    def __init__(self, name):
        self.name = name
        self.short = name == "douyin"
        sheet = SHEET[name]
        self.bars = sheet["bars"]
        self.events = sheet["cues"]
        self.at = {c["type"]: c["frame"] for c in self.events}
        self.keys = [c["frame"] for c in self.events if c["type"] == "key"]
        self.n = sheet["frames"]*F
        self.music = np.zeros((self.n, 2))
        self.fx = np.zeros_like(self.music)
        self.rng = np.random.default_rng(17031 + self.short)

    def noise(self, t, lo, hi):
        filt = signal.butter(2, [lo, hi], btype="bandpass", fs=SR, output="sos")
        x = signal.sosfilt(filt, self.rng.standard_normal(t.size))
        return x / x.std()

    def put(self, bus, frame, x, volume=1., pan=0.):
        i = round(frame*F)
        angle = (pan+1)*np.pi/4
        stereo = (x*volume)[:, None]*np.stack([np.cos(angle), np.sin(angle)], axis=-1)
        count = min(len(x), self.n-i)
        bus[i:i+count] += stereo[:count]
        # 抖音的尾流延续进第一帧，让接缝落在同一条连续波形中间。
        if self.short and count < len(x):
            bus[:len(x)-count] += stereo[count:]

    def click(self, f, amp=1, pan=0., pitch=1.):
        t = timebase(.115)
        x = self.noise(t, 1250, 6900)*env(t, .00045, .007)*.29
        for freq, level, decay in [(185, .72, .031), (506, .43, .019), (1742, .28, .011)]:
            x += level*np.sin(TAU*freq*pitch*t)*env(t, .0009, decay)
        self.put(self.fx, f, x, amp, pan)
        self.put(self.fx, f+1.35, self.noise(t, 580, 3800)*env(t, .001, .012), .087*amp, pan)

    def water(self, f, seconds, pan, amp):
        t = timebase(seconds)
        u = t/seconds
        pos = np.tanh((u-.46)*5)*pan
        swell = np.sin(np.pi*u)**2
        x = self.noise(t, 125, 580) + .42*self.noise(t, 900, 3600)*swell**3
        x += .53*fall(t, 465, 95, 3/seconds)
        self.put(self.fx, f, x*swell, amp, pos)
        for j in range(8):
            v = self.rng.uniform(.14, .89)
            b = timebase(.085)
            bubble = fall(b, self.rng.uniform(400, 1300), 1910, 10)
            self.put(self.fx, f+v*seconds*FPS, bubble*env(b, .002, .018), .45*amp, (2*v-1)*pan)

    def suction(self, start, end):
        t = timebase((end-start)/FPS)
        u = t/t[-1]
        for side in [-1, 1]:
            x = self.noise(t, 220, 1450) + u**3*.64*self.noise(t, 2400, 9100)
            x += .85*fall(t, 920, 66, 6/t[-1])[::-1]
            self.put(self.fx, start, x*u**2*np.minimum(1, (t[-1]-t)/.012), .28, side*(1-u**3))

    def effects(self):
        fx, at = self.fx, self.at
        for c in self.events:
            f, k = c["frame"], c["type"]
            if k == "key":
                i = c["index"]-1
                strength = [.89,.62,.53,.84,.61,.76,.54,.9,.67,.47,.83,.64,.53,.91][i]
                self.click(f, 1.35*strength, .22*np.sin(i*2), self.rng.uniform(.88, 1.17))
            elif k == "rush":
                self.put(fx, f, hit(55), 1.13)
                self.put(fx, f, fall(timebase(.7), 720, 110, 7)*env(timebase(.7), .002, .15), .45)
            elif k == "pass":
                self.water(f, .69, c["pan"], .26)
            elif k in ("copy", "paste"):
                paste = k == "paste"
                side = .55 if paste else -.55
                self.click(f, .7, side, 1.36 if paste else .85)
                self.put(fx, f, ping(74 if paste else 62, .145, 3, 1.2, .055), .49, side)
                self.put(fx, f, ping(86 if paste else 74, .18, 2, .5, .071), .43, side)
            elif k == "enter":
                self.click(f, 1.05, pitch=.62)
                self.put(fx, f, hit(48), 1.22)
                self.put(fx, f, ping(38, .46, 3, 2.6, .12), .48)
            elif k == "shatter":
                end = at["collapse"]
                self.suction(f, end)
                for j in range(42):
                    u = (j/42)**1.6
                    note = self.rng.choice([74, 77, 81, 84, 88, 93])
                    self.put(fx, f+u*(end-f), ping(note, .126, 2.71, 1.4, .026),
                             .21*(1-.6*u), self.rng.uniform(-1, 1)*(1-u))
            elif k == "collapse":
                t = timebase(.086)
                self.put(fx, f, fall(t, 810, 64, 58)*env(t, .001, .021), .62)
            elif k in ("drop", "slam"):
                self.put(fx, f, hit(49), .69)
                self.water(f, .77, 1, .205)
                self.water(f+.55, .6, -1, .14)
                t = timebase(.85)
                self.put(fx, f, self.noise(t, 1400, 12800)*env(t, .001, .19), .21)
            elif k in ("vendor", "shark"):
                note, ratio, depth, decay = VOICES[c["vendor"]]
                side = .38*(-1)**(f//BEAT)
                tone = ping(note, .45, ratio, depth, decay)
                self.put(fx, f, tone, .64, side)
                self.put(fx, f+5.25, tone, .13, -side)
                self.click(f, .52, side, note/63)
                self.put(fx, f, hit(hz(note-24)), .56 if k == "shark" else .39)
                if k == "shark":
                    self.water(f+1, .39, np.sign(side), .18)
            elif k == "dim":
                i = c["index"]-1
                self.click(f, .56, .32-i*.09, 1.3-.088*i)
                self.put(fx, f, ping([81,77,76,74,72,69,65,62][i], .162, 2, 2, .06), .42)
            elif k in ("choice", "phone", "reassign", "handoff", "allow"):
                pair = {"choice": (69,76), "phone": (62,81), "reassign": (65,69),
                        "handoff": (72,74), "allow": (74,81)}[k]
                amp = .46 if k == "allow" else 1.
                self.click(f, .75*amp)
                for i, m in enumerate(pair):
                    self.put(fx, f+i*2.5, ping(m, .325, 2, .58, .094), .53*amp, .21*(2*i-1))
                if k == "handoff":
                    self.water(f, .81, -1, .21)
                    self.put(fx, f, hit(66), .61)
            elif k == "heartbeat":
                t = timebase(.34)
                for delay, level, pitch in [(0, .39, 62), (5, .24, 78)]:
                    x = fall(t, 128, pitch, 34)+.28*fall(t, 241, pitch*2, 39)
                    self.put(fx, f+delay, x*env(t, .008, .066), level)
                    # 小扬声器滤掉基频后，仍能听出一强一弱的两次搏动。
                    knock = fall(t, 890, pitch*8, 48) + .4*fall(t, 1360, pitch*13, 55)
                    self.put(fx, f+delay, knock*env(t, .004, .065), level*.75)
            elif k == "sonar":
                tone = ping(81, 1.55, 2, .17, .36)
                for delay, gain, pan in [(0,.16,0), (7,.044,-.68), (13,.025,.65)]:
                    self.put(fx, f+delay, tone, gain, pan)
            elif k == "gather":
                self.water(f, 1.5, -1, .17)
                self.water(f+7, 1.32, 1, .176)
                self.suction(f+19, f+54)
            elif k in ("result", "dawn", "logo"):
                self.put(fx, f, hit(55), .85 if k == "logo" else .52)
                for j, note in enumerate([62,69,76,77] if k != "logo" else [74,69,72,74]):
                    self.put(fx, f+j*3.5, ping(note, 1., 3, .48, .26), .37, .48*(-1)**j)
            elif k == "scatter":
                self.water(f, 1.24, -1, .19)
                self.suction(f+21, f+55)
                # 接缝只留下低频水流，下一轮的重击从零起音。
                t = timebase(.5)
                wash = self.noise(t, 85, 315) + .8*fall(t, 195, 60, 4)
                self.put(fx, f+49, wash*np.sin(np.pi*t/.5)**2, .145)
            elif k != "freeze":
                raise ValueError(k)

    def lead(self, f, note, length, level, bright):
        # 微失谐的两层脉冲波，起音处从上方滑入，尾音逐渐收暗。
        t = timebase(length/FPS)
        for side in [-1, 1]:
            a = TAU*hz(note)*(t*(1+side*.003) + .0013*(1-np.exp(-t*94)))
            wave = np.sin(a)
            for n in range(2, 13 if bright else 7):
                wave += np.sin(a*n)*np.sin(n*1.23)/n*np.exp(-t*n*1.7)
            wave = np.tanh(wave*1.34)*env(t, .002, .213, .043)
            self.put(self.music, f, wave, level*.59, side*.57)
            self.put(self.music, f+10.5, wave, level*.14, -side*.88)

    def groove(self, f, root, kicks, amp, bright, space):
        bus = self.music
        for p in kicks:
            self.put(bus, f+p, hit(49), 1.03*amp)
        # 每个低音在大鼓后让出约 100 毫秒，保证冲击和持续音分开。
        for i, p in enumerate([0, 10.5, 21, 28, 38.5, 49]):
            length = [8.5, 7, 5, 8.5, 7.5, 5][i]
            t = timebase(length/FPS)
            a = TAU*hz(root+(12 if i == 4 else 0))*t
            x = np.sin(a)+.49*np.sin(2*a)+.23*np.sin(3*a)+.095*np.sin(5*a)
            duck = np.ones_like(t)
            for kick in kicks:
                dt = t+(p-kick)/FPS
                duck *= np.interp(dt, [-.02, 0, .055, .16], [1, .09, .09, 1])
            self.put(bus, f+p, np.tanh(x)*duck*env(t,.006,.43,.03), .84*amp)

        for p in [14, 42]:
            t = timebase(.215)
            snap = self.noise(t, 970, 10300 if bright else 5900)
            snap *= env(t,.001,.058)*(1+.47*np.cos(t*TAU*72))
            self.put(bus, f+p, snap, .264*amp)
            self.put(bus, f+p, fall(t, 365, 171, 63)*env(t,.001,.052), .55*amp)
            self.put(bus, f+p+.6, snap, .099*amp, -.6)
        if space:
            return
        # 切分的和弦短击，和主奏错开。
        chord = {26:[53,57,64], 29:[53,57,60], 34:[53,57,62], 36:[52,55,62], 31:[53,58,62]}[root]
        for p in (7, 24.5, 35, 45.5):
            for j, m in enumerate(chord):
                self.put(bus, f+p, ping(m, .225, 2, 1.5, .092), .18*amp, (j-1)*.72)

    def write_music(self):
        at, bus = self.at, self.music
        drop, slam = at["drop"], at["slam"]
        if self.short:
            # 先给冲脸和四窗剪辑一个短促引子，打字时全部让开。
            for j, root in enumerate([26, 34, 36]):
                self.groove(j*BAR, root, [0,21,28,38.5], .86, False, j>0)
            for p,n in [(0,74),(10.5,69),(21,72),(28,76),(38.5,74)]:
                self.lead(p, n, 8, .51, False)
            self.silence(self.fx, self.keys[0], self.keys[0])
            self.put(bus, drop, hit(49), .96)
            self.put(bus, drop, ping(38, .22, 2, 1, .18), .53)
            self.lead(drop, 74, 6, .57, False)

        for bar in self.bars:
            n, f = bar["bar"], bar["start"]
            if f < drop or f >= at["logo"] or n in (11, 12):
                continue
            if f < slam and n == 13:
                self.put(bus, slam, hit(49), 1.12)
                self.put(bus, slam, ping(38, .36, 2, 2), .57)
                self.lead(slam, 74, 10, .62, True)
                self.put(bus, slam+14, hit(54), .88)
                continue
            bright = f >= slam
            root = {4:26,5:34,6:26,7:31,8:34,9:26,10:36,13:26,14:34,
                    15:26 if self.short else 31,16:34 if self.short else 36,17:29,18:36}[n]
            sparse = 6 <= n <= 10 or (self.short and 15 <= n <= 17)
            kicks = [0, 14, 28, 42] if sparse else [0, 10.5, 21, 28, 42, 49]
            if n == 9:
                kicks = [0, 21]
            if n == 10:
                kicks = [14,28,38.5,49]
            self.groove(f, root, kicks, (.49 if n in (9,10) else .72) if sparse else 1, bright, sparse)
            if sparse:
                if n in (7,8,16,17):
                    for p,m in [(7,69),(24.5,72),(35,74),(49,76)]:
                        self.lead(f+p, m, 5.5, .28, bright)
                continue
            # 五音钩子 D–A–C–E–D，隔小节用不同尾句回答。
            notes = ([(0,74,9),(10.5,69,6),(21,72,5),(28,76,9),(38.5,74,14)]
                     if n in (4,13,15,17,18) or (self.short and n == 14)
                     else [(0,77,13),(17.5,76,6),(24.5,72,8),(35,69,8),(49,72,6)])
            for p,m,d in notes:
                self.lead(f+p,m,d,.6 if bright else .55,bright)
            if bright:
                for p in (7, 21, 35, 49):
                    t = timebase(.174)
                    self.put(bus, f+p, self.noise(t, 4700, 13400)*env(t,.003,.051), .114, .38)

        # 两小节内逐字重放敲键时值，最后留出的空间由开镲应答。
        pattern = [k-self.keys[0] for k in self.keys]
        pattern += [84, 91, 98, 105] if self.short else [98, 105]
        for base in range(drop, self.n//F, BAR*2):
            for i, p in enumerate(pattern):
                f = base+p
                if at["freeze"] <= f < slam or f >= self.n//F-10:
                    continue
                t = timebase(.149 if i%4 else .235)
                hat = self.noise(t, 5200, 13800 if f>=slam else 8800)
                self.put(bus, f, hat*env(t,.0006,.025 if i%4 else .052),
                         .115 if i%3 else .174, .31*(-1)**i)
        # 字标只答后半句，尾音在片尾前落净。
        for p,m,d in [(0,72,6),(7,76,8),(17.5,74,13)]:
            self.lead(at["logo"]+p, m, d, .48, True)
        for m in [38,50,57,65]:
            self.put(bus, at["logo"], ping(m, 1.76, 2, .66, .43), .32)
        if self.short:
            for i in range(8):
                self.put(bus, at["scatter"]+7*i, ping([62,69,72,77][i%4], .21, 2, 1.2, .104),
                         .32-i*.028, (-1)**i*.46)
        self.silence(self.fx, at["freeze"], at["freeze"])
        if not self.short:
            for b in [bus, self.fx]:
                self.silence(b, self.n//F-5, self.n//F)
        # 水面以下压暗高频，过线的采样点直接切回全频。
        for b in [bus, self.fx]:
            start = drop*F
            stop = at["freeze"]*F
            b[start:stop] = signal.sosfilt(signal.butter(3, 5600, fs=SR, output="sos"), b[start:stop], axis=0)
            # 去除噪声和俯冲鼓的次声分量。循环版用尾部预热滤波器。
            hp = signal.butter(2, 26, fs=SR, btype="highpass", output="sos")
            if self.short:
                b[:] = signal.sosfilt(hp, np.concatenate((b[-SR:], b)), axis=0)[SR:]
            else:
                b[:] = signal.sosfilt(hp, b, axis=0)
        self.silence(bus, at["freeze"], slam)
        if self.short:
            self.silence(bus, self.keys[0], drop)

    @staticmethod
    def silence(bus, start, end):
        fade = 2*F
        bus[start*F-fade:start*F] *= np.linspace(1,0,fade)[:,None]
        bus[start*F:end*F] = 0


def meter(path, start=0, end=None):
    span = ["-ss", str(start/FPS), "-t", str((end-start)/FPS)] if end else []
    result = subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-threads", "1", *span, "-i", str(path),
                             "-af", "ebur128=peak=true:framelog=verbose", "-f", "null", "-"],
                            check=True, capture_output=True, text=True)
    summary = result.stderr.split("Summary:")[-1]
    return tuple(float(re.search(k+r":\s+([-\d.]+)", summary)[1]) for k in ("I", "Peak"))


def save(path, x):
    assert np.max(np.abs(x)) < 1
    wavfile.write(path, SR, np.rint(x*(2**31-1)).astype("int32"))


def render(track):
    if track.short:
        track.effects()
        track.write_music()
    else:
        from film import edit
        edit(track, OUT / "source", SR, F)
    a, b = track.music, track.fx
    loop = track.short
    # 总线与两条分轨共用前瞻增益，分轨直接相加即可复原混音。
    peak = np.maximum.reduce([np.abs(y).max(axis=1) for y in [a,b,a+b]])
    mode = "wrap" if loop else "nearest"
    ceiling = ndimage.maximum_filter1d(peak, 3361, origin=1200, mode=mode)
    path = OUT / (track.name+"-mix.wav")
    gain = .8 if track.short else 1.1
    for _ in range(6):
        g = ndimage.uniform_filter1d(np.minimum(gain, .81/np.maximum(1e-9, ceiling)), 801, mode=mode)
        save(path, (a+b)*g[:,None])
        lufs, tp = meter(path)
        print(track.name, gain, lufs, tp, flush=True)
        if abs(lufs+14) <= .12:
            break
        gain *= 10**((-14-lufs)/20)
    assert abs(lufs+14) <= .5 and tp <= -1
    for tag,bus in [("music",a),("sfx",b)]:
        save(OUT / f"{track.name}-{tag}.wav", bus*g[:, None])


if __name__ == "__main__":
    OUT.mkdir(parents=True,exist_ok=True)
    for name in sys.argv[1:] or ("film",):
        render(Track(name))
