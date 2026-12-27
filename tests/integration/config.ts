export const DB_URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:54322/rota_test";
export const JWT_SECRET = "local-test-jwt-secret-with-at-least-32-characters";
// Override both (and TEST_DATABASE_URL) to run two halves of the suite side by side.
export const PGRST_PORT = Number(process.env.TEST_PGRST_PORT ?? 54329);
export const PROXY_PORT = PGRST_PORT + 1;
export const REST_URL = `http://127.0.0.1:${PROXY_PORT}`;
