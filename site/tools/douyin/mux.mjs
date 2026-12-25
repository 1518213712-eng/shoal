import { execFileSync } from 'node:child_process'
import { renameSync } from 'node:fs'

const dir='dist/douyin'
for(const key of ['mix','sfx']){
 const tmp=dir+'/work/'+key+'.mp4'
 // 显式写入码流和容器的色彩标记，避免 JPEG 的默认色彩属性一路传到 MP4。
 execFileSync('ffmpeg',['-loglevel','error','-y','-i',dir+'/work/v.mp4','-i','dist/score/douyin-'+key+'.wav',
  '-c:v','copy','-bsf:v','h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1',
  '-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709',
  '-c:a','aac_at','-aac_at_mode','cbr','-b:a','256k','-movflags','+faststart+write_colr',tmp])
 renameSync(tmp,dir+'/群游-抖音'+(key==='mix'?'':'-无配乐')+'.mp4')
}
