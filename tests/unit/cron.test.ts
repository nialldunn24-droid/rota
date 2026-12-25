import { afterEach, describe, expect, it, vi } from "vitest";

describe("cron guard and SMS keywords", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
  const load = async (secret?: string) => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
    vi.stubEnv("CRON_SECRET", secret ?? "");
    return import("@/lib/http/cron");
  };
  const req = (auth?: string) => new Request("http://x/api/cron/tasks", { headers: auth ? { authorization: auth } : {} });

  it("refuses everything when no secret is configured", async () => {
    const { isAuthorisedCron } = await load();
    expect(isAuthorisedCron(req("Bearer "))).toBe(false);
  });
  it("accepts only the exact bearer secret", async () => {
    const { isAuthorisedCron } = await load("a-long-enough-cron-secret");
    expect(isAuthorisedCron(req("Bearer a-long-enough-cron-secret"))).toBe(true);
    expect(isAuthorisedCron(req("Bearer a-long-enough-cron-secreT"))).toBe(false);
    expect(isAuthorisedCron(req())).toBe(false);
  });
  it("recognises Twilio's opt-out and opt-in keywords only as whole messages", async () => {
    const { smsKeyword } = await load();
    expect(smsKeyword(" stop ")).toBe("stop");
    expect(smsKeyword("UNSUBSCRIBE")).toBe("stop");
    expect(smsKeyword("start")).toBe("start");
    expect(smsKeyword("please stop coming on Tuesdays")).toBeNull();
  });
});
