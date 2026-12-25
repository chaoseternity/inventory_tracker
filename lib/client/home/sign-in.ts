/**
 * Sign-in page logic: which message each `?error=` code shows, and where to send someone
 * after they have signed in. Provider ids match auth.config.ts.
 */
import { HOME_PATH } from "@/lib/client/nav";

export const SIGN_IN_PROVIDERS = [
  { id: "google", label: "Continue with Google" },
  { id: "microsoft-entra-id", label: "Continue with Microsoft" },
] as const;

export type SignInProviderId = (typeof SIGN_IN_PROVIDERS)[number]["id"];

/** The settings each provider needs before its button can work (names as in auth.config.ts). */
const PROVIDER_SETTINGS: Record<SignInProviderId, string> = {
  google: "GOOGLE_CLIENT_ID",
  "microsoft-entra-id": "AZURE_AD_CLIENT_ID",
};

/**
 * Which sign-in buttons to show. The deployed app always shows both. A development server
 * hides a provider it has no credentials for, because its button could only lead to an
 * error page at Google or Microsoft.
 */
export function availableProviders(
  env: Record<string, string | undefined> = process.env
): SignInProviderId[] {
  const all = SIGN_IN_PROVIDERS.map((provider) => provider.id);
  if (env.NODE_ENV !== "development") return all;
  return all.filter((id) => (env[PROVIDER_SETTINGS[id]] ?? "").trim() !== "");
}

/** Same wording as the previous sign-in page (codes are set in lib/auth.ts). */
export const SIGN_IN_ERRORS: Record<string, string> = {
  MicrosoftDomain: "Microsoft sign-in is not authorized for this account domain.",
  EmailDomain: "Sign-in is limited to approved email domains. Use your school or club account.",
  AccessDenied: "Sign-in was denied. Please try a different account.",
};

export const SIGN_IN_ERROR_FALLBACK = "Sign-in failed. Please try again.";

type Param = string | string[] | null | undefined;

function first(value: Param): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** The message for an `?error=` code, or null when there is no error to show. */
export function signInErrorMessage(code: Param): string | null {
  const value = first(code).trim();
  if (!value) return null;
  return Object.prototype.hasOwnProperty.call(SIGN_IN_ERRORS, value) ? SIGN_IN_ERRORS[value] : SIGN_IN_ERROR_FALLBACK;
}

const SIGN_IN_PAGES = new Set(["/login", "/signin"]);

/**
 * Where to go after signing in. Only a path on this site is honoured (`/inventory/12?tab=x`);
 * anything else (another site, `//host`, `/\host`, a scheme, a sign-in page) falls back to Home.
 */
export function safeCallbackUrl(raw: Param, fallback: string = HOME_PATH): string {
  const value = first(raw).trim();
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return fallback;
  // Control characters are stripped by browsers, which could turn "/\t/host" into "//host".
  if (/[\u0000-\u001f\u007f]/.test(value)) return fallback;
  let url: URL;
  try {
    url = new URL(value, "http://same-site.invalid");
  } catch {
    return fallback;
  }
  if (url.origin !== "http://same-site.invalid") return fallback;
  if (SIGN_IN_PAGES.has(url.pathname.replace(/\/+$/, "") || "/")) return fallback;
  return `${url.pathname}${url.search}${url.hash}`;
}
