import next from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const config = [
  ...next,
  ...nextTs,
  { ignores: [".next/**", "node_modules/**", "design/**", "public/sw.js", "playwright-report/**", "test-results/**", "next-env.d.ts"] },
];

export default config;
