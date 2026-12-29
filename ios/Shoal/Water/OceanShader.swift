// 格子内的颜色先按网页 ImageData 的精度取整，最后叠两道一像素的网线。
let oceanShader = """
#include <metal_stdlib>
using namespace metal;
// bg.w、deep.w 是画布从左上角裁掉多少像素，mid.w 是看得见的那一段有半边多宽（格）。
struct Scene { float4 size, clock, look, bg, deep, mid, lit, accent; };
vertex float4 waterVertex(uint id [[vertex_id]]) {
    return float4(id==1 ? 3.0 : -1.0,id==2 ? 3.0 : -1.0,0,1);
}
float2 edge(float j, constant Scene &s) {
    float halfW=s.size.x/2;
    float w=(s.mid.w+8)*s.clock.z*(1+.16*sin(j*.13+1)+.09*sin(j*.31+s.clock.x*6))-2;
    return floor(float2(halfW-w,halfW+w)+.5);
}
fragment float4 waterFragment(float4 p [[position]], constant Scene &s [[buffer(0)]],
                              device const float *wave [[buffer(1)]], device const float4 *fish [[buffer(2)]]) {
    float2 cell=(p.xy+float2(s.bg.w,s.deep.w))/s.size.z;
    float i=floor(cell.x), j=floor(cell.y);
    uint n=uint(j)*uint(s.size.x)+uint(i);
    float t=s.clock.y,y=j/s.size.y;
    bool night=s.size.w>0;
    float k=mix(s.look.x,s.look.y,sqrt(y));
    float wx=sin(j*.085+t*.29)*1.5+sin(j*.21-t*.17)*.5+t*.12, wy=j*.2-t*.21;
    float c=max(0.f,1-abs(sin(i*.155+wx)+sin(wy+sin(i*.07-t*.23)*1.5))*1.15);
    float crest=c*c*c*s.look.z*(.8-y*.45);
    float3 bg=s.bg.xyz, deep=s.deep.xyz, mid=s.mid.xyz, lit=s.lit.xyz;
    float3 v=mix(mix(bg,deep,night?.6f:.75f),mid,k+crest*.45);
    v=rint(mix(v,lit,crest*(night?.34:.5)));
    float h=wave[n];
    if(h>.012) v=rint(mix(v,lit,min(.92f,h*1.35)));
    if(h<-.02) v=rint(mix(v,mix(bg,deep,.3f),min(.5f,-h)));
    float4 ink=fish[n];
    if(ink.w>0 && s.clock.w>.02) {
        float3 skin=ink.xyz;
        v=rint(mix(v,skin,s.clock.w*(night?ink.w:.34+ink.w*.66)));
        if(ink.w>.94) v=rint(mix(v,mix(skin,float3(night?255:0),night?.4f:.24f),s.clock.w*.8));
    }
    if(s.clock.z>=0) {
        float2 clip=edge(floor(j/3)*3,s);
        if(i>=min(clip.x,clip.y) && i<max(clip.x,clip.y)) return float4(0);
        float2 e=edge(j,s);
        float off=i<e.x?e.x-i:max(0.f,i-e.y);
        if(off==0) v=deep;
        else if(off<5) v=rint(mix(v,lit,(1-off/5)*.9));
    }
    float3 gap=float3(night?0:255);
    if(fract(cell.x)<s.look.w) v=mix(v,gap,.3f);
    if(fract(cell.y)<s.look.w) v=mix(v,gap,.3f);
    return float4(v/255,1);
}
"""
