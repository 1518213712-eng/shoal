const number = "(\\d+(?:\\.\\d+)?)";
const suffix = /([%a-zA-Zµ秒毫分时小天次个行件元钟字节万亿人帧度℃°/]+)/.source;
const cell = new RegExp("^"+number+"\\s*"+suffix+"?$");
const pair = new RegExp("^([^→\\d]{1,40}?)\\s*"+number+"\\s*"+suffix+"?\\s*→\\s*"+number+"\\s*"+suffix+"$");

export function columns(rows:string[][]) {
  if (rows.length<3) return [];
  return rows[0].flatMap((_,index)=>{
    if (!index) return [];
    const parsed=rows.map(row=>cell.exec(row[index]?.trim()));
    const unit=parsed[0]?.[2]??"";
    if (parsed.some(m=>!m || (m[2]??"")!==unit)) return [];
    const values=parsed.map(m=>Number(m![1])), max=Math.max(...values);
    return max>0 && Number.isFinite(max) ? [{index,values,max,unit}] : [];
  });
}
export function ordered(labels:string[]) {
  if (labels.length<5) return false;
  const values=labels.map(x=>{
    if (/^\d+$/.test(x)) return Number(x);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(x)) return NaN;
    const date=Date.parse(x);
    return Number.isFinite(date) && new Date(date).toISOString().slice(0,10)===x ? date : NaN;
  });
  return labels.every(x=>x.includes("-")===labels[0].includes("-")) && values.every((n,i)=>Number.isFinite(n)&&(!i||n>values[i-1]));
}
export function comparison(text:string) {
  const m=pair.exec(text.trim());
  if (!m || m[3] && m[3]!==m[5]) return;
  const before=Number(m[2]), after=Number(m[4]);
  if (Math.max(before,after)>0 && Number.isFinite(before+after)) return {before,after,unit:m[5]};
}
