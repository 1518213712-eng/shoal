import json
import re
import subprocess as sp
from proof import dest, work, sheet, Image

def ff(*args):
    return sp.check_output(['ffmpeg','-v','error','-threads','4','-y',*args])

def probe(path,*options):
    return json.loads(sp.check_output(['ffprobe','-v','error','-of','json',*options,path]))

def frames(path, picks, prefix):
    expr='+'.join(f'eq(n,{x})' for x in picks)
    ff('-i',path,'-vf',f"select='{expr}',scale=540:960:flags=lanczos",
       '-fps_mode','passthrough','-q:v','1','-threads','2',work/'tmp%d.jpg')
    for j,n in enumerate(picks):
        (work/f'tmp{j+1}.jpg').replace(work/f'{prefix}{n}.jpg')

main=dest/'群游-抖音.mp4'
score=json.load(open('site/tools/score/cues.json'))['douyin']
tracks=[]
for path in (main,dest/'群游-抖音-无配乐.mp4'):
    meta=probe(path,'-show_streams','-show_format')
    v,a=meta['streams']
    blobs=path.read_bytes()
    assert 0<blobs.index(b'moov')<blobs.index(b'mdat')
    assert (v['width'],v['height'],v['nb_frames'],v['r_frame_rate'])==(1080,1920,'1120','30/1')
    assert (v['codec_name'],v['profile'],v['pix_fmt'])==('h264','High','yuv420p')
    assert all(v[k]=='bt709' for k in ('color_space','color_transfer','color_primaries'))
    assert abs(float(meta['format']['duration'])-1120/30)<.01 and 12e6<int(v['bit_rate'])<16e6
    assert a['codec_name']=='aac' and abs(int(a['bit_rate'])-256000)<20000
    video=ff('-i',path,'-map','0:v','-c','copy','-f','hash','-').decode().strip()
    tracks.append(video)
    print(path.name, v['nb_frames'],v['width'],v['height'],v['profile'],v['pix_fmt'],v['color_space'],meta['format']['duration'],v['bit_rate'],a['bit_rate'],video)
assert tracks[0]==tracks[1]
loud=sp.run(['ffmpeg','-hide_banner','-i',main,'-vn','-af','ebur128=peak=true','-f','null','-'],capture_output=True,text=True,check=True).stderr.split('Summary:')[-1]
print(loud)
assert abs(float(re.search(r'I:\s+([-\d.]+) LUFS',loud)[1])+14)<=.7
keys={round(float(item['pts_time'])*30) for item in probe(main,'-select_streams','v:0','-show_entries','packet=pts_time,flags')['packets'] if 'K' in item['flags']}
expected={b['start'] for b in score['bars']}|{c['frame'] for c in score['cues'] if c['type'] in ('choice','handoff','shatter','shark','slam')}
offsets=[min(abs(k-n) for k in keys) for n in expected]
print('编码关键帧',sorted(keys),'最大偏差',max(offsets))
assert max(offsets)<=1
with open(dest/'切点.md','w') as out:
    print('# 剪辑时间表\n\n30 fps，首帧为 0。合成器按整数帧切镜，编码器按秒接收强制关键帧时间。表中按 ffprobe 的显示时间戳找最近的编码关键帧。部分编码关键帧比画面变化晚一帧。\n\n| 内容 | 节拍表与合成帧 | 编码关键帧 | 帧差 |\n|---|---:|---:|---:|',file=out)
    names={c['frame']:c['name'] for c in score['cues']}
    names.update({b['start']:b['name'] for b in score['bars']})
    for n in sorted(expected):
        k=min(keys,key=lambda x:abs(x-n))
        print(f'| {names[n]} | {n} | {k} | {k-n} |',file=out)
    print('\n下列为镜头内的动作起点，列出合成帧号。\n',file=out)
    for label,types in [('四鱼擦镜','pass'),('复制粘贴','copy paste'),('打字','key'),('回车和碎开','enter shatter collapse'),('分工轮换','vendor'),('熄灭','dim'),('选择和点击','choice reassign handoff'),('手机批准','allow slam'),('群游','gather logo scatter')]:
        ns=[str(c['frame']) for c in score['cues'] if c['type'] in types.split()]
        print('- '+label+'　'+'、'.join(ns),file=out)
picks=[b+offset for b in range(0,1120,56) for offset in (5,36)]
frames(main,[0]+picks+[1119],'e')
sheet(picks,8,'sheet','e',True)
pair=Image.new('RGB',(1080,960))
for j,n in enumerate([1119,0]):
    pair.paste(Image.open(work/f'e{n}.jpg'),(540*j,0))
pair.save(dest/'首尾.jpg',quality=96)
low=work/'3m.mp4'
ff('-i',main,'-an','-c:v','libx264','-threads','4','-preset','veryfast','-b:v','3M','-maxrate','3M','-minrate','3M','-bufsize','3M','-x264-params','nal-hrd=cbr',low)
print('转压码率',probe(low,'-show_streams')['streams'][0]['bit_rate'])
samples=[0,147,364,518,818,1040]
frames(low,samples,'low')
sheet(samples,3,'3Mbps','low')
assert Image.open(dest/'封面.jpg').size==(1080,1920)
script=(dest/'发布文案.md').read_text()
titles=re.findall(r'^\d\. (.*)$',script,re.M)
assert len(titles)==3 and max(map(len,titles))<=30
rates=[len(re.sub(r'\W','',line))/(float(end)-float(start)) for start,end,line in re.findall(r'00:([\d.]+)–00:([\d.]+) \| (.*?) \|',script) if not line.startswith('（')]
print('标题长度',list(map(len,titles)),'口播最高字速',max(rates))
assert max(rates)<=4.5 and not re.search('[!！]|最强|第一|全网',script)
