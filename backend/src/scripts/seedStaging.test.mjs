// Run with: npm test (from backend/)
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSeed, assertSeedTarget, SEED_MEMBER_CLERK_IDS } from "./seedStaging.data.js";

const now = new Date("2026-12-05T18:00:00Z");
const ownerUserId = "6a0000000000000000000001";

test("the seed is deterministic, so re-running upserts the same documents", () => {
  assert.deepEqual(
    JSON.stringify(buildSeed({ ownerUserId, ownerClerkId: "user_abc", now })),
    JSON.stringify(buildSeed({ ownerUserId, ownerClerkId: "user_abc", now })),
  );
});

test("every seeded document has its own id", () => {
  const s = buildSeed({ ownerUserId, ownerClerkId: "user_abc", now });
  const ids = [...s.users, ...s.groups, ...s.pastMeetups, ...s.polls].map((d) => String(d._id));
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(s.messages.map((m) => m.id)).size, s.messages.length);
});

test("the owner owns both groups, with three fake members", () => {
  const s = buildSeed({ ownerUserId, ownerClerkId: "user_abc", now });
  assert.deepEqual(SEED_MEMBER_CLERK_IDS, ["seed_member_1", "seed_member_2", "seed_member_3"]);
  assert.equal(s.users.length, 3);
  assert.equal(s.groups.length, 2);
  for (const g of s.groups) {
    assert.equal(String(g.owner), ownerUserId);
    assert.equal(g.members.length, 4);
    assert.equal(g.schedules.length, 1);
  }
});

test("there are past meetups with RSVPs, a poll and chat messages", () => {
  const s = buildSeed({ ownerUserId, ownerClerkId: "user_abc", now });
  assert.ok(s.pastMeetups.length >= 2);
  assert.ok(s.pastMeetups.every((m) => m.date < now && m.in.length > 0));
  assert.equal(s.polls.length, 1);
  assert.ok(s.messages.length >= 3);
});

test("never seeds the production database, even with the escape hatch", () => {
  assert.throws(() => assertSeedTarget({ MONGO_URI: "mongodb+srv://u:p@cluster0.fggyhnm.mongodb.net/gt_2", ALLOW_PRODUCTION_DATA: "yes" }), /production/);
  assert.throws(() => assertSeedTarget({ SUPABASE_URL: "https://dtvnalpytbyonvnpoojw.supabase.co", ALLOW_PRODUCTION_DATA: "yes" }), /production/);
  assert.doesNotThrow(() => assertSeedTarget({ MONGO_URI: "mongodb+srv://u:p@groupthat-dev.0gm1bhl.mongodb.net/gt_2" }));
});
