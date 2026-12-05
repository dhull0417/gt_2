/**
 * Seeds the STAGING database and chat project with test data you can see in the app.
 *
 *   cd backend
 *   node src/scripts/seedStaging.js --owner <your staging Clerk user id> [--premium on|off]
 *
 * Sign in to a staging build first so your user exists. Safe to run again: documents
 * are upserted by fixed ids. --premium flips Premium on your staging account (and so on
 * both seeded groups, which you own). Refuses to run against production data.
 */
import dotenv from "dotenv";
dotenv.config();

import mongoose from "mongoose";
import { assertSafeEnvironment } from "../config/guards.js";
import User from "../models/user.model.js";
import Group from "../models/group.model.js";
import Meetup from "../models/meetup.model.js";
import Poll from "../models/poll.model.js";
import { generateMeetupsForGroup } from "../utils/meetupGeneration.js";
import { isConfigured, addChatMembers } from "../utils/supabaseAdmin.js";
import { buildSeed, assertSeedTarget, SEED_MEMBER_CLERK_IDS } from "./seedStaging.data.js";

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
};

const upsertAll = (Model, docs) =>
  Promise.all(docs.map(({ _id, ...rest }) => Model.updateOne({ _id }, { $set: rest }, { upsert: true })));

const insertMessages = async (messages) => {
  const res = await fetch(`${process.env.SUPABASE_URL}/rest/v1/messages?on_conflict=id`, {
    method: "POST",
    headers: {
      apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "resolution=ignore-duplicates,return=minimal",
    },
    body: JSON.stringify(messages),
  });
  if (!res.ok) throw new Error(`Seeding chat messages failed: ${res.status} ${await res.text()}`);
};

const main = async () => {
  const ownerClerkId = arg("owner");
  const premium = arg("premium");
  if (!ownerClerkId) throw new Error("Usage: node src/scripts/seedStaging.js --owner <clerkId> [--premium on|off]");
  if (premium && !["on", "off"].includes(premium)) throw new Error("--premium must be on or off");

  assertSeedTarget();
  assertSafeEnvironment();
  await mongoose.connect(process.env.MONGO_URI);

  const owner = await User.findOne({ clerkId: ownerClerkId });
  if (!owner) throw new Error(`No staging user with clerkId ${ownerClerkId}. Sign in to a staging build first.`);
  if (premium) {
    owner.premium = premium === "on"
      ? { active: true, expiresAt: null, store: "manual", productId: "staging-seed", updatedAt: new Date() }
      : { active: false, expiresAt: null, store: null, productId: null, updatedAt: new Date() };
    await owner.save();
  }

  const seed = buildSeed({ ownerUserId: String(owner._id), ownerClerkId, now: new Date() });
  await upsertAll(User, seed.users);
  await upsertAll(Group, seed.groups);
  await upsertAll(Meetup, seed.pastMeetups);
  await upsertAll(Poll, seed.polls);
  await User.updateOne({ _id: owner._id }, { $addToSet: { groups: { $each: seed.groups.map((g) => g._id) } } });
  for (const u of seed.users) {
    await User.updateOne({ _id: u._id }, { $addToSet: { groups: { $each: seed.groups.map((g) => g._id) } } });
  }

  // Upcoming meetups come from the same code the regenerate-meetups job runs.
  for (const g of seed.groups) await generateMeetupsForGroup(await Group.findById(g._id));

  if (isConfigured()) {
    for (const g of seed.groups) await addChatMembers(String(g._id), [ownerClerkId, ...SEED_MEMBER_CLERK_IDS]);
    await insertMessages(seed.messages);
  } else {
    console.warn("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set: skipped chat membership and messages.");
  }

  console.log(`Seeded ${seed.groups.length} groups, ${seed.users.length} members, ${seed.pastMeetups.length} past meetups, ${seed.polls.length} poll, ${seed.messages.length} messages. Premium: ${premium ?? "unchanged"}.`);
};

main()
  .then(() => mongoose.connection.close())
  .catch(async (err) => {
    console.error(err.message);
    await mongoose.connection.close().catch(() => {});
    process.exit(1);
  });
