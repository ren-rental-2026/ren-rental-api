/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { spawnSync } from "node:child_process";
import process from "node:process";
import console from "node:console";

const npmCli = process.env.npm_execpath;
let auditFailed = false;

for (const command of ["audit", "outdated"]) {
  console.log(`\n> npm ${command}\n`);
  const result = spawnSync(process.execPath, [npmCli, command], {
    stdio: "inherit",
  });

  if (result.error) {
    console.error(`Could not run npm ${command}:`, result.error.message);
    if (command === "audit") auditFailed = true;
    continue;
  }

  // `npm outdated` exits non-zero when it finds updates; that report is informational.
  if (command === "audit" && result.status !== 0) auditFailed = true;
}

process.exitCode = auditFailed ? 1 : 0;
