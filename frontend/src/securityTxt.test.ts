import { describe, expect, it } from "vitest";
import securityTxt from "../public/.well-known/security.txt?raw";

/**
 * /.well-known/security.txt (RFC 9116) tells a researcher where to report a
 * problem. A broken or expired file is worse than none: scanners treat an
 * expired one as stale and skip it.
 */

const MAX_LIFETIME_DAYS = 366;
const RENEW_WARNING_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

function fields(text: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("#")) continue;
    const colon = line.indexOf(":");
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    out.set(name, [...(out.get(name) ?? []), value]);
  }
  return out;
}

function expiresAt(text: string): Date {
  const [raw] = fields(text).get("expires") ?? [];
  if (!raw) throw new Error("security.txt has no Expires field");
  return new Date(raw);
}

/** Days from `now` until the file expires; negative once it has. */
function daysLeft(text: string, now: Date): number {
  return (expiresAt(text).getTime() - now.getTime()) / DAY_MS;
}

describe("security.txt", () => {
  const parsed = fields(securityTxt);

  it("names an https Contact", () => {
    const contacts = parsed.get("contact") ?? [];
    expect(contacts.length).toBeGreaterThan(0);
    for (const contact of contacts) expect(contact).toMatch(/^(https:\/\/|mailto:)/);
  });

  it("has exactly one Expires, as a valid date", () => {
    expect(parsed.get("expires")).toHaveLength(1);
    expect(Number.isNaN(expiresAt(securityTxt).getTime())).toBe(false);
  });

  it("points Canonical at the file's own live URL", () => {
    expect(parsed.get("canonical")).toEqual([
      "https://cinetaste-rho.vercel.app/.well-known/security.txt",
    ]);
  });

  it("links the policy section that SECURITY.md actually has", () => {
    const [policy] = parsed.get("policy") ?? [];
    expect(policy).toMatch(/docs\/SECURITY\.md#report-a-vulnerability$/);
  });

  it("counts days left from an injected date", () => {
    const text = "Contact: https://example.com\nExpires: 2027-12-10T00:00:00.000Z\n";
    expect(daysLeft(text, new Date("2027-11-10T00:00:00.000Z"))).toBe(30);
    expect(daysLeft(text, new Date("2027-12-11T00:00:00.000Z"))).toBe(-1);
  });

  // The one test that reads the real clock, on purpose: it is the renewal
  // alarm. It stays green until 30 days before Expires, then fails every CI
  // run until the date is moved forward (at most a year, per RFC 9116).
  it("is not about to expire, and not set more than a year ahead", () => {
    const left = daysLeft(securityTxt, new Date());
    expect(left, "renew Expires in public/.well-known/security.txt").toBeGreaterThan(
      RENEW_WARNING_DAYS,
    );
    expect(left).toBeLessThanOrEqual(MAX_LIFETIME_DAYS);
  });
});
