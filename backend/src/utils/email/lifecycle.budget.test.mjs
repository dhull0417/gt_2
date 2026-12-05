// Run with: npm test (from backend/)
// processDueEmails with mocked models: the daily cap limits how many are chosen.
import { test, mock } from "node:test";
import assert from "node:assert/strict";

process.env.EMAIL_UNSUBSCRIBE_SECRET = "test-secret";
process.env.PUBLIC_BASE_URL = "https://example.test";

const now = new Date("2026-10-03T12:00:00Z");
const users = Array.from({ length: 5 }, (_, i) => ({
  _id: `u${i}`, clerkId: `c${i}`, email: `u${i}@example.test`,
  lifecycle: { enrolledAt: new Date(now.getTime() - 10 * 60 * 1000) }, // U1 due
}));
let sentLast24h = 0;
let countFilter = null;
const chain = (rows) => ({ select: () => chain(rows), sort: () => chain(rows), lean: async () => rows });

mock.module("../../models/user.model.js", { defaultExport: {
  find: (q) => chain(JSON.stringify(q).includes("enrolledAt") && !JSON.stringify(q).includes("firstGroupAt") ? users : []),
} });
mock.module("../../models/group.model.js", { defaultExport: { findOne: () => chain(null) } });
mock.module("../../models/emailLog.model.js", { defaultExport: {
  find: () => chain([]),
  exists: async () => null,
  countDocuments: async (f) => { countFilter = f; return sentLast24h; },
} });

const L = await import("./lifecycle.js");

test("dry run reports the budget and chooses no more than it", async () => {
  process.env.LIFECYCLE_EMAILS_DAILY_CAP = "3";
  sentLast24h = 1;
  const r = await L.processDueEmails({ dryRun: true, now });
  assert.equal(r.sentLast24h, 1);
  assert.equal(r.budget, 2);
  assert.equal(r.wouldSend.length, 2);
});

test("a cap of 0 chooses nothing", async () => {
  process.env.LIFECYCLE_EMAILS_DAILY_CAP = "0";
  sentLast24h = 0;
  const r = await L.processDueEmails({ dryRun: true, now });
  assert.equal(r.budget, 0);
  assert.equal(r.wouldSend.length, 0);
});

test("unset cap uses 80, limited by the per-run max", async () => {
  delete process.env.LIFECYCLE_EMAILS_DAILY_CAP;
  sentLast24h = 0;
  const r = await L.processDueEmails({ dryRun: true, now });
  assert.equal(r.budget, 60);
  assert.equal(r.wouldSend.length, 5);
});

test("the 24h count includes sent and still-pending claims in the window", async () => {
  process.env.LIFECYCLE_EMAILS_DAILY_CAP = "80";
  await L.processDueEmails({ dryRun: true, now });
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  assert.deepEqual(JSON.parse(JSON.stringify(countFilter)), {
    $or: [
      { status: "sent", sentAt: { $gte: since } },
      { status: "pending", createdAt: { $gte: since } },
    ],
  });
});
