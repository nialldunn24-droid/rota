export const DB_URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:54322/rota_test";
export const JWT_SECRET = "local-test-jwt-secret-with-at-least-32-characters";
export const PGRST_PORT = 54329;
export const PROXY_PORT = 54330;
export const REST_URL = `http://127.0.0.1:${PROXY_PORT}`;
