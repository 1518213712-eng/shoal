// 给 mountWater 的片元程序。保留 deep 的光场，只替换坐标入口、遮光和最后的混合。
import {light,look} from './source'
const {refract:r,wave:w}=look
export const shader=light.slice(0,light.indexOf('void main')).replace('uniform vec2 uQuiet;','')+`
uniform vec3 sky[3],wash[7],fish[5],amber;
uniform vec4 box[8],quiet[8];
uniform float radius[8],offset,fin,count,plain,fishAlpha;
uniform sampler2D lut;
float part(float a,float b,float v){return clamp((v-a)/(b-a),0.,1.);}
vec3 body(float y,float h){
 float m=max(60.,h*.34-uSky);
 vec3 c=mix(wash[0],wash[1],part(-6.,3.,y));
 c=mix(c,wash[2],part(3.,24.,y));
 c=mix(c,wash[3],part(24.,46.,y));
 c=mix(c,wash[4],part(46.,m,y));
 c=mix(c,wash[5],part(m,h*.76-uSky,y));
 return mix(c,wash[6],part(h*.76-uSky,h-uSky,y));
}
void main(){
 vec2 c=vec2(gl_FragCoord.x,uGrid.y-gl_FragCoord.y),p=c*uCell,wh=uGrid*uCell;
 float rim=0.,hush=0.;
 for(int i=0;i<8;i++){
  vec2 b=abs(p-quiet[i].xy)-quiet[i].zw;
  hush=max(hush,(1.-smoothstep(-5.,20.,max(b.x,b.y)))*step(1.,quiet[i].z));
  vec2 v=p-box[i].xy;
  float r=radius[i];
  vec2 d=abs(v)-box[i].zw+r;
  float depth=r-length(max(d,0.))-min(0.,max(d.x,d.y));
  // 水画在 4×6 的格子上。只有整个格子都在玻璃里才折射，否则 Safari 会在圆角外露出亮方块。
  float guard=length(uCell)*.5;
  if(depth>=guard && depth<${r.bezel}. && box[i].z>0.){
    vec2 n=max(d,0.);
    if(max(n.x,n.y)<.001)n=d.x>d.y?vec2(1.,0.):vec2(0.,1.);
    float u=(depth-guard)/(${r.bezel}.-guard);
    rim=texture2D(lut,vec2((floor(u*512.+.5)+.5)/513.,.5)).r;
    p-=normalize(n)*sign(v)*rim*${r.depth}.;
    break;
  }
 }
 p.x-=offset;
 vec2 q=p;
 float x=floor(p.x/8.)*8.;
 float line=uSky-${w.lift}.+texture2D(lut,vec2((floor((x+512.)/8.)+.5)/513.,.5)).g*255.;
 float dy=p.y-line;
 vec3 col=body(p.y-uSky,wh.y);
 if(dy<0.) {
  col=mix(sky[0],sky[1],part(0.,uSky*.6,p.y));
  col=mix(col,sky[2],part(uSky*.6,uSky,p.y));
 }else if(dy<6.){
  float glint=pow(max(0.,sin(x*.006-uT*.45)),10.);
  col=mix(col,uBase,mix(.66+.34*glint,.21+.6*glint,plain));
 }else{
 `+light.slice(light.indexOf('float depth=(p.y'),light.indexOf('// 中间'))+`
  sum+=light;tint+=uBase*light;
  float lv=floor(min(sum,1.)*6.+bayer(c))/6.;
  float flow=.5+.5*sin(q.x*.011-uT*.5+sin(q.y*.013+uT*.16)*1.7);
  float dots=step(mod(c.x,5.),1.)*step(mod(c.y,3.),1.)*(.035+flow*flow*flow*.1);
  float alpha=(lv*mix(.3,.42,uNight)+dots)*(1.-.72*hush);
  vec3 tintColor=tint/max(.001,sum);
  col=mix(mix(col,tintColor,alpha),col+tintColor*alpha,uNight);
  for(int i=0;i<5;i++){
   if(float(i)>=count)break;
   float id=float(i),s=mod(uT*14.+(id+.5)*wh.x/count,wh.x+28.)-14.;
   vec2 f=floor(p/uCell)-floor(vec2(s,uSky+46.+5.*sin(uT+id))/uCell);
   if((abs(f.x)<=1.&&abs(f.y)<=1.&&!(f.x==1.&&f.y==-1.))||
      (abs(f.x)==2.&&f.y==0.)||(f.x==-3.&&abs(f.y)==1.))col=mix(col,fish[i],fishAlpha);
  }
 }
 float fx=p.x-fin;
 if(fin>=0.&&dy<=2.&&dy>=-17.&&fx>-7.&&fx<11.+dy*.92)col=amber;
 gl_FragColor=vec4(col+rim*.14*uBase,1.);
}`
