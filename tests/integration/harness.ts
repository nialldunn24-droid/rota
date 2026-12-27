import { createHmac, randomUUID } from "node:crypto";
import pg from "pg";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { DB_URL, JWT_SECRET, REST_URL } from "./config";

export const pool = new pg.Pool({ connectionString: DB_URL, max: 4 });

export async function sql<T extends pg.QueryResultRow = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await pool.query<T>(text, params)).rows;
}

function b64(o: unknown) { return Buffer.from(JSON.stringify(o)).toString("base64url"); }
export function jwt(claims: Record<string, unknown>): string {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64({ ...claims, exp: Math.floor(Date.now() / 1000) + 3600 });
  return `${head}.${body}.${createHmac("sha256", JWT_SECRET).update(`${head}.${body}`).digest("base64url")}`;
}

type Db = SupabaseClient<Database>;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
export const serviceDb = (): Db => createClient<Database>(REST_URL, jwt({ role: "service_role" }), opts);
export const anonDb = (): Db => createClient<Database>(REST_URL, jwt({ role: "anon" }), opts);
export const userDb = (userId: string): Db =>
  createClient<Database>(REST_URL, jwt({ role: "anon" }), { ...opts, global: { headers: { Authorization: `Bearer ${jwt({ sub: userId, role: "authenticated" })}` } } });

/** Runs SQL as a signed-in user (RLS applies), inside a rolled-back transaction. */
export async function asUser<T extends pg.QueryResultRow>(userId: string, text: string, params: unknown[] = []): Promise<T[]> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role: "authenticated" })]);
    await c.query("set local role authenticated");
    const r = await c.query<T>(text, params);
    await c.query("commit");
    return r.rows;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}

// Test files share one database, so sectors come from the database rather than a per-file random start.
async function nextWorldNumber(): Promise<number> {
  await sql(`create sequence if not exists test_world_seq start 10`).catch(() => undefined);
  const [r] = await sql<{ n: string }>(`select nextval('test_world_seq') n`);
  return Number(r!.n);
}

export interface World { areaId: string; sector: string; postcode: string; templateId: string; operatorId: string; otherOperatorId: string; productId: string }

/** An isolated coverage area with its own route, operator and capacity. */
export async function makeWorld(opts: { capacity?: number; weekday?: number } = {}): Promise<World> {
  const n = await nextWorldNumber();
  const sector = `Z${String.fromCharCode(65 + Math.floor(n / 90) % 26)}${10 + n % 90} 4`;
  const operatorId = await makeUser(`op${n}-${randomUUID().slice(0, 6)}@test.rota`, "operator");
  const otherOperatorId = await makeUser(`op${n}b-${randomUUID().slice(0, 6)}@test.rota`, "operator");
  for (const id of [operatorId, otherOperatorId]) {
    await sql(`insert into operator_profiles (user_id, display_name, status, insurance_verified_at, identity_verified_at, right_to_work_verified_at)
               values ($1, 'Op', 'approved', now(), now(), now())`, [id]);
  }
  await sql(`insert into partner_checks (operator_id, requirement_key, status, verified_at)
             select o, k, 'verified', now() from unnest($1::uuid[]) o, unnest(array['identity','right_to_work','public_liability']) k`, [[operatorId, otherOperatorId]]);
  // The round's partner is also approved for the extras customers can add to their round.
  await sql(`insert into partner_services (operator_id, product_id, status) select $1, id, 'approved' from service_products where slug in ('gutter-clearing', 'driveway-cleaning')`, [operatorId]);
  const [t] = await sql<{ id: string }>(`insert into route_templates (name, service_weekday, default_operator_id) values ($1, $2, $3) returning id`,
    [`Test route ${n}-${randomUUID().slice(0, 4)}`, opts.weekday ?? 2, operatorId]);
  await sql(`insert into route_capacity (route_template_id, effective_from, daily_capacity) values ($1, '2026-01-01', $2)`, [t!.id, opts.capacity ?? 40]);
  const [a] = await sql<{ id: string }>(`insert into service_areas (sector, district, name, status, route_template_id) values ($1, $2, 'Test area', 'inactive', $3) returning id`,
    [sector, sector.split(" ")[0], t!.id]);
  await sql(`insert into operator_coverage (operator_id, service_area_id, confirmed_at) values ($1, $2, now())`, [operatorId, a!.id]);
  await sql(`update service_areas set status = 'active' where id = $1`, [a!.id]);
  const [p] = await sql<{ id: string }>(`select id from service_products where slug = 'wheelie-bin-clean'`);
  return { areaId: a!.id, sector, postcode: `${sector}AB`, templateId: t!.id, operatorId, otherOperatorId, productId: p!.id };
}

export async function makeUser(email: string, role?: "customer" | "operator" | "admin" | "finance"): Promise<string> {
  const [u] = await sql<{ id: string }>(`insert into auth.users (email, raw_user_meta_data) values ($1, '{"full_name":"Test Person"}') returning id`, [email]);
  if (role) await sql(`insert into user_roles (user_id, role) values ($1, $2)`, [u!.id, role]);
  return u!.id;
}

export interface Customer { customerId: string; subscriptionId: string; propertyId: string; firstJobId: string }

/** A customer with an active subscription (created through the real booking functions). */
export async function makeCustomer(w: World, bins = 2, opts: { activate?: boolean } = {}): Promise<Customer> {
  const customerId = await makeUser(`c-${randomUUID().slice(0, 8)}@test.rota`);
  await sql(`update profiles set phone = '07700 900123' where id = $1`, [customerId]);
  const [s] = await sql<{ subscription_id: string; property_id: string }>(
    `select * from create_pending_subscription($1, $2, $3, null, 'Testtown', null, 54.7, -1.5, 'manual', $4, 'Side gate', null, 'unknown')`,
    [customerId, w.postcode, `${Math.floor(Math.random() * 900) + 1} Test Street`, bins]);
  if (opts.activate !== false) await sql(`select activate_subscription($1, $2)`, [s!.subscription_id, `MD${randomUUID().slice(0, 10)}`]);
  const [j] = await sql<{ id: string }>(`select id from jobs where subscription_id = $1 order by cycle_index limit 1`, [s!.subscription_id]);
  return { customerId, subscriptionId: s!.subscription_id, propertyId: s!.property_id, firstJobId: j?.id ?? "" };
}

/** Moves a job to today so it can be worked (tests run on any date). */
export async function makeDueToday(jobId: string) {
  await sql(`update jobs set service_date = uk_today(), original_service_date = uk_today() where id = $1`, [jobId]);
  await sql(`select assign_job_to_route($1)`, [jobId]);
}

export async function uploadProof(jobId: string): Promise<string> {
  const path = `${jobId}/${randomUUID()}.jpg`;
  await sql(`insert into storage.objects (bucket_id, name) values ('job-proofs', $1)`, [path]);
  return path;
}

export async function ledgerBalanced(): Promise<boolean> {
  const rows = await sql<{ n: string }>(`select count(*) n from (select entry_group from ledger_entries group by entry_group having sum(amount_pence) <> 0) x`);
  return rows[0]!.n === "0";
}
