#!/bin/zsh
set -e
S=$1
D=dist/ios/look/arrive
A=io.github.1518213712-eng.shoal
xcrun simctl ui $S appearance dark
for n in 0 10 25 40 55 60 63 69 75 83 93; do
 xcrun simctl launch --terminate-running-process $S $A -demo connecting -sample $n >/dev/null
 sleep ${WAIT:-1.8}
 xcrun simctl io $S screenshot --type=png $D/app-$n.png >/dev/null 2>&1
done
xcrun simctl terminate $S $A
python3 - <<'PY'
from pathlib import Path
from PIL import Image
import numpy as np
d=Path('dist/ios/look/arrive')
with open(d/'difference.csv','w') as out:
 print('seconds,frame,mean_absolute_RGB_0_255',file=out)
 for n in (0,10,25,40,55,60,63,69,75,83,93):
  a,b=[Image.open(d/f'{src}-{n}.png').convert("RGB") for src in ('web','app')]
  assert a.size==b.size,(a.size,b.size)
  pair=Image.new('RGB',(2*a.width,a.height))
  pair.paste(a);pair.paste(b,(a.width,0));pair.save(d/f'pair-{n:02}.png')
  print(f'{min(60,n)/30+max(0,n-60)/60:.3f},{n},{np.abs(np.asarray(a,dtype=np.int16)-np.asarray(b)).mean():.4f}',file=out)
PY
cat $D/difference.csv
