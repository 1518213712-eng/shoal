export const header = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 size;
uniform float time, light;
uniform vec3 deep, mid, lit, bg;
float hash(vec2 p){
  vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
`;

export const screen = `
void main(){
  gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
}`;

export const water = `
out vec4 pixel;
float noise(float x){
  float i=floor(x), f=fract(x);
  return mix(hash(vec2(i,1)),hash(vec2(i+1.,1)),f*f*(3.-2.*f));
}
void main(){
  vec2 uv=gl_FragCoord.xy/size;
  float y=1.-uv.y, x=(uv.x-.5)*size.x/size.y;
  float a=(x+.09)/(.65+y*.92);
  float t=time*.16;
  float rays=noise(a*9.+t)*.55+noise(a*27.-t)*.27+noise(a*91.+t)*.13+noise(a*180.-t)*.05;
  float focus=exp(-a*a*1.8);
  float band=pow(rays,2.4)*(.55+focus);
  float fade=pow(1.-y,1.35);
  float field=(.59+focus*.46+band*.84)*fade*light;
  vec3 c=mix(bg,deep,smoothstep(0.,.48,field));
  c=mix(c,mid,min(1.,field*.99));
  c+=lit*(band*.28+focus*.135)*fade*light;
  // 透视压缩的水面碎波
  float z=1./(.075+y);
  float r=sin(4.*z+t+sin(x*z*5.+t)*1.6)+sin(11.*z-t+sin(x*z*9.)*2.);
  c+=lit*pow(max(0.,r*.5),4.)*.44*exp(-y*15.)*light;
  c+=(hash(gl_FragCoord.xy)-.5)*.025;
  pixel=vec4(c,1.);
}`;

export const body = `
layout(location=0) in vec3 pos;
layout(location=1) in vec3 normal;
layout(location=2) in float part;
uniform vec3 eye, center;
uniform mat3 view, model;
uniform float zoom, lengthScale, phase, swing;
out vec3 surface, N, V;
out float depth;
flat out int piece;
void main(){
  surface=pos;
  float s=.5-pos.x, wave=phase-s*7.;
  float d=swing*s*s*sin(wave);
  vec3 p=pos+vec3(0,0,d);
  float slope=swing*(2.*s*sin(wave)-7.*s*s*cos(wave));
  N=model*vec3(normal.x+slope*normal.z,normal.yz);
  V=eye-(center+lengthScale*model*p);
  vec3 q=view*(-V);
  depth=q.z;
  gl_Position=vec4(q.xy*zoom*vec2(size.y/size.x,1.),q.z*1.00002-.02,q.z);
  piece=int(part);
}`;

export const skin = `
in vec3 surface, N, V;
in float depth;
flat in int piece;
uniform vec3 tint;
uniform float ripple, power, off, gather, eyeS, gill, span, fog;
uniform int pattern;
layout(location=0) out vec4 color;
layout(location=1) out vec4 meta;
void main(){
  float s=.5-surface.x, y=surface.y, z=abs(surface.z);
  if(off>=1. || (off>0. && s>1.-off)) discard;
  vec3 n=normalize(N), v=normalize(V);
  if(dot(n,v)<0.) n=-n;
  float rim=pow(1.-max(0.,dot(n,v)),2.8);
  float key=dot(n,normalize(vec3(.25,1.,.32)));
  vec2 p=vec2(s+surface.z*.31,surface.z-y*.59)*28.;
  float t=ripple*.62;
  p+=.58*sin(p.yx*1.43+t);
  float web=sin(p.x+t)+sin(p.y*1.35-t)+.65*cos(p.x*.75+p.y*.9+t);
  float net=exp(-abs(web)*3.6);
  float b=.41+.28*key+.11*n.y+.84*rim+.93*net*max(.1,key+.2);
  int mark=piece==1?1:0;
  if(pattern==1 && piece==0 && s>.27 && y>-.02 && sin(s*144.+y*32.+sin(y*67.))>.25) b*=.46;
  if(pattern>=2 && y>-.037){
    vec2 spot=vec2(s,y+z*.85)*vec2(33.,40.);
    spot.x+=.5*mod(floor(spot.y),2.);
    if(length(fract(spot)-.5)<.24){
      b=pattern==2?b*.23:1.18;
      mark=2;
    }
  }
  if(piece==1) b+=.19*pow(abs(n.y),.5)+.10*rim;
  if(piece==0 && s>gill && s<gill+.083 && abs(y)<.039 && z>.035 && fract((s-.35*y+4.*y*y-gill)*60.)<.31) b*=.2;
  if((piece==2 && z>span-.003 || piece==0 && span==0. && z>.027)){
    float e=length(vec2(s-eyeS,y-(span>0.?-.005:.009)));
    if(e<.015){ b=e<.009?.01:1.; mark=3; }
  }
  if(piece==0 && s<.13 && abs(y+.016+.14*s)<.003) b*=.18;
  float atten=exp(-fog*max(0.,depth-2.));
  color=vec4(tint,1.);
  meta=vec4(clamp(b*power*(.25+.75*light)*.68,0.,1.),float(mark)/4.,gather,atten);
}`;

export const letters = `
uniform sampler2D colors, info, cloud;
uniform int count,front;
uniform float cell;
uniform ivec2 grid;
out vec3 ink;
out float value, alpha;
flat out int glyph;
void main(){
  ivec2 ij=ivec2(gl_VertexID%grid.x,gl_VertexID/grid.x);
  vec2 xy=(vec2(ij)+.5)*cell;
  vec4 c=vec4(0), m=vec4(0);
  for(int j=0;j<4;j++){
    ivec2 at=ij*2+ivec2(j%2,j/2);
    vec4 sampleColor=texelFetch(colors,at,0);
    c+=sampleColor;
    m+=texelFetch(info,at,0);
  }
  float h=hash(vec2(ij));
  gl_PointSize=cell*1.42;
  if(c.a<.5){
    vec2 uv=(vec2(ij)+.5)/vec2(grid);
    vec4 halo=textureLod(colors,uv,2.);
    if(halo.a>.01){
      glyph=20;
      ink=halo.rgb/halo.a;
      value=.5;
      alpha=halo.a*.27*light;
      gl_Position=vec4(2.*xy/size-1.,0.,1.);
      return;
    }
    if(front==1 || h<.952){gl_Position=vec4(2,2,2,1);return;}
    ink=lit;
    value=.45;
    alpha=(h-.952)*10.*light;
    glyph=14+int(hash(vec2(ij.yx))*3.);
    xy.y+=cell*sin(time*.55+h*359.);
  }else{
    m/=c.a;
    ink=c.rgb/c.a;
    float b=m.x/.68;
    int mark=int(round(m.y*4.));
    value=b;
    alpha=m.w;
    glyph=int(clamp(b*8.+h*1.4,0.,8.));
    if(mark==1) glyph=9+int(h*5.);
    if(mark==2) glyph=17+int(h*3.);
    if(mark==3) glyph=18;
    if(c.a<2.5){glyph=14+int(h*3.);value=1.1;alpha*=.99;}
    if(m.z<1.){
      int k=int(h*float(count))%max(1,count);
      vec2 src=count==0?size*.5:texelFetch(cloud,ivec2(k%1024,k/1024),0).xy;
      float u=smoothstep(0.,1.,m.z);
      float a=hash(vec2(ij.yx)+32.)*6.283;
      xy=mix(src,xy,u)+sin(u*3.14159)*vec2(cos(a),sin(a))*h*size.y*.19;
      ink=mix(vec3(1),ink,u);
      value=mix(.88,value,u);
    }
  }
  gl_Position=vec4(2.*xy/size-1.,0.,1.);
}`;

export const print = `
uniform sampler2D atlas;
in vec3 ink;
in float value, alpha;
flat in int glyph;
out vec4 pixel;
void main(){
  vec2 p=(gl_PointCoord-.5)*1.42;
  if(glyph==20){pixel=vec4(ink,alpha*(1.-smoothstep(.1,.71,length(p))));return;}
  vec2 uv=clamp(p+.5,.001,.999);
  float letter=texture(atlas,vec2((float(glyph)+uv.x)/20.,uv.y)).a;
  float square=1.-smoothstep(.448,.505,max(abs(p.x),abs(p.y)));
  float solid=smoothstep(.49,.78,value);
  float glow=max(0.,1.-length(p)*1.41);
  vec3 base=mix(ink,vec3(1),clamp((value-.78)*.95,0.,.68));
  vec3 c=base*(.56+.68*value);
  vec3 dark=mix(bg,ink,.14);
  vec3 rgb=mix(c,mix(c,dark,letter*.88),solid);
  float a=mix(max(letter,glow*.31),square,solid);
  if(glyph>=14 && glyph<=16 && value>1.) a=max(letter,.78*square);
  if(glyph<14 || glyph>16){
    vec3 under=mix(bg,ink,clamp(value*.64,.08,.48));
    rgb=mix(mix(under,c*1.36,letter),rgb,solid);
    a=max(square,glow*.5);
  }
  pixel=vec4(rgb,alpha*a);
}`;
