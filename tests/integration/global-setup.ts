import { execSync, spawn, type ChildProcess } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { DB_URL, JWT_SECRET, PGRST_PORT, PROXY_PORT } from "./config";

let pgrst: ChildProcess | null = null;
let proxy: http.Server | null = null;

async function waitFor(url: string, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const r = await fetch(url); if (r.status < 500) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`timeout waiting for ${url}`);
}

/** Fresh database (shim + migrations + seed), PostgREST, and a /rest/v1 proxy so supabase-js works unchanged. */
export async function setup() {
  const root = path.resolve(__dirname, "../..");
  execSync("bash scripts/db-reset.sh --seed", { cwd: root, env: { ...process.env, DATABASE_URL: DB_URL }, stdio: "pipe" });
  const conf = path.join(root, process.env.TEST_PGRST_PORT ? `tests/.postgrest.${PGRST_PORT}.conf` : "tests/.postgrest.conf");
  fs.writeFileSync(conf, [
    `db-uri = "${DB_URL.replace("postgres@", "authenticator@")}"`, `db-schemas = "public"`, `db-anon-role = "anon"`,
    `jwt-secret = "${JWT_SECRET}"`, `server-port = ${PGRST_PORT}`, `server-host = "127.0.0.1"`, `db-pool = 5`,
  ].join("\n"));
  pgrst = spawn(process.env.POSTGREST_BIN ?? "postgrest", [conf], { stdio: process.env.DEBUG_PGRST ? "inherit" : "ignore" });
  proxy = http.createServer((req, res) => {
    const target = (req.url ?? "/").replace(/^\/rest\/v1/, "") || "/";
    const fwd = http.request({ host: "127.0.0.1", port: PGRST_PORT, path: target, method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode ?? 500, r.headers);
      r.pipe(res);
    });
    fwd.on("error", (e) => { res.writeHead(502); res.end(String(e)); });
    req.pipe(fwd);
  }).listen(PROXY_PORT);
  await waitFor(`http://127.0.0.1:${PGRST_PORT}/`);
}

export async function teardown() {
  pgrst?.kill();
  proxy?.close();
}
