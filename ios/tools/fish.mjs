// fish.ts 中的鱼身比例不是 pool 参数。直接读字面量，避免两边改出不同的轮廓。
import {readFileSync, writeFileSync} from "node:fs";
import ts from "typescript";
const file = ts.createSourceFile("fish.ts",readFileSync("phone/src/fish.ts","utf8"),ts.ScriptTarget.Latest);
const values = new Map();
function literal(v){
  if(ts.isArrayLiteralExpression(v)) return v.elements.map(literal);
  if(ts.isObjectLiteralExpression(v)) return Object.fromEntries(v.properties.map(x=>[x.name.text,literal(x.initializer)]));
  if(ts.isNumericLiteral(v)) return Number(v.text);
  if(ts.isIdentifier(v) && values.has(v.text)) return values.get(v.text);
  if(ts.isSatisfiesExpression(v)) return literal(v.expression);
  throw Error(v.getText(file));
}
for(const item of file.statements) if(ts.isVariableStatement(item)) for(const d of item.declarationList.declarations){
  if(["NODES","CLASSIC","NECK","SHAPES"].includes(d.name.text)) values.set(d.name.text,literal(d.initializer));
}
const shapes = Object.entries(values.get("SHAPES"));
writeFileSync("ios/Shoal/Water/SharkMesh.swift",`// 由 ios/tools/fish.mjs 生成。鱼身取自 ascii-sharks，MIT，版权 2026 drewdi。
enum SharkKind: String, CaseIterable {
    case ${shapes.map(([k])=>k).join(", ")}
    static let nodes = ${values.get("NODES")}
    var profile: Profile {
        switch self {
${shapes.map(([k,s])=>`        case .${k}: Profile(w: ${JSON.stringify(s.w)}, pec: ${JSON.stringify(s.pec)}, dorsal: ${JSON.stringify(s.dorsal)}, tail: ${s.tail}, head: ${JSON.stringify(s.head??[]) .replace("[]","nil")})`).join("\n")}
        }
    }
}
`);
