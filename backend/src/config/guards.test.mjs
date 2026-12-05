// Run with: npm test (from backend/)
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertSafeEnvironment, isProductionDeploy } from "./guards.js";

const PROD_MONGO = "mongodb+srv://u:p@cluster0.fggyhnm.mongodb.net/gt_2?retryWrites=true";
const PROD_SUPA = "https://dtvnalpytbyonvnpoojw.supabase.co";
const STAGE_MONGO = "mongodb+srv://u:p@groupthat-dev.0gm1bhl.mongodb.net/gt_2";
const STAGE_SUPA = "https://abcdefghijklmnop.supabase.co";

test("production deploy may use production data", () => {
  assert.equal(isProductionDeploy({ VERCEL_ENV: "production" }), true);
  assert.doesNotThrow(() => assertSafeEnvironment({ VERCEL_ENV: "production", MONGO_URI: PROD_MONGO, SUPABASE_URL: PROD_SUPA }));
});

test("preview pointed at production Mongo refuses to start", () => {
  assert.throws(() => assertSafeEnvironment({ VERCEL_ENV: "preview", MONGO_URI: PROD_MONGO }), /^Error: Refusing to start:/);
});

test("local (no VERCEL_ENV) pointed at production Mongo refuses to start", () => {
  assert.equal(isProductionDeploy({}), false);
  assert.throws(() => assertSafeEnvironment({ MONGO_URI: PROD_MONGO }), /Refusing to start:/);
});

test("the escape hatch allows a deliberate local script", () => {
  assert.doesNotThrow(() => assertSafeEnvironment({ MONGO_URI: PROD_MONGO, ALLOW_PRODUCTION_DATA: "yes" }));
});

test("preview pointed at production Supabase refuses to start", () => {
  assert.throws(() => assertSafeEnvironment({ VERCEL_ENV: "preview", MONGO_URI: STAGE_MONGO, SUPABASE_URL: PROD_SUPA }), /Refusing to start:.*Supabase/);
});

test("preview with staging values starts", () => {
  assert.doesNotThrow(() => assertSafeEnvironment({ VERCEL_ENV: "preview", MONGO_URI: STAGE_MONGO, SUPABASE_URL: STAGE_SUPA }));
});

test("host match ignores letter case and query params", () => {
  assert.throws(() => assertSafeEnvironment({ VERCEL_ENV: "preview", MONGO_URI: "mongodb+srv://u:p@CLUSTER0.FGGYHNM.MONGODB.NET/?retryWrites=true" }), /Refusing to start:/);
});
