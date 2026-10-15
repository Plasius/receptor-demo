import { beforeEach, describe, expect, it } from "vitest";
import { clearFailures, lockedForSec, recordFailure, resetRateLimits } from "@/server/auth/rate-limit";

beforeEach(() => resetRateLimits());

describe("login rate limit", () => {
  it("locks at the limit and releases after 15 minutes", () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 4; i++) recordFailure("k", 5, t0 + i);
    expect(lockedForSec("k", t0 + 10)).toBe(0);
    recordFailure("k", 5, t0 + 10);
    expect(lockedForSec("k", t0 + 11)).toBeGreaterThan(14 * 60);
    expect(lockedForSec("k", t0 + 10 + 15 * 60 * 1000 + 1)).toBe(0);
  });

  it("forgets failures older than the window", () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 4; i++) recordFailure("k", 5, t0);
    recordFailure("k", 5, t0 + 16 * 60 * 1000);
    expect(lockedForSec("k", t0 + 16 * 60 * 1000 + 1)).toBe(0);
  });

  it("is cleared by a successful login", () => {
    for (let i = 0; i < 5; i++) recordFailure("k", 5);
    clearFailures("k");
    expect(lockedForSec("k")).toBe(0);
  });
});
