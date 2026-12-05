import { ENV } from "../../config/env.js";
import { isProductionDeploy } from "../../config/guards.js";

// PUBLIC_BASE_URL is required: every button, the logo and the unsubscribe link are built from it.
export const emailConfigured = () =>
  ENV.LIFECYCLE_EMAILS_ENABLED === "true" && !!ENV.RESEND_API_KEY && !!ENV.EMAIL_FROM && !!ENV.PUBLIC_BASE_URL;

/** EMAIL_ALLOWLIST → set of lowercased addresses. */
export const parseAllowlist = (raw) =>
  new Set(String(raw || "").split(",").map((a) => a.trim().toLowerCase()).filter(Boolean));

/**
 * Production sends to anyone. Every other deploy (staging, local) only sends to
 * EMAIL_ALLOWLIST, and sends nothing when it's empty, so testing can't email real users.
 */
export const isAllowedRecipient = (to, env = process.env) =>
  isProductionDeploy(env) || parseAllowlist(env.EMAIL_ALLOWLIST).has(String(to || "").trim().toLowerCase());

/**
 * Sends one email through Resend's REST API (no SDK dependency).
 * Returns { ok: true, id } or { ok: false, permanent, error }.
 * `permanent` = a 4xx other than 429: retrying the same message won't help.
 * The Idempotency-Key makes a retried request after a network blip safe.
 */
export const sendEmail = async ({ to, subject, html, text, headers, idempotencyKey, tags }) => {
  if (!isAllowedRecipient(to)) {
    return { ok: false, permanent: true, error: "skipped: not on staging allowlist" };
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ENV.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from: ENV.EMAIL_FROM,
        to: [to],
        subject,
        html,
        text,
        ...(ENV.EMAIL_REPLY_TO ? { reply_to: ENV.EMAIL_REPLY_TO } : {}),
        ...(headers ? { headers } : {}),
        ...(tags ? { tags } : {}),
      }),
      signal: AbortSignal.timeout(10000),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true, id: body.id ?? null };
    const permanent = res.status >= 400 && res.status < 500 && res.status !== 429 && res.status !== 409;
    return { ok: false, permanent, error: `${res.status} ${body.message || body.name || ""}`.trim() };
  } catch (err) {
    return { ok: false, permanent: false, error: err.message };
  }
};
