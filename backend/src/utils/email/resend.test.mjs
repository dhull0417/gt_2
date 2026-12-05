// Run with: npm test (from backend/)
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAllowlist, isAllowedRecipient, sendEmail } from "./resend.js";

test("allowlist is trimmed, lowercased and drops empties", () => {
  assert.deepEqual([...parseAllowlist(" Me@X.com ,you@y.com,, ")], ["me@x.com", "you@y.com"]);
  assert.equal(parseAllowlist(undefined).size, 0);
});

test("production sends to anyone", () => {
  assert.equal(isAllowedRecipient("anyone@example.com", { VERCEL_ENV: "production" }), true);
});

test("outside production only allowlisted addresses get mail", () => {
  const env = { VERCEL_ENV: "preview", EMAIL_ALLOWLIST: " Me@X.com ,you@y.com" };
  assert.equal(isAllowedRecipient("me@x.com", env), true);
  assert.equal(isAllowedRecipient("ME@x.COM", env), true);
  assert.equal(isAllowedRecipient("other@z.com", env), false);
});

test("outside production with no allowlist nothing is sent", () => {
  assert.equal(isAllowedRecipient("me@x.com", {}), false);
  assert.equal(isAllowedRecipient("me@x.com", { VERCEL_ENV: "preview", EMAIL_ALLOWLIST: "" }), false);
});

test("sendEmail skips a blocked address without calling Resend", async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return { ok: true, json: async () => ({ id: "x" }) }; };
  const saved = { VERCEL_ENV: process.env.VERCEL_ENV, EMAIL_ALLOWLIST: process.env.EMAIL_ALLOWLIST };
  process.env.VERCEL_ENV = "preview";
  process.env.EMAIL_ALLOWLIST = "me@x.com";
  try {
    const r = await sendEmail({ to: "stranger@z.com", subject: "s", html: "h", text: "t" });
    assert.deepEqual(r, { ok: false, permanent: true, error: "skipped: not on staging allowlist" });
    assert.equal(calls, 0);
    const ok = await sendEmail({ to: "me@x.com", subject: "s", html: "h", text: "t" });
    assert.equal(ok.ok, true);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = realFetch;
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});
