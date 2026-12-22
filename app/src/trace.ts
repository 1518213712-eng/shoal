// 对话、询问和侧栏共用的 agent 简称。
import { ai, nameOfModel, whoOf } from "./data";

/** 地方小、旁边又没写模型时，总控派出去的小模型直接叫它的型号，免得和总控重名。 */
export const callName = (id: string) => { const [a, n] = id.split("^"), m = a!.split("~")[1]; return `${m ? nameOfModel(whoOf(id), m) : ai(id).name}${n ? ` ${n}` : ""}`; };
