"""短片验收：python3 -B site/tools/film/check.py [wide-zh …]。直接查成片，不用中间帧；报告写在 dist/film/验收.md。"""
import json
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image

OUT, WORK = Path('site/media/film'), Path('dist/film')
FILM = json.loads(Path('site/tools/score/cues.json').read_text())['film']
N, SECONDS = FILM['frames'], FILM['frames']/30
# 画面上要在这一帧变的
CUTS = {'enter','shatter','drop','vendor','freeze','slam','phone','app','swipe','dark','lit','timeline','quota','black','refill','mac','gather','result','dawn','logo'}
OLD = re.compile('竖屏|睡着|醒来|portrait|sleep|wake up', re.I)
SHOUT = re.compile('[!！]|成功|最强')

def loud(path):
    text = subprocess.run(['ffmpeg','-nostdin','-hide_banner','-threads','1','-i',path,'-vn','-af','ebur128=peak=true:framelog=verbose','-f','null','-'], check=True, capture_output=True, text=True).stderr.split('Summary:')[-1]
    return tuple(float(re.search(k+r':\s+([-\d.]+)', text)[1]) for k in ('I','Peak'))

def review(name):
    bad, path, poster = [], OUT/f'{name}.mp4', OUT/f'{name}-poster.webp'
    def need(ok, what):
        if not ok: bad.append(what)
    data = json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-show_format','-of','json',path]))
    video, audio = (next(s for s in data['streams'] if s['codec_type'] == k) for k in ('video','audio'))
    w, h = (1920,1080) if name.startswith('wide') else (1080,1920)
    size, content = path.stat().st_size, path.read_bytes()
    need(size <= 10_000_000, f'大小 {size}')
    need(poster.stat().st_size <= 250_000, '封面太大')
    need(0 < content.index(b'moov') < content.index(b'mdat'), 'moov 不在前面')
    need((video['codec_name'],video['pix_fmt'],audio['codec_name']) == ('h264','yuv420p','aac'), '编码')
    need((video['width'],video['height']) == (w,h), '尺寸')
    need(video['nb_frames'] == str(N) and video['r_frame_rate'] == '30/1', f"帧数 {video['nb_frames']}")
    need(abs(float(video['duration'])-SECONDS) < .002 and abs(float(data['format']['duration'])-SECONDS) < .03, '时长')
    with Image.open(poster) as m: need(m.size == (w,h) and m.format == 'WEBP', '封面尺寸')
    lufs, peak = loud(path)
    need(abs(lufs+14) <= .5, f'响度 {lufs}')
    if source is not None:
        need(abs(source[0]+14) <= .3 and source[1] <= -1, f'原声轨 {source}')
    need(peak <= -1, f'成片真峰值 {peak}')
    vtt = (OUT/f'{name}.vtt').read_text()
    times = re.findall(r'(\d\d):(\d\d):([\d.]+) --> (\d\d):(\d\d):([\d.]+)', vtt)
    spans = [(int(a)*3600+int(b)*60+float(c), int(d)*3600+int(e)*60+float(f)) for a,b,c,d,e,f in times]
    need(vtt.startswith('WEBVTT') and len(spans) == 10 and abs(spans[-1][1]-SECONDS) < .002, '字幕条数或结尾')
    need(all(a < b for a,b in spans) and all(x[1] <= y[0]+1e-6 for x,y in zip(spans,spans[1:])), '字幕时刻')
    need(not OLD.search(vtt) and not SHOUT.search(vtt), '字幕用词')
    need(not re.search('[一-鿿]', vtt) if name.endswith('en') else bool(re.search('[一-鿿]', vtt)), '字幕语言')
    sw, sh = (192,108) if name.startswith('wide') else (108,192)
    raw = subprocess.run(['ffmpeg','-nostdin','-v','error','-threads','1','-i',path,'-an','-vf',f'scale={sw}:{sh}:flags=area','-pix_fmt','rgb24','-f','rawvideo','-'], check=True, capture_output=True).stdout
    px = np.frombuffer(raw,'uint8').reshape(-1,sh,sw,3).astype('float32'); need(len(px) == N, f'解出 {len(px)} 帧')
    mean = px.mean((1,2,3)); top = np.percentile(px.max(3).reshape(len(px),-1),99.5,axis=1)
    dark = [int(f) for f in np.flatnonzero((mean < 5) | (top < 60))]; need(not dark, f'黑帧 {dark[:12]}')
    step = np.diff(mean, prepend=mean[0]); beats = {e['frame'] for e in FILM['cues']}
    # 一帧亮一帧灭，又不在拍点上，就是闪帧；拍点上的白光是一路暗下去的
    flash = [f for f in range(1,len(px)-1) if step[f]*step[f+1] < 0 and min(abs(step[f]),abs(step[f+1])) > 14 and not any(abs(f-b) <= 1 for b in beats)]
    need(not flash, f'闪帧 {flash}')
    move = np.zeros(len(px)); move[1:] = np.abs(np.diff(px,axis=0)).mean((1,2,3)); beat = []
    for e in FILM['cues']:
        if e['type'] not in CUTS: continue
        f = e['frame']; a = max(1,f-4); got = a+int(np.argmax(move[a:f+5])); beat.append((e['name'],f,got)); need(abs(got-f) <= 1, f"拍点 {e['name']} {f} 实际 {got}")
    # 每两秒至少一次大的变化：一拍之内，四分之一以上的画面明显变了
    big = [f for f in range(14,len(px)) if (np.abs(px[f]-px[f-14]).max(2) > 24).mean() >= .25]
    gaps = [(b-a,a) for a,b in zip([0,*big],[*big,N])]; still, since = max(gaps); need(still <= 60, f'{since} 帧起 {still} 帧没有大变化')
    return dict(name=name,bad=bad,size=size,poster=poster.stat().st_size,lufs=lufs,peak=peak,beat=beat,off=max(abs(g-f) for _,f,g in beat),still=still,darkest=round(float(mean.min()),1))

mix = Path('dist/score/film-mix.wav')
source = loud(mix) if mix.exists() else None
names = sys.argv[1:] or ['wide-zh','tall-zh','wide-en','tall-en']
with ThreadPoolExecutor(4) as pool: got = list(pool.map(review,names))
words = [f'{p}:{i}' for p in [*Path('site/tools/film').iterdir(),Path('site/tools/score/cues.json'),Path('site/tools/score/film.py'),Path('site/tools/app-take.sh'),*Path('site/tools/take').glob('*.py'),*OUT.glob('*.vtt')] if p.is_file() and p.name != 'check.py' for i,line in enumerate(p.read_text().splitlines(),1) if OLD.search(line)]
rows = ['# 群游官网短片验收','',f'{N} 帧，30 帧每秒，{SECONDS:.4f} 秒。每项都从成片里量。','','|版本|字节|封面|LUFS|dBTP|拍点最大偏差|最长没有大变化|最暗一帧|结果|','|---|---:|---:|---:|---:|---:|---:|---:|---|']
rows += [f"|{g['name']}|{g['size']:,}|{g['poster']:,}|{g['lufs']}|{g['peak']}|{g['off']} 帧|{g['still']} 帧|{g['darkest']}|{'过' if not g['bad'] else '；'.join(g['bad'])}|" for g in got]
rows += ['',f"旧功能的词：{len(words)} 处 {' '.join(words)}",'','|事件|节拍表|'+'|'.join(g['name'] for g in got)+'|','|---|---:|'+'---:|'*len(got)]
rows += [f'|{b[0]}|{b[1]}|'+'|'.join(str(g['beat'][i][2]) for g in got)+'|' for i,b in enumerate(got[0]['beat'])]
if source is None:
    rows.append('缺少原声轨，未核对混音文件响度和峰值。')
    print(rows[-1])
WORK.mkdir(parents=True, exist_ok=True)
(WORK/'验收.md').write_text('\n'.join(rows)+'\n'); print('\n'.join(rows[4:12+len(got)-4]))
sys.exit(bool(words or any(g['bad'] for g in got)))
