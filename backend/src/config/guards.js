// Stops a deploy that isn't production from touching production data.
// Staging and local dev have their own Mongo, Clerk and Supabase; if one of them is
// ever given a production value by mistake, fail at startup instead of writing to
// real users' data.

export const PRODUCTION_MONGO_HOST = "cluster0.fggyhnm.mongodb.net";
export const PRODUCTION_SUPABASE_REF = "dtvnalpytbyonvnpoojw";

/** Vercel sets VERCEL_ENV=production only on Production deploys; it's unset locally. */
export const isProductionDeploy = (env = process.env) => env.VERCEL_ENV === "production";

const pointsAt = (value, marker) => String(value || "").toLowerCase().includes(marker);

/**
 * Throws when a non-production deploy is configured with production data.
 * ALLOW_PRODUCTION_DATA=yes allows a deliberate one-off script run from a laptop;
 * never set it in Vercel.
 */
export const assertSafeEnvironment = (env = process.env) => {
  if (isProductionDeploy(env) || env.ALLOW_PRODUCTION_DATA === "yes") return;
  const where = env.VERCEL_ENV || "local";
  if (pointsAt(env.MONGO_URI, PRODUCTION_MONGO_HOST)) {
    throw new Error(`Refusing to start: this ${where} deploy has the production MongoDB in MONGO_URI. Use the staging database.`);
  }
  if (pointsAt(env.SUPABASE_URL, PRODUCTION_SUPABASE_REF)) {
    throw new Error(`Refusing to start: this ${where} deploy has the production Supabase in SUPABASE_URL. Use the staging project.`);
  }
};
