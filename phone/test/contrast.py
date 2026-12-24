import sys
import json,re
from PIL import Image
def channel(i):
 v=i/255
 return v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4
C=list(map(channel,range(256)))
def lum(pixel):
 r,g,b=pixel[:3]
 return C[r]*.2126+C[g]*.7152+C[b]*.0722
out={}
failures=0
for file,rows in json.load(open(sys.argv[1]+'/text.json')).items():
 im=Image.open(sys.argv[1]+'/bgs/'+file+'.png')
 for x,y,a,b,color,sel,body in rows:
  if a<=x or b<=y:continue
  fg=lum([round(float(v)*255) for v in color[11:-1].split()] if color.startswith('color(srgb ') else list(map(int,re.findall(r'\d+',color))))
  bg=map(lum,im.crop((x,y,a,b)).getdata())
  ratio=min((max(fg,v)+.05)/(min(fg,v)+.05) for v in bg)
  key=file[:-2]+' '+sel+' '+str(body)
  if key not in out or ratio<out[key][0]:out[key]=(round(ratio,3),[x,y,a,b],color)
for body in [True,False]:
 vals=sorted((v,k) for k,v in out.items() if k.endswith(str(body)))
 fail=[p for p in vals if p[0][0]<(7 if body else 4.5)]
 failures+=len(fail)
 print('body' if body else 'small',len(vals),'failed',len(fail))
 print(*vals[:7],sep='\n')
json.dump(out,open(sys.argv[2],'w'),indent=1)
if failures:sys.exit(1)
