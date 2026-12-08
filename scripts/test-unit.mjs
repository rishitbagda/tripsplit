import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";

const tests = readdirSync("test/unit")
  .filter((file) => file.endsWith(".test.ts"))
  .sort()
  .map((file) => `.test-build/test/unit/${file.replace(/\.ts$/, ".js")}`);
if (!tests.length) throw new Error("No unit tests found.");

const result = spawnSync(process.execPath, ["--test", ...tests], { stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
