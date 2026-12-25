import { VENDORS } from "../../src/vendors";

export default function scene(time,{width,height}){
  const tall=width<height, nine=width===1800&&height===1200;
  const camera={position:[0,0,3],target:[0,0,0],fov:nine?8:42};
  const fish=VENDORS.slice(0,nine?9:tall?4:1).map(({kind,night},i)=>{
    const base={kind,color:night,swing:.052,phase:time*2+1.3};
    if(nine) return {...base,position:[(i%3-1)*.211,(1-Math.floor(i/3))*.14,0],size:.187,direction:[1,.04,.38],roll:.52};
    if(tall)return {...base,position:[(i%2?1:-1)*.238,.55-i*.38,.5],direction:[i%2?-.54:.54,(i-1.5)*.24,1],roll:i%2?.35:-.32,size:1.29};
    return {...base,position:[-.32,0,0],size:3.5,direction:[1,.02,.63],roll:.54};
  });
  return {time,camera,fish,fog:.065};
}
