import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Accounts } from "./accounts";

const dir = mkdtempSync(join(tmpdir(), "shark-try-"));
process.env.SHARK_HOME = dir;
const accounts = new Accounts({ dir, log() {}, changed() {} });
try {
  await accounts.check(true);
  for (const { id, state, models, wins, plan, why } of accounts.members()) {
    const line = JSON.stringify({ id, state, plan, why, models: models.map((m) => m.id + (m.efforts ? "[" + m.efforts.join(",") + "]" : "")), wins });
    console.log(line.replace(/[^"\s]+@[^"\s]+/g, "***"));
  }
} finally {
  accounts.stop();
  rmSync(dir, { recursive: true, force: true });
}
