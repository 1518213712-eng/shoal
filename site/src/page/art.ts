// 静图用的画面：没有 WebGL2、减少动态、分享图。和动的那版同一个引擎、同一套颜色。
import { createOcean, type Fish } from "../ocean";
import { HUES, type Hue } from "../../../shared/waters";
import { VENDORS } from "../vendors";
import { shade } from "./theme";
import { CAMERA, fish, giant, type Pose } from "./school";
const c = document.createElement("canvas"), clear = document.createElement("canvas");
const sea = createOcean(c, { preserve: true, layer: "all" })!, alone = createOcean(clear, { preserve: true, layer: "near" })!;
const give = (from: HTMLCanvasElement, type = "image/png") => from.toDataURL(type, .95).split(",")[1]!;
const T = 4.2;
export const water = (hue: Hue, night: boolean, w: number, h: number, cast: [string, Pose][], surface = 46, big?: [number, number], quiet?: [number, number, number, number]) => {
  const v = { w, h, day: !night }, all: Fish[] = cast.map(([id, p]) => fish(id, p, v, T));
  if (big) all.push(...giant(v, 1, big[0], big[1], T, false));
  sea.resize(w, h, 5);
  sea.draw({ time: T, camera: CAMERA, fog: .1, fish: all, water: shade(night ? hue : "abyss", true), pool: { surface, tint: shade(hue, night), ratio: 1, quiet } }); return give(c);
};
const lone = (w: number, h: number, step: number, all: Fish[]) => { alone.resize(w, h, step); alone.draw({ time: T, camera: CAMERA, fog: .1, fish: all, water: shade("abyss", true) }); return give(clear); };
export const shark = (i: number) => { const w = 1200, h = 620, wide = i === 0 || i === 8; return lone(w, h, 6, [fish(VENDORS[i]!.id, { x: w / 2, y: h / 2, len: 1000, dir: [-1, .07], z: wide ? .5 : .26, roll: wide ? .74 : .3, near: true, bright: 1.2 }, { w, h, day: false }, T)]); };
export const swarm = () => { const w = 1500, h = 640; return lone(w, h, 6, giant({ w, h, day: false }, 1, h * .5, w * .94, T, false)); };
Object.assign(window, { art: { water, shark, swarm, HUES, ids: VENDORS.map((v) => v.id) } });
