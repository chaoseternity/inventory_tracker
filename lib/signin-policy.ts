/**
 * Who may sign in at all (checked in the NextAuth signIn callback, lib/auth.ts).
 * Kept free of NextAuth imports so it can be unit-tested.
 */

/** DEVELOPER_EMAILS, lower-cased. Duplicated from lib/db.ts to keep this module dependency-free. */
function developerEmails(): Set<string> {
  return new Set(
    (process.env.DEVELOPER_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean)
  );
}

/**
 * Optional allow-list of email domains for EVERY sign-in provider (comma-separated, e.g.
 * "school.edu.sg, club.example"). Unset or empty = anyone with a Google/Microsoft account can
 * sign in (as a viewer), which is the original behaviour.
 */
export function getAllowedEmailDomains(): string[] {
  return (process.env.ALLOWED_EMAIL_DOMAINS ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean);
}

/**
 * True when the address may sign in. Accounts listed in DEVELOPER_EMAILS are always allowed,
 * so a typo in ALLOWED_EMAIL_DOMAINS cannot lock the maintainers out. The domain must match
 * exactly: "school.edu" does not admit "evil-school.edu" or "school.edu.attacker.com".
 */
export function isAllowedSignInEmail(email: string): boolean {
  const domains = getAllowedEmailDomains();
  if (domains.length === 0) return true;
  const clean = email.trim().toLowerCase();
  if (developerEmails().has(clean)) return true;
  const at = clean.lastIndexOf("@");
  if (at < 0) return false;
  return domains.includes(clean.slice(at + 1));
}
