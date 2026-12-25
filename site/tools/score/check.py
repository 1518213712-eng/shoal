"""在项目根目录用 nice -n 10 python3 -B site/tools/score/check.py 执行。"""
import hashlib
import subprocess
import sys
from PIL import Image, ImageDraw
from score import BAR, F, OUT, SHEET, SR, meter, ndimage, np, signal, wavfile

if '--twice' in sys.argv:
    for i in range(2):
        subprocess.run([sys.executable,'-B',str(OUT.parents[1]/'site/tools/score/score.py'),'film'],check=True)
        files = {p.name:p.read_bytes() for p in OUT.glob('film-*.wav')}
        if i:
            assert len(files)==3 and files == first
            print('两轮 WAV 逐字节一致',flush=True)
        else:
            first = files

sheet = SHEET['film']
assert sheet['frames'] == 1232
for i, bar in enumerate(sheet['bars']):
    assert (bar['bar'],bar['start'],bar['end']) == (i+1,i*BAR,(i+1)*BAR)
assert len(sheet['bars']) == 22
assert all(0 <= e['frame'] < 1232 for e in sheet['cues'])
base = ['43118e68f59c4acb9888ddd822fc1f9522079c8befaefb4dcb0a142b7d3892b6',
        '6681ba73636bb5ada4eacc2f1d01a641c95eb1d5a1fd3719d636dcfbea603dd1',
        'f28e6c845183533422a92dc9a9088931c5b792ea0b3be6b1336bb37340c5ad22']
report = ['''# 官网短片第二版声音验收

根目录执行两遍 `nice -n 10 python3 -B site/tools/score/score.py film`，每遍执行 `shasum -a 256 dist/score/*.wav`。复测用 `nice -n 10 python3 -B site/tools/score/check.py`。保留 dist/score/source 下两条原始官网分轨供重剪。抖音仅核对改前哈希。

30 fps，14 帧一拍，56 帧一小节，1232 帧共 41.0667 秒。逐文件读取 PCM32，48 kHz 双声道，每声道 1,971,200 个采样。三轨末 8000 个采样全零。乐轨 [448,560) 全零。以 ffmpeg -af ebur128=peak=true:framelog=verbose -f null - 测混音和分轨，响度目标只用于混音。

|文件|LUFS|dBTP|SHA-256|
|---|---:|---:|---|''']
tracks = []
for i, tag in enumerate(['mix','music','sfx']):
    path = OUT / f'film-{tag}.wav'
    sr, x = wavfile.read(path)
    assert sr == SR and x.shape == (1971200,2) and x.dtype == np.int32 and not x[-8000:].any()
    tracks.append(x / 2**31)
    loud, peak = meter(path)
    if i == 0:
        assert abs(loud+14) <= .3 and peak <= -1
    report.append(f'|{path.name}|{loud}|{peak}|{hashlib.sha256(path.read_bytes()).hexdigest()}|')
    d = OUT / f'douyin-{tag}.wav'
    assert hashlib.sha256(d.read_bytes()).hexdigest() == base[i]
    report.append(f'|{d.name}|—|—|{base[i]}|')
mix, music, fx = tracks
assert not music[448*F:560*F].any()
assert np.max(abs(music+fx-mix))*2**31 <= 1
print('格式、响度、静音、分轨和抖音哈希通过',flush=True)


def rms(x):
    return 10*np.log10(1e-20+np.mean(x*x))


def high(x, hz):
    return signal.sosfilt(signal.butter(4,hz,fs=SR,btype='highpass',output='sos'),x,axis=0)


report.append('''
## 手机外放模拟

四阶 Butterworth 350 Hz 高通，全轨单向过滤后按区间取双声道 RMS。黑屏 56 帧共 1.867 秒，另列水声独轨，排除远处声呐长音。心跳取前四帧，声呐取首个回波前。

|对象|帧区间|原始 dBFS|高通 dBFS|
|---|---|---:|---:|''')
hp = high(mix,350)
for label,a,b in [('心跳1',450,454),('心跳2',477,481),('声呐',491,498),('心跳3',505,509),
                  ('心跳4',532,536),('黑屏',840,896),('水声独轨',840,896)]:
    x,y = (fx,high(fx,350)) if label=='水声独轨' else (mix,hp)
    report.append(f'|{label}|[{a},{b})|{rms(x[a*F:b*F]):.2f}|{rms(y[a*F:b*F]):.2f}|')
    print(report[-1])

report.append('''
## 逐条同步

在导出的音效轨按 80 采样窗计算全频和 1900 Hz 高通 RMS，取相对前 4 窗的上升最大值，搜索前后 1 帧。静止取静音边界。收拢前的碎音令全频峰落在 142.25 帧，另取二阶 900 Hz 低通跟踪从 810 Hz 下滑的收拢声。渐入、重叠水声用原录音片段在前后 1 帧做互相关，取最大值反推素材起点。四次擦镜使用含底声的整段原录音，只能确认剪辑同步，无法独立分离水声的感知起点。

|动作|计划帧|实测帧|偏差帧|方法|
|---|---:|---:|---:|---|''')
src = wavfile.read(OUT/'source/film-sfx.wav')[1]/2**31
water = src[792*F:803*F]
lengths = dict(pull=21,pointer=19,black=11,resume=11,transfer=17,gather=15,giant=18)
def envelope(x):
    return np.sqrt(np.mean(x.reshape(-1,160)**2, axis=1))
env = envelope(fx)+envelope(high(fx,1900))
rise = env - np.mean([np.roll(env,i) for i in range(1,5)],axis=0)
errors = []
for e in sheet['cues']:
    f,k = e['frame'],e['type']
    method = '上升'
    if k == 'freeze':
        actual = (np.flatnonzero(fx[:449*F].any(axis=1))[-1]+1)/F
        method = '静音'
    elif k in lengths or k == 'pass':
        method = '剪辑相关'
        if k == 'pass':
            ref = src[f*F:(f+9)*F]
        else:
            ref = signal.resample(water,lengths[k]*F)
            if k == 'giant':
                ref = ref[:,::-1]
            if k == 'black':
                ref = ref[:7*F]
        y = fx[(f-1)*F:(f+1)*F+len(ref)]
        corr = sum(signal.correlate(a,b,mode='valid') for a,b in zip(y.T,ref.T))
        actual = f-1+np.argmax(corr)/F
    else:
        lo = max(0,(f-1)*20)
        curve = rise
        if k == 'collapse':
            method = '低频上升'
            low = envelope(signal.sosfilt(signal.butter(2,900,fs=SR,output='sos'),fx,axis=0))
            curve = low - np.mean([np.roll(low,i) for i in range(1,5)],axis=0)
        actual = (lo+np.argmax(curve[lo:(f+1)*20+1]))/20
    err = actual-f
    errors.append(abs(err))
    report.append(f"|{e['name']}|{f}|{actual:.4f}|{err:+.4f}|{method}|")
    if abs(err)>.5:
        print(report[-1])
print('事件数和最大偏差',len(errors),max(errors))
report.append(f'\n共 {len(errors)} 项，最大绝对偏差 {max(errors):.4f} 帧。')
report.append('''
## 每小节混音

按输入前 -ss 和 -t 分段独立测量，门限各自计算。

|小节|画面|LUFS|dBTP|
|---:|---|---:|---:|''')
for bar in sheet['bars']:
    loud,peak = meter(OUT/'film-mix.wav',bar['start'],bar['end'])
    report.append(f"|{bar['bar']}|{bar['name']}|{loud}|{peak}|")

freq, times, power = signal.spectrogram(mix.mean(axis=1), SR,window='hann',nperseg=4096,
                                        noverlap=3296, scaling='spectrum')
db = 10*np.log10(power+1e-15)
bins = np.geomspace(16000,35,560)
img = Image.new('RGB',(1660,640),'#0b1320')
draw = ImageDraw.Draw(img)
colors = np.array([[8,17,30],[17,58,91],[21,149,161],[236,192,104],[255,249,221]])
v = np.clip((db[np.round(bins*4096/SR).astype(int)]+90)/80,0,1)
rgb = np.stack([np.interp(v,np.linspace(0,1,5),c) for c in colors.T],axis=2)
img.paste(Image.fromarray(rgb.astype('uint8')).resize((1584,560)),(60,42))
for i in range(22):
    x = 60+72*i
    draw.text((x+28,18),str(i+1),fill='white')
    draw.line((x,42,x,602),fill='#516677')
for hz in [16000,8000,4000,2000,1000,500,250,125,60,35]:
    draw.text((10,36+np.argmin(abs(bins-hz))),str(hz),fill='white')
draw.text((60,612),'Hz   /   bar      |      mono    Hann 4096    hop 800    |    navy -90 to ivory -10 dBFS',fill='white')
img.save(OUT/'film-spectrum.png')
report.append('''
[本轮混音频谱](film-spectrum.png) 按小节标线，纵轴为对数频率。原分轨剪辑保留前八节音色，后段跟手滑音来自声呐变速。夜里将同一录音分成八个频带逐层撤回、恢复，第二台 Mac 将整段动机升八度再拉回拍长。高通后有信号不能保证真机可辨。未播放，无法确认遮蔽、升八度后的音质、远音接缝或手机实际听感。''')
if '--twice' in sys.argv:
    report.insert(1,'\n执行 `nice -n 10 python3 -B site/tools/score/check.py --twice`，两轮三份 WAV 直接比较全部字节一致，抖音三份 SHA-256 与改前一致。')
(OUT/'验收.md').write_text('\n'.join(report)+'\n')
assert max(errors)<=.5
