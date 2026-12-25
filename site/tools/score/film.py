"""保留原始分轨，避免反复剪辑已限幅的输出。"""
import subprocess
import numpy as np
from scipy import signal
from scipy.io import wavfile


def edit(track, source, rate, frame):
    def read(tag):
        sr, data = wavfile.read(source / f"film-{tag}.wav")
        assert sr == rate and data.shape == (1008*frame, 2)
        return data / 2**31

    def cut(data, a, b):
        return data[a*frame:b*frame].copy()

    def place(bus, f, data, gain=1, attack=32, release=480):
        x = data * gain
        if attack:
            x[:attack] *= np.linspace(0, 1, attack)[:, None]
        if release:
            x[-release:] *= np.linspace(1, 0, release)[:, None]
        bus[f*frame:f*frame+len(x)] += x

    def glide(x, frames, start, end):
        pos = np.cumsum(np.linspace(start, end, frames*frame))
        return np.column_stack([np.interp(pos, np.arange(len(y)), y, right=0) for y in x.T])

    def octave(x):
        # 变速后拉回拍长，保留原动机的节奏。
        args = ['ffmpeg','-v','error','-f','f32le','-ar',str(rate),'-ac','2','-i','-',
                '-af','asetrate=96000,aresample=48000,atempo=0.5','-f','f32le','-']
        raw = subprocess.check_output(args, input=x.astype('f').tobytes())
        return np.frombuffer(raw, 'f').reshape(-1, 2)[:len(x)]

    music, fx = track.music, track.fx
    m, s = read('music'), read('sfx')
    at = track.at
    for bus, src in [(music,m),(fx,s)]:
        place(bus, 0, cut(src,0,448), attack=0, release=3200)
        place(bus, at['slam'], cut(src,672,728 if bus is fx else 784), attack=0)
        place(bus, at['gather'], cut(src,784,1008), attack=0)
    place(fx, at['freeze'], cut(s,560,672), attack=0)
    water = cut(s,792,803)
    def wash(f, length, level, reverse=False):
        x = water[:,::-1] if reverse else water
        place(fx, f, signal.resample(x, length*frame), level, 160, 2400)

    wash(at['pull'], 21, .135)
    wash(at['phone'], 15, .65, True)
    place(fx, at['phone'], cut(s,728,741), .7)
    for e in track.events:
        if e['type'] == 'app':
            place(fx, e['frame'], cut(s,0,5), .65)

    place(music, at['swipe'], cut(m,672,784), .76)
    place(fx, at['swipe'], glide(cut(s,603,617), 18, .39, 1.13), 1.25)
    wash(at['pointer'], 19, .46)
    place(fx, at['tap'], cut(s,0,5))
    # 熄屏：声呐往下滑，底下垫一记闷的；点亮：同一段往上走，短一半，收在轻轻一点上
    place(fx, at['dark'], glide(cut(s,603,617), 13, 1.12, .3), 1.2)
    place(fx, at['dark'], signal.sosfilt(signal.butter(3,240,fs=rate,output='sos'),cut(s,98,106),axis=0), .8)
    place(fx, at['lit'], cut(s,0,5), .8)
    place(fx, at['lit'], glide(cut(s,603,617), 8, .7, 1.5), 1.05)
    place(fx, at['timeline'], cut(s,0,5), .66)
    place(fx, at['quota'], cut(s,98,106), .55)

    # 同一段录音按频带拆层，先撤亮部，恢复时从低频开始。
    edges = [90,180,360,720,1440,2880,5760]
    def layers(x, kind, base):
        low = np.zeros_like(x)
        bands = []
        for hz in edges:
            filt = signal.butter(3,hz,fs=rate,output='sos')
            y = signal.sosfilt(filt,x,axis=0)
            bands.append(y-low)
            low = y
        bands.append(x-low)
        for e in track.events:
            if e['type'] != kind:
                continue
            i, f = e['index']-1, e['frame']
            j = i if kind == 'dim' else 7-i
            start = [448,455,462,469,475,480,484,487][j]
            end = [455,462,469,475,480,484,487,490][j]
            place(fx, f, cut(s,start,min(start+5,end)), .93)
            if kind == 'dim':
                place(music,base,cut(bands[7-i],0,f-base),.89,release=1200)
            else:
                place(music,f,bands[i][(f-base)*frame:],.85,attack=960)

    layers(glide(cut(m,672,728),56,1,.64),'dim',at['timeline'])
    # 交叉淡化水流和原声呐尾音，黑屏内不引入新的敲击。
    for offset in range(0,56,8):
        length = min(11,56-offset)
        place(fx,at['black']+offset,water[:length*frame],.18,4800 if offset else 160,4800)
    tail = cut(s,604,616).mean(axis=1,keepdims=True)
    for offset in range(0,54,9):
        length = min(12,56-offset)
        place(music,at['black']+offset,tail[:length*frame],.067,4800,4800)
    # 额度回来，屏幕还黑着：远远两声，不起重击
    place(fx,at['refill'],cut(s,603,617),.7)
    place(fx,at['refill']+2,glide(cut(s,603,617),9,1.5,1.5),.42)
    layers(cut(m,448,490),'light',at['refill'])
    place(music,at['resume'],cut(m,714,728))
    wash(at['resume'],11,.62)
    motif = cut(m,672,728)
    place(music,at['mac'],octave(motif),.83)
    place(music,at['mac'],signal.sosfilt(signal.butter(3,150,fs=rate,output='sos'),motif,axis=0),.7)
    place(fx,at['mac'],cut(s,728,741),.7)
    wash(at['transfer'],17,.83)
    wash(at['gather'],15,.55)
    wash(at['giant'],18,.76,True)
    for bus in (music,fx):
        bus[-5*frame:] = 0
