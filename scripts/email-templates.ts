/**
 * Source of truth for the Supabase auth emails (templates and subjects).
 *
 * Supabase stores each email as one full HTML string and has no shared
 * layouts, so the shared frame and blocks live here and every email is
 * built from them.
 *
 * Usage:
 *   npx tsx scripts/email-templates.ts              compare with live Supabase
 *   npx tsx scripts/email-templates.ts --out <dir>  write the HTML to preview
 *   npx tsx scripts/email-templates.ts --push       update the ones that differ
 *
 * After --push, Supabase's auth server keeps sending the old templates for
 * roughly 10 minutes (seen 2026-11-18: still old 2 minutes after its config
 * reload, new 12 minutes after). Wait before sending a test email.
 *
 * Reads SUPABASE_URL from .env for the project ref. The Management API token
 * comes from SUPABASE_ACCESS_TOKEN, or from the Supabase CLI's macOS keychain
 * entry after `supabase login`.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

try {
  process.loadEnvFile?.();
} catch {
  // Fall back to the shell environment.
}

const SITE = "https://trophyrooms.org";
const SUPPORT = "support@trophyrooms.org";
// The site header logo (trophy-rooms-web/public/logo.png). Gmail's image proxy caches
// by URL, so a new banner needs a new URL (or a ?v= suffix) to show up.
const BANNER = `${SITE}/logo.png`;
// The web app's tokens (trophy-rooms-web/src/app/globals.css). Hairlines are the
// web's rgba(255,255,255,.08/.14) flattened onto the background, since Outlook drops rgba.
const BG = "#0b0b0c";
const LINE = "#1f1f1f";
const TEXT = "#edebe7";
const TEXT_2 = "#a19f9a";
const TEXT_3 = "#858380";
// Mail clients don't load the web's fonts, so these fall back to the system sans.
// font-stretch widens the fallback too where the system font has a width axis (SF Pro).
const DISPLAY = "'Archivo Expanded',Archivo,-apple-system,BlinkMacSystemFont,'Helvetica Neue',Helvetica,Arial,sans-serif";
const SANS = "'Hanken Grotesk',-apple-system,BlinkMacSystemFont,'Segoe UI','Helvetica Neue',Helvetica,Arial,sans-serif";
const display = (size: number) =>
  `font-family:${DISPLAY};font-stretch:125%;font-size:${size}px;font-weight:600;color:${TEXT};`;

const layout = (rows: string[]) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no">
<style>
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  a[x-apple-data-detectors] { color: inherit !important; text-decoration: none !important; }
</style>
</head>
<body style="margin:0;padding:0;background-color:${BG};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${BG}" style="background-color:${BG};">
  <tr><td align="center" style="padding:40px 20px;">
    <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="max-width:480px;width:100%;font-family:${SANS};">
      <tr><td style="padding-bottom:24px;border-bottom:1px solid ${LINE};">
        <img src="${BANNER}" alt="Trophy Rooms" width="160" style="display:block;width:160px;height:auto;border:0;${display(18)}" />
      </td></tr>
      <tr><td style="padding-top:36px;"></td></tr>
${rows.join("\n")}
      <tr><td style="padding-top:20px;border-top:1px solid ${LINE};font-size:12px;line-height:18px;color:${TEXT_3};">
        Trophy Rooms &nbsp;&nbsp;
        <a href="${SITE}" style="color:${TEXT_2};text-decoration:none;">trophyrooms.org</a> &nbsp;&nbsp;
        <a href="mailto:${SUPPORT}" style="color:${TEXT_2};text-decoration:none;">${SUPPORT}</a>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>
`;

const row = (paddingBottom: number, inner: string) =>
  `      <tr><td style="padding-bottom:${paddingBottom}px;">\n${inner}\n      </td></tr>`;

const title = (text: string) =>
  row(12, `        <h1 style="margin:0;${display(28)}line-height:34px;letter-spacing:-0.4px;">${text}</h1>`);

const intro = (text: string) =>
  row(28, `        <p style="margin:0;font-size:15px;line-height:24px;color:${TEXT_2};">${text}</p>`);

const note = (text: string) =>
  row(40, `        <p style="margin:0;font-size:13px;line-height:20px;color:${TEXT_3};">${text}</p>`);

const codeBox = row(
  28,
  `        <span style="${display(40)}line-height:44px;letter-spacing:6px;">{{ .Token }}</span>`
);

const button = (label: string) =>
  row(
    20,
    `        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          <td bgcolor="${TEXT}" style="background-color:${TEXT};border-radius:6px;">
            <a href="{{ .ConfirmationURL }}" style="display:inline-block;padding:12px 22px;font-family:${SANS};font-size:15px;line-height:20px;font-weight:600;color:${BG};text-decoration:none;border-radius:6px;">${label}</a>
          </td>
        </tr></table>`
  );

const altCode = row(
  28,
  `        <p style="margin:0;font-size:13px;line-height:20px;color:${TEXT_3};">Or enter this code if you were asked for one:&nbsp;
          <span style="font-weight:600;color:${TEXT};letter-spacing:2px;">{{ .Token }}</span>
        </p>`
);

const notMeWarning = row(
  40,
  `        <p style="margin:0;padding-top:20px;border-top:1px solid ${LINE};font-size:14px;line-height:22px;color:${TEXT_2};"><strong style="color:${TEXT};">Didn't do this?</strong> Reset your password immediately and contact <a href="mailto:${SUPPORT}" style="color:${TEXT};">${SUPPORT}</a>. Someone may have access to your account.</p>`
);

const notMe = "No further action is needed if this was you.";

// Keys are Supabase's template names: mailer_templates_<key>_content and mailer_subjects_<key>.
const EMAILS: Record<string, { subject: string; rows: string[] }> = {
  confirmation: {
    subject: "Your Trophy Rooms verification code",
    rows: [
      title("Verify your email"),
      intro("Welcome to Trophy Rooms! Enter this code in the app to finish creating your account."),
      codeBox,
      note("This code expires in 1 hour. If you didn't create a Trophy Rooms account, you can safely ignore this email."),
    ],
  },
  reauthentication: {
    subject: "Your Trophy Rooms confirmation code",
    rows: [
      title("Confirm it's you"),
      intro("You're about to make a sensitive change to your Trophy Rooms account. Enter this code to confirm it's really you."),
      codeBox,
      note("If you didn't try to change anything, please reset your password immediately. Someone may have access to your account."),
    ],
  },
  magic_link: {
    subject: "Your Trophy Rooms sign-in link",
    rows: [
      title("Your sign-in link"),
      intro("Tap the button below to sign in to Trophy Rooms. No password needed."),
      button("Sign in to Trophy Rooms"),
      altCode,
      note("This link expires in 1 hour and can only be used once. If you didn't request it, you can safely ignore this email."),
    ],
  },
  recovery: {
    subject: "Reset your Trophy Rooms password",
    rows: [
      title("Reset your password"),
      intro("Someone requested a password reset for this account. If it was you, tap the button below to choose a new password."),
      button("Reset password"),
      altCode,
      note("This link expires in 1 hour. If you didn't request a reset, your password is safe and you can ignore this email."),
    ],
  },
  email_change: {
    subject: "Confirm your new Trophy Rooms email",
    rows: [
      title("Confirm your new email"),
      intro(`You asked to change your Trophy Rooms email to <strong style="color:${TEXT};">{{ .NewEmail }}</strong>. Confirm the change below.`),
      button("Confirm new email"),
      altCode,
      note("If you didn't request this change, please reset your password immediately. Someone may have access to your account."),
    ],
  },
  invite: {
    subject: "You're invited to Trophy Rooms",
    rows: [
      title("You're invited to Trophy Rooms"),
      intro("You've been invited to join Trophy Rooms, where you can track your games, trophies, and physical collection across every platform."),
      button("Accept invitation"),
      note("This invitation was sent to {{ .Email }}. If you weren't expecting it, you can safely ignore this email."),
    ],
  },
  password_changed_notification: {
    subject: "Your Trophy Rooms password was changed",
    rows: [
      title("Your password was changed"),
      intro(`The password for your Trophy Rooms account ({{ .Email }}) was just changed. ${notMe}`),
      notMeWarning,
    ],
  },
  email_changed_notification: {
    subject: "Your Trophy Rooms email was changed",
    rows: [
      title("Your email address was changed"),
      intro(`The email address on your Trophy Rooms account was just changed. ${notMe}`),
      notMeWarning,
    ],
  },
  identity_linked_notification: {
    subject: "A new sign-in method was added to Trophy Rooms",
    rows: [
      title("New sign-in method added"),
      intro(`A new way to sign in was just linked to your Trophy Rooms account ({{ .Email }}). ${notMe}`),
      notMeWarning,
    ],
  },
  identity_unlinked_notification: {
    subject: "A sign-in method was removed from Trophy Rooms",
    rows: [
      title("Sign-in method removed"),
      intro(`A sign-in method was just removed from your Trophy Rooms account ({{ .Email }}). ${notMe}`),
      notMeWarning,
    ],
  },
};

function accessToken(): string {
  if (process.env.SUPABASE_ACCESS_TOKEN) return process.env.SUPABASE_ACCESS_TOKEN;
  const stored = execFileSync("security", ["find-generic-password", "-s", "Supabase CLI", "-w"], {
    encoding: "utf8",
  }).trim();
  const prefix = "go-keyring-base64:";
  return stored.startsWith(prefix) ? Buffer.from(stored.slice(prefix.length), "base64").toString() : stored;
}

async function main() {
  const args = process.argv.slice(2);
  const outIndex = args.indexOf("--out");
  const built = Object.entries(EMAILS).map(([key, { subject, rows }]) => ({ key, subject, html: layout(rows) }));

  if (outIndex !== -1) {
    const dir = args[outIndex + 1];
    if (!dir) throw new Error("--out needs a directory");
    mkdirSync(dir, { recursive: true });
    for (const { key, html } of built) writeFileSync(join(dir, `${key}.html`), html);
    console.log(`wrote ${built.length} files to ${dir}`);
    return;
  }

  const ref = new URL(process.env.SUPABASE_URL ?? "").hostname.split(".")[0];
  const api = `https://api.supabase.com/v1/projects/${ref}/config/auth`;
  const headers = { Authorization: `Bearer ${accessToken()}`, "Content-Type": "application/json" };

  const res = await fetch(api, { headers });
  if (!res.ok) throw new Error(`GET auth config failed: ${res.status} ${await res.text()}`);
  const live = (await res.json()) as Record<string, unknown>;

  const changes: Record<string, string> = {};
  for (const { key, subject, html } of built) {
    const contentKey = `mailer_templates_${key}_content`;
    const subjectKey = `mailer_subjects_${key}`;
    // Supabase trims trailing whitespace, so compare trimmed.
    const contentChanged = String(live[contentKey] ?? "").trim() !== html.trim();
    const subjectChanged = live[subjectKey] !== subject;
    if (contentChanged) changes[contentKey] = html;
    if (subjectChanged) changes[subjectKey] = subject;
    const status = [contentChanged && "template", subjectChanged && "subject"].filter(Boolean).join(" + ");
    console.log(`${status ? "differs" : "same   "}  ${key}${status ? ` (${status})` : ""}`);
  }

  if (!args.includes("--push")) {
    if (Object.keys(changes).length) console.log("\nRun with --push to update Supabase.");
    return;
  }
  if (!Object.keys(changes).length) return console.log("\nNothing to push.");

  const patch = await fetch(api, { method: "PATCH", headers, body: JSON.stringify(changes) });
  if (!patch.ok) throw new Error(`PATCH auth config failed: ${patch.status} ${await patch.text()}`);
  console.log(`\nPushed ${Object.keys(changes).length} field(s).`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
