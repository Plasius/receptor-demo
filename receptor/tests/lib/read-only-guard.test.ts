import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/**
 * The read-only role ("Megtekintő", management) sees every page; what keeps
 * it from changing anything is that every server action checks a manage*
 * permission. This scan fails when a new action forgets to.
 */

// Actions that are allowed without a manage* check: sign-in/out, the admin's
// own 2FA (checked inside via a helper), partner portal (own guard), and reads.
const EXEMPT = new Set([
  "loginAction",
  "logoutAction",
  "verifyCodeLoginAction",
  "passkeyLoginOptionsAction",
  "passkeyLoginVerifyAction",
  "startTotpSetupAction",
  "confirmTotpAction",
  "disableTotpAction",
  "passkeyRegisterOptionsAction",
  "passkeyRegisterVerifyAction",
  "removePasskeyAction",
  "regenerateRecoveryCodesAction",
  "revokeTrustedDeviceAction",
  "portalLogoutAction",
  "getScreenshotStatusAction",
  "getScreenAvailabilityAction",
  // The user's own phone notifications (no business data).
  "savePushSubscriptionAction",
  "removePushSubscriptionAction",
  "sendTestPushAction",
]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });
}

describe("server actions stay closed to the read-only role", () => {
  const actions = files(path.join(process.cwd(), "src"))
    .map((f) => ({ f, s: readFileSync(f, "utf8") }))
    .filter(({ s }) => /^\s*["']use server["']/.test(s))
    .flatMap(({ f, s }) =>
      s
        .split(/\nexport async function /)
        .slice(1)
        .map((body) => ({ f, name: body.split("(")[0], body: body.split(/\nexport /)[0] })),
    );

  it("finds the actions", () => {
    expect(actions.length).toBeGreaterThan(50);
  });

  it("every write action checks a manage* permission (never just viewAll)", () => {
    const open = actions
      .filter((a) => !EXEMPT.has(a.name))
      .filter((a) => !/requirePermission\("manage\w+"\)|requirePartnerUser|getPartnerContext|me\(\)/.test(a.body))
      .map((a) => `${path.relative(process.cwd(), a.f)}: ${a.name}`);
    expect(open).toEqual([]);
  });

  it('"use server" files export only async functions and types (Next refuses anything else at runtime)', () => {
    const bad = files(path.join(process.cwd(), "src"))
      .filter((f) => /^\s*["']use server["']/.test(readFileSync(f, "utf8")))
      .flatMap((f) =>
        readFileSync(f, "utf8")
          .split("\n")
          .filter((l) => /^export (const|let|var|class|enum|function |default)/.test(l))
          .map((l) => `${path.relative(process.cwd(), f)}: ${l.trim()}`),
      );
    expect(bad).toEqual([]);
  });
});
