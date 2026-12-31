import { disks } from "../disk";
import type { CarryCalls, Parcel } from "../../../product/extras";
import { invalid, Refusal, Transfers } from "./files";
import { t } from "../../../product/i18n";
import { type Conversation, permitted } from "./project";

export interface CarryOptions { conversation(talk: string): Conversation | undefined }
type Handlers = { [K in keyof CarryCalls]: (arg: CarryCalls[K][0]) => Promise<CarryCalls[K][1]> };

function shape(arg: object, fields: string[]) {
  if (!arg || typeof arg !== "object" || Array.isArray(arg) || Object.keys(arg).length !== fields.length ||
      !fields.every(key => Object.hasOwn(arg, key))) throw invalid();
}

/** 把文件交给设备。每次认证连接新建；ref 只在这一次连接里有效。 */
export class Carry {
  private transfers = new Transfers(disks.read.bind(disks));
  private closed = false;
  constructor(private readonly options: CarryOptions) {}

  readonly calls: Handlers = {
    "file.pick": async arg => {
      this.active();
      shape(arg, ["talk", "path"]);
      if (typeof arg.path !== "string" || !arg.path || arg.path.length > 4096 || /\0|\p{Cs}/u.test(arg.path)) throw invalid();
      if (typeof arg.talk !== "string" || !arg.talk || arg.talk.length > 256) throw invalid();
      try {
        const { file, st } = await permitted(this.options.conversation(arg.talk), arg.talk, arg.path);
        this.active();
        return this.transfers.add(file, { canonical: true, project: st });
      } catch (e) {
        throw e instanceof Refusal ? e : invalid();
      }
    },
    "file.get": async arg => {
      this.active();
      shape(arg, ["ref", "from"]);
      return this.transfers.get(arg);
    },
  };

  /** 后台自己挑好的文件，不是设备报上来的路径。 */
  give(file: string, options: { name?: string; cleanup?: () => void } = {}): Parcel {
    this.active();
    return this.transfers.add(file, { ...options, canonical: true });
  }
  drop(ref: string) { this.transfers.drop(ref); }

  private active() {
    if (this.closed) throw new Refusal(t("连接已断开，请重新连接"));
  }

  close() {
    this.closed = true;
    this.transfers.close();
  }
}
