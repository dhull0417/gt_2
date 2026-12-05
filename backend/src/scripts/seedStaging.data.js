// Pure builder for the staging seed (see seedStaging.js). Fixed ids make the seed
// idempotent: running it again upserts the same documents instead of adding more.
import { PRODUCTION_MONGO_HOST, PRODUCTION_SUPABASE_REF } from "../config/guards.js";

export const SEED_MEMBER_CLERK_IDS = ["seed_member_1", "seed_member_2", "seed_member_3"];
const TZ = "America/Denver";
const DAY = 24 * 60 * 60 * 1000;
const oid = (n) => `5eed0000000000000000${String(n).padStart(4, "0")}`;
const uuid = (n) => `5eed0000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** Refuses production targets. Unlike assertSafeEnvironment, ALLOW_PRODUCTION_DATA does not bypass it. */
export const assertSeedTarget = (env = process.env) => {
  const has = (v, m) => String(v || "").toLowerCase().includes(m);
  if (has(env.MONGO_URI, PRODUCTION_MONGO_HOST) || has(env.SUPABASE_URL, PRODUCTION_SUPABASE_REF)) {
    throw new Error("seedStaging refuses to run against production data.");
  }
};

const weeklySchedule = (id, name, day, time, location) => ({
  _id: id,
  name,
  routines: [{ frequency: "weekly", dayTimes: [{ day, time }] }],
  defaultLocation: location,
  defaultCapacity: 8,
  defaultMinAttendees: 3,
  defaultBringItems: [{ name: "Snacks" }],
  active: true,
});

// ownerClerkId is accepted for symmetry with the CLI; chat membership uses it in seedStaging.js.
export const buildSeed = ({ ownerUserId, ownerClerkId, now }) => { // eslint-disable-line no-unused-vars
  const names = [["Alex", "Rivera"], ["Sam", "Chen"], ["Jordan", "Patel"]];
  const users = SEED_MEMBER_CLERK_IDS.map((clerkId, i) => ({
    _id: oid(i + 1),
    clerkId,
    email: `${clerkId}@example.invalid`,
    firstName: names[i][0],
    lastName: names[i][1],
    zipCode: "80202",
    hasSeenWelcome: true,
  }));
  const memberIds = [ownerUserId, ...users.map((u) => u._id)];

  const groups = [
    { _id: oid(101), name: "Tuesday Pickleball", timezone: TZ, owner: ownerUserId, members: memberIds, moderators: [users[0]._id],
      meetupsToDisplay: 3, schedules: [weeklySchedule(oid(201), "Weekly game", 2, "06:30 PM", "Wash Park courts")] },
    { _id: oid(102), name: "Board Game Night", timezone: TZ, owner: ownerUserId, members: memberIds, moderators: [],
      meetupsToDisplay: 2, schedules: [weeklySchedule(oid(202), "Game night", 5, "07:00 PM", "Sam's place")] },
  ];

  const past = (n, group, daysAgo, inIdx, outIdx) => ({
    _id: oid(300 + n),
    group: group._id,
    schedule: group.schedules[0]._id,
    name: group.schedules[0].name,
    date: new Date(now.getTime() - daysAgo * DAY),
    time: group.schedules[0].routines[0].dayTimes[0].time,
    timezone: TZ,
    location: group.schedules[0].defaultLocation,
    status: "expired",
    members: memberIds,
    in: inIdx.map((i) => memberIds[i]),
    out: outIdx.map((i) => memberIds[i]),
    undecided: memberIds.filter((_, i) => !inIdx.includes(i) && !outIdx.includes(i)),
    frequency: "weekly",
  });
  const pastMeetups = [past(1, groups[0], 7, [0, 1, 2], [3]), past(2, groups[0], 14, [0, 1, 3], []), past(3, groups[1], 7, [0, 2], [1])];

  const polls = [{
    _id: oid(401), group: groups[1]._id, creator: users[1]._id, prompt: "Which game next week?",
    options: [{ text: "Catan", voters: [users[0]._id, users[1]._id] }, { text: "Wingspan", voters: [users[2]._id] }],
    status: "active", expiresAt: new Date(now.getTime() + 3 * DAY),
  }];

  const msg = (n, group, sender, minutesAgo, content) => ({
    id: uuid(n), group_id: String(group._id), sender_id: sender.clerkId,
    sender_name: `${sender.firstName} ${sender.lastName}`, content,
    created_at: new Date(now.getTime() - minutesAgo * 60 * 1000).toISOString(), kind: "user",
  });
  const messages = [
    msg(1, groups[0], users[0], 120, "Courts are booked for Tuesday 🎾"),
    msg(2, groups[0], users[1], 90, "I'll bring the extra paddles"),
    msg(3, groups[0], users[2], 60, "Running 10 min late, start without me"),
    msg(4, groups[1], users[1], 30, "Vote in the poll for next week's game!"),
  ];

  return { users, groups, pastMeetups, polls, messages };
};
