// 手机按钮和后台批准记录共用这两句，不依赖网页或生成的界面模块。
export const approvalLabel = {
  talk:{zh:"这段对话里都允许",en:"Allow for this conversation"},
  always:{zh:"本项目始终允许",en:"Always allow in this project"},
};

export type Keep = "talk" | "always";
export type AnswerState = { ok:boolean; until:number; saving?:never }
  | { saving:"busy"|"failed"; ok?:never; until:0 };

// 处理进度不改变卡片内容，编号、预览和展开状态沿用原来的。
export function askSignature(ask:{busy?:true}) {
  return JSON.stringify({...ask,busy:undefined});
}

export function approvalHeading(a:{area?:string; task?:string; project?:string}) {
  return a.area ?? a.task ?? a.project ?? "";
}

export function scopeDetail(key:Keep,who:string,area:string,lang:"zh"|"en") {
  const letters=Array.from(area);
  if(letters.length>28)area=letters.slice(0,12).join("")+"…"+letters.slice(-15).join("");
  if(key==="talk") return lang==="zh"
    ? `${who} 在「${area}」的这段对话里不再问，别的对话照旧`
    : `${who} won’t ask again in this conversation in “${area}” only.`;
  return lang==="zh"
    ? `${who} 在「${area}」的所有对话里都不再问`
    : `${who} won’t ask again in any conversation in “${area}”.`;
}

export function previewTitle(last:string,title:string) {
  if(last===title || /[\r\n]/.test(title))return title;
  let k=0;
  while(k<title.length && last[k]===title[k])k++;
  return k>24 ? "…"+title.slice(k-10) : title;
}

// 行高和可见区域都按各段排版计算。段落间距和内边距只移动起点，不增加行数。
export function hiddenLines(bottom:number,blocks:{top:number;height:number;line:number}[]) {
  let result=0;
  for(const {top,height,line} of blocks){
    if(!(line>0))continue;
    const total=Math.round(height/line);
    const shown=Math.max(0,Math.floor((bottom-top+0.5)/line));
    result+=Math.max(0,total-shown);
  }
  return result;
}
