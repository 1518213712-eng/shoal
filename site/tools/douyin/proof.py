from PIL import Image,ImageDraw
from pathlib import Path
import sys
dest=Path('dist/douyin')
work=dest/'work'
def sheet(indices,cols,name,prefix='p',guides=False):
    result=Image.new('RGB',(270*cols,480*((len(indices)+cols-1)//cols)))
    for j,f in enumerate(indices):
        img=Image.open(work/f'{prefix}{f}.jpg').resize((270,480),Image.Resampling.LANCZOS)
        if guides:
            draw=ImageDraw.Draw(img)
            draw.rectangle((20,65,230,350),outline='#64fdb7')
            draw.text((6,6),str(f),fill='white')
        result.paste(img,(j%cols*270,j//cols*480))
    result.save(dest/(name+'.jpg'),quality=95,subsampling=0)
if __name__=='__main__':
    if len(sys.argv)>1:
        sheet([int(n) for n in sys.argv[1:]],6,'work/review')
    else:
        sheet([f+b for b in range(0,1120,56) for f in (5,36)],8,'sheet','f',True)
        sheet([1119,0],2,'首尾','f')
