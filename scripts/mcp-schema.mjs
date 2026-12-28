// Capture the advertised tool contract without connecting to a daemon.
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const [bin, output] = process.argv.slice(2);
assert(bin && output, "usage: node scripts/mcp-schema.mjs PATH_TO_MCP OUTPUT.json");
const response = JSON.parse(
  execFileSync(resolve(bin), {
    input: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) + "\n",
    encoding: "utf8",
    timeout: 10000,
    env: { ...process.env, ATARAXIA_AUTOSTART: "0", ATARAXIA_READ_ONLY: "0" },
  }),
);
const tools = response.result.tools;
assert(tools.some((tool) => tool.name === "apply"));
writeFileSync(output, JSON.stringify(tools, null, 2) + "\n");
console.log(tools.map((tool) => tool.name).join(", "));
