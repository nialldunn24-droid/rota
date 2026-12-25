import { execFileSync } from "node:child_process";
import path from "node:path";

/**
 * Resets the local database to the seed so every run starts from the same
 * state. Needs the local stack running (scripts/local-stack.mjs) and AUTH_BIN
 * set; without AUTH_BIN the suite runs against whatever data is there.
 */
export default async function globalSetup() {
  const gateway = await fetch("http://localhost:54321/rest/v1/").catch(() => null);
  if (!gateway) throw new Error("Local stack is not running. Start it with: node scripts/local-stack.mjs --reset");
  if (!process.env.AUTH_BIN) {
    console.warn("AUTH_BIN not set: skipping the database reset. Results may depend on earlier runs.");
    return;
  }
  execFileSync("node", [path.resolve("scripts/local-stack.mjs"), "--reset-only"], { stdio: ["ignore", "ignore", "inherit"] });
}
