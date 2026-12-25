// LOCAL DEVELOPMENT / E2E ONLY. Runs a Supabase-compatible stack without Docker:
//   Postgres (already running) + Supabase Auth (GoTrue) + PostgREST + a storage
//   test double + an SMTP sink, behind one gateway at http://localhost:54321
//   with the same /auth/v1, /rest/v1 and /storage/v1 paths as Supabase.
// Prefer `supabase start` when Docker is available; this exists for
// environments where it isn't.
//
// Usage: AUTH_BIN=/path/to/auth POSTGREST_BIN=/path/to/postgrest node scripts/local-stack.mjs [--reset | --reset-only]
// Binaries: github.com/supabase/auth/releases (auth-vX-x86.tar.gz) and github.com/PostgREST/postgrest/releases.
import { execFileSync, spawn } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import pg from "pg";
import { SMTPServer } from "smtp-server";
import { simpleParser } from "mailparser";

const root = path.resolve(import.meta.dirname, "..");
const DB_URL = process.env.LOCAL_DATABASE_URL ?? "postgres://postgres@localhost:54322/rota_dev";
const JWT_SECRET = process.env.LOCAL_JWT_SECRET ?? "local-dev-jwt-secret-with-at-least-32-characters";
const PORTS = { gateway: 54321, auth: 54331, rest: 54332, smtp: 54325 };
const SITE_URL = process.env.SITE_URL ?? "http://localhost:3000";
const tmp = path.join(root, "tmp");
const mailDir = path.join(tmp, "mail");
const storageDir = path.join(tmp, "storage");
fs.mkdirSync(mailDir, { recursive: true });
fs.mkdirSync(storageDir, { recursive: true });

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
export function sign(claims) {
  const h = b64({ alg: "HS256", typ: "JWT" }), b = b64({ iss: "supabase-local", iat: 1700000000, exp: 4900000000, ...claims });
  return `${h}.${b}.${createHmac("sha256", JWT_SECRET).update(`${h}.${b}`).digest("base64url")}`;
}
const ANON_KEY = sign({ role: "anon" });
const SERVICE_KEY = sign({ role: "service_role" });

const authEnv = {
  GOTRUE_API_HOST: "127.0.0.1", PORT: String(PORTS.auth), API_EXTERNAL_URL: `http://localhost:${PORTS.gateway}/auth/v1`,
  GOTRUE_DB_DRIVER: "postgres", DATABASE_URL: `${DB_URL}?search_path=auth`, GOTRUE_DB_NAMESPACE: "auth", DB_NAMESPACE: "auth",
  GOTRUE_SITE_URL: SITE_URL, GOTRUE_URI_ALLOW_LIST: `${SITE_URL}/**`,
  GOTRUE_JWT_SECRET: JWT_SECRET, GOTRUE_JWT_EXP: "3600", GOTRUE_JWT_AUD: "authenticated",
  GOTRUE_JWT_DEFAULT_GROUP_NAME: "authenticated", GOTRUE_JWT_ADMIN_ROLES: "service_role",
  GOTRUE_DISABLE_SIGNUP: "false", GOTRUE_EXTERNAL_EMAIL_ENABLED: "true", GOTRUE_MAILER_AUTOCONFIRM: "false",
  GOTRUE_SMTP_HOST: "127.0.0.1", GOTRUE_SMTP_PORT: String(PORTS.smtp), GOTRUE_SMTP_ADMIN_EMAIL: "auth@rota.test",
  GOTRUE_SMTP_SENDER_NAME: "Rota", GOTRUE_SMTP_USER: "local", GOTRUE_SMTP_PASS: "local",
  GOTRUE_MAILER_URLPATHS_CONFIRMATION: "/auth/v1/verify", GOTRUE_MAILER_URLPATHS_RECOVERY: "/auth/v1/verify",
  GOTRUE_MAILER_URLPATHS_INVITE: "/auth/v1/verify", GOTRUE_MAILER_URLPATHS_EMAIL_CHANGE: "/auth/v1/verify",
  GOTRUE_RATE_LIMIT_EMAIL_SENT: "1000", GOTRUE_SMS_AUTOCONFIRM: "false", GOTRUE_LOG_LEVEL: "warn",
  GOTRUE_MAILER_OTP_EXP: "3600", GOTRUE_SMTP_MAX_FREQUENCY: "1s",
};

function reset() {
  const admin = DB_URL.replace(/\/[^/]+$/, "/postgres");
  const db = DB_URL.split("/").pop();
  execFileSync("psql", [admin, "-q", "-v", "ON_ERROR_STOP=1", "-c", `drop database if exists ${db} with (force)`, "-c", `create database ${db}`], { stdio: "inherit" });
  execFileSync("psql", [DB_URL, "-q", "-c", "create extension if not exists pgcrypto", "-c", "create schema if not exists auth"], { stdio: "inherit" });
  // Supabase Auth creates and owns the real auth schema first; the shim then only adds roles, helpers and storage.
  execFileSync(process.env.AUTH_BIN, ["migrate"], { env: { ...process.env, ...authEnv }, stdio: "inherit", cwd: path.dirname(process.env.AUTH_BIN) });
  const files = ["tests/db/supabase-shim.sql", ...fs.readdirSync(path.join(root, "supabase/migrations")).sort().map((f) => `supabase/migrations/${f}`), "supabase/seed.sql"];
  for (const f of files) execFileSync("psql", [DB_URL, "-q", "-v", "ON_ERROR_STOP=1", "-f", path.join(root, f)], { stdio: ["ignore", "ignore", "inherit"] });
  console.log("database reset with Supabase Auth schema, migrations and seed");
}

function start(bin, args, env, name) {
  const p = spawn(bin, args, { env: { ...process.env, ...env }, stdio: ["ignore", "inherit", "inherit"], cwd: path.dirname(bin) });
  p.on("exit", (code) => { console.error(`${name} exited (${code})`); process.exit(1); });
  return p;
}

// --- SMTP sink: stores each email as JSON in tmp/mail (newest last) ---------------------
function smtpSink() {
  const server = new SMTPServer({
    authOptional: true, disabledCommands: ["STARTTLS"], logger: false,
    onAuth: (_a, _s, cb) => cb(null, { user: "local" }),
    onData(stream, _session, cb) {
      simpleParser(stream).then((m) => {
        const file = path.join(mailDir, `${Date.now()}-${randomUUID().slice(0, 6)}.json`);
        const to = Array.isArray(m.to) ? m.to.flatMap((t) => t.value) : m.to?.value ?? [];
        fs.writeFileSync(file, JSON.stringify({ to: to.map((t) => t.address), subject: m.subject, text: m.text, html: m.html || null }, null, 2));
        cb();
      }, cb);
    },
  });
  server.listen(PORTS.smtp, "127.0.0.1");
}

// --- Storage test double: the subset of the Storage API the app uses --------------------
// Records objects in storage.objects (so database rules that check uploads work) and
// keeps bytes on disk. Signed URLs are HMAC tokens. Not a security boundary.
const pool = new pg.Pool({ connectionString: DB_URL, max: 3 });
// Idle connections are terminated when --reset-only drops the database; the pool reconnects on next use.
pool.on("error", (e) => console.warn("storage pool:", e.message));
const tokenFor = (bucket, name, exp) => createHmac("sha256", JWT_SECRET).update(`${bucket}/${name}:${exp}`).digest("base64url");
async function storage(req, res, url) {
  const m = /^\/storage\/v1\/object\/(upload\/sign|sign|public)?\/?([^/]+)\/(.+)$/.exec(url.pathname);
  const send = (code, body) => { res.writeHead(code, { "content-type": "application/json", "access-control-allow-origin": "*" }); res.end(JSON.stringify(body)); };
  if (req.method === "OPTIONS") { res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" }); return res.end(); }
  const batch = /^\/storage\/v1\/object\/sign\/([^/]+)$/.exec(url.pathname);
  if (batch && req.method === "POST") {
    if (!(req.headers.authorization ?? "").endsWith(SERVICE_KEY)) return send(403, { error: "service role required" });
    const chunks = []; for await (const c of req) chunks.push(c);
    const { expiresIn = 60, paths = [] } = JSON.parse(Buffer.concat(chunks).toString() || "{}");
    const exp = Date.now() + expiresIn * 1000; const b = batch[1];
    return send(200, paths.map((p) => ({ path: p, error: null,
      signedURL: `/object/sign/${b}/${p.split("/").map(encodeURIComponent).join("/")}?token=${exp}.${tokenFor(b, p, exp)}` })));
  }
  if (!m) return send(404, { error: "not found" });
  const [, kind, bucket, rawName] = m;
  const name = decodeURIComponent(rawName);
  const file = path.join(storageDir, bucket, name);
  const body = () => new Promise((r) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => r(Buffer.concat(c))); });
  const isService = (req.headers.authorization ?? "").endsWith(SERVICE_KEY);
  if (kind === "upload/sign" && req.method === "POST") {
    if (!isService) return send(403, { error: "service role required" });
    const exp = Date.now() + 2 * 3600_000;
    return send(200, { url: `/object/upload/sign/${bucket}/${rawName}?token=${exp}.${tokenFor(bucket, name, exp)}` });
  }
  if (kind === "upload/sign" && req.method === "PUT") {
    const [exp, tok] = (url.searchParams.get("token") ?? "").split(".");
    if (!exp || Number(exp) < Date.now() || tok !== tokenFor(bucket, name, Number(exp))) return send(400, { error: "invalid token" });
    const data = await body();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
    await pool.query(`insert into storage.objects (bucket_id, name, metadata) values ($1, $2, $3) on conflict do nothing`, [bucket, name, { size: data.length, mimetype: req.headers["content-type"] ?? "application/octet-stream" }]);
    return send(200, { Key: `${bucket}/${name}` });
  }
  if (kind === "sign" && req.method === "POST") {
    if (!isService) return send(403, { error: "service role required" });
    const { expiresIn = 60 } = JSON.parse((await body()).toString() || "{}");
    const exp = Date.now() + expiresIn * 1000;
    return send(200, { signedURL: `/object/sign/${bucket}/${rawName}?token=${exp}.${tokenFor(bucket, name, exp)}` });
  }
  if (kind === "sign" && req.method === "GET") {
    const [exp, tok] = (url.searchParams.get("token") ?? "").split(".");
    if (!exp || Number(exp) < Date.now() || tok !== tokenFor(bucket, name, Number(exp)) || !fs.existsSync(file)) return send(400, { error: "invalid token" });
    res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "private, max-age=60" });
    return res.end(fs.readFileSync(file));
  }
  if (!kind && req.method === "POST" && isService) {
    const data = await body();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
    await pool.query(`insert into storage.objects (bucket_id, name) values ($1, $2)`, [bucket, name]);
    return send(200, { Key: `${bucket}/${name}` });
  }
  return send(405, { error: "unsupported in local storage double" });
}

function gateway() {
  http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/storage/v1/")) { storage(req, res, url).catch((e) => { res.writeHead(500); res.end(String(e)); }); return; }
    const [port, prefix] = url.pathname.startsWith("/auth/v1") ? [PORTS.auth, "/auth/v1"] : url.pathname.startsWith("/rest/v1") ? [PORTS.rest, "/rest/v1"] : [0, ""];
    if (!port) { res.writeHead(404); res.end(); return; }
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" });
      res.end(); return;
    }
    const fwd = http.request({ host: "127.0.0.1", port, path: (url.pathname.slice(prefix.length) || "/") + url.search, method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, { ...r.headers, "access-control-allow-origin": "*" });
      r.pipe(res);
    });
    fwd.on("error", (e) => { res.writeHead(502); res.end(String(e)); });
    req.pipe(fwd);
  }).listen(PORTS.gateway, "127.0.0.1");
}

if (!process.env.AUTH_BIN || (!process.env.POSTGREST_BIN && !process.argv.includes("--reset-only"))) {
  console.error("Set AUTH_BIN and POSTGREST_BIN (see the header of this file).");
  process.exit(1);
}
if (process.argv.includes("--reset") || process.argv.includes("--reset-only")) reset();
if (process.argv.includes("--reset-only")) {
  // Reset the database under an already-running stack (used by the e2e suite).
  // PostgREST and Supabase Auth reconnect on their own; PostgREST reloads its schema cache.
  execFileSync("psql", [DB_URL, "-q", "-c", "notify pgrst, 'reload schema'"], { stdio: "inherit" });
  process.exit(0);
}
const confPath = path.join(tmp, "postgrest.conf");
fs.writeFileSync(confPath, [
  `db-uri = "${DB_URL.replace("postgres@", "authenticator@")}"`, `db-schemas = "public"`, `db-anon-role = "anon"`,
  `jwt-secret = "${JWT_SECRET}"`, `server-port = ${PORTS.rest}`, `server-host = "127.0.0.1"`, `db-pool = 10`,
].join("\n"));
smtpSink();
start(process.env.POSTGREST_BIN, [confPath], {}, "postgrest");
start(process.env.AUTH_BIN, ["serve"], authEnv, "auth");
gateway();
fs.writeFileSync(path.join(tmp, "local-stack.env"), [
  `NEXT_PUBLIC_SUPABASE_URL=http://localhost:${PORTS.gateway}`, `NEXT_PUBLIC_SUPABASE_ANON_KEY=${ANON_KEY}`,
  `SUPABASE_SERVICE_ROLE_KEY=${SERVICE_KEY}`, `NEXT_PUBLIC_APP_URL=${SITE_URL}`, `CRON_SECRET=local-cron-secret`,
].join("\n") + "\n");
console.log(`local stack ready at http://localhost:${PORTS.gateway} (env written to tmp/local-stack.env, mail in tmp/mail)`);
