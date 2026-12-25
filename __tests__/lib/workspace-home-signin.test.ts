/** Sign-in page logic: error messages per `?error=` code and the post-sign-in destination. */
import { safeCallbackUrl, SIGN_IN_ERRORS, SIGN_IN_PROVIDERS, signInErrorMessage, availableProviders } from "@/lib/client/home/sign-in";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("sign-in providers", () => {
  test("use the same provider ids as the previous sign-in page and the sign-in callback", () => {
    const root = join(__dirname, "..", "..");
    const oldPage = readFileSync(join(root, "app", "(auth)", "login", "page.tsx"), "utf8");
    const oldIds = [...oldPage.matchAll(/signIn\("([^"]+)"/g)].map((match) => match[1]);
    expect(SIGN_IN_PROVIDERS.map((provider) => provider.id).sort()).toEqual([...oldIds].sort());

    const allowed = /allowedProviders = \[([^\]]+)\]/.exec(readFileSync(join(root, "lib", "auth.ts"), "utf8"));
    const allowedIds = (allowed?.[1] ?? "").split(",").map((id) => id.trim().replace(/"/g, ""));
    expect(SIGN_IN_PROVIDERS.map((provider) => provider.id).sort()).toEqual(allowedIds.sort());
  });

  test("old and new pages show the same message for every error code", () => {
    const oldPage = readFileSync(join(__dirname, "..", "..", "app", "(auth)", "login", "page.tsx"), "utf8");
    for (const [code, message] of Object.entries(SIGN_IN_ERRORS)) {
      expect(oldPage).toContain(`${code}: "${message}"`);
    }
    expect(oldPage).toContain('"Sign-in failed. Please try again."');
  });
});

describe("signInErrorMessage", () => {
  test("no code, no message", () => {
    expect(signInErrorMessage(undefined)).toBeNull();
    expect(signInErrorMessage(null)).toBeNull();
    expect(signInErrorMessage("")).toBeNull();
    expect(signInErrorMessage("   ")).toBeNull();
  });

  test("the codes lib/auth.ts redirects with keep their wording", () => {
    expect(signInErrorMessage("MicrosoftDomain")).toBe("Microsoft sign-in is not authorized for this account domain.");
    expect(signInErrorMessage("EmailDomain")).toBe(
      "Sign-in is limited to approved email domains. Use your school or club account."
    );
    expect(signInErrorMessage("AccessDenied")).toBe("Sign-in was denied. Please try a different account.");
    expect(Object.keys(SIGN_IN_ERRORS).sort()).toEqual(["AccessDenied", "EmailDomain", "MicrosoftDomain"]);
  });

  test("any other code gets the general message, including names of built-in properties", () => {
    for (const code of ["Configuration", "OAuthSignin", "Verification", "constructor", "toString", "__proto__"]) {
      expect(signInErrorMessage(code)).toBe("Sign-in failed. Please try again.");
    }
  });

  test("a repeated parameter uses its first value", () => {
    expect(signInErrorMessage(["EmailDomain", "AccessDenied"])).toBe(SIGN_IN_ERRORS.EmailDomain);
  });
});

describe("safeCallbackUrl", () => {
  test("defaults to Home", () => {
    expect(safeCallbackUrl(undefined)).toBe("/home");
    expect(safeCallbackUrl("")).toBe("/home");
    expect(safeCallbackUrl(null, "/dashboard")).toBe("/dashboard");
  });

  test("keeps paths on this site, with their query and hash", () => {
    expect(safeCallbackUrl("/inventory")).toBe("/inventory");
    expect(safeCallbackUrl("/inventory/12?tab=history#loans")).toBe("/inventory/12?tab=history#loans");
    expect(safeCallbackUrl("/people?role=viewer")).toBe("/people?role=viewer");
    expect(safeCallbackUrl(["/audit", "/tags"])).toBe("/audit");
    expect(safeCallbackUrl("/dashboard/profile?id=3")).toBe("/dashboard/profile?id=3");
  });

  test("refuses anything that could leave the site", () => {
    for (const hostile of [
      "https://evil.example/home",
      "http://evil.example",
      "//evil.example/home",
      "/\\evil.example",
      "/\\/evil.example",
      "\\\\evil.example",
      "javascript:alert(1)",
      "evil.example",
      "home",
      "/\t/evil.example",
      "/\n/evil.example",
      " //evil.example",
      "/..//evil.example\\",
    ]) {
      expect(safeCallbackUrl(hostile)).toBe("/home");
    }
  });

  test("a path that only looks odd stays on the site", () => {
    expect(safeCallbackUrl("/a/../inventory")).toBe("/inventory");
    expect(safeCallbackUrl("/inventory?next=https://evil.example")).toBe("/inventory?next=https://evil.example");
  });

  test("never sends someone back to a sign-in page", () => {
    expect(safeCallbackUrl("/login")).toBe("/home");
    expect(safeCallbackUrl("/signin?error=AccessDenied")).toBe("/home");
    expect(safeCallbackUrl("/signin/")).toBe("/home");
  });
});

describe("which sign-in buttons are offered", () => {
  test("the deployed app always offers both, whatever is set", () => {
    expect(availableProviders({ NODE_ENV: "production" })).toEqual(["google", "microsoft-entra-id"]);
    expect(availableProviders({})).toEqual(["google", "microsoft-entra-id"]);
  });

  test("a development server hides a provider it has no credentials for", () => {
    expect(availableProviders({ NODE_ENV: "development" })).toEqual([]);
    expect(availableProviders({ NODE_ENV: "development", GOOGLE_CLIENT_ID: "id" })).toEqual(["google"]);
    expect(availableProviders({ NODE_ENV: "development", GOOGLE_CLIENT_ID: " ", AZURE_AD_CLIENT_ID: "id" })).toEqual([
      "microsoft-entra-id",
    ]);
  });
});
