import { describe, expect, it } from "vitest";
import { scoreTone } from "../src/components/status";
import { initials } from "../src/screens/runs/shared";

// Design refresh (15 Dec 2026): how scores are coloured, and the supplier initials.
describe("score colours", () => {
  const bands = { A: 90, B: 80, C: 70, D: 60 };
  it("good at or above grade B, watch from grade D, poor below D, grey for n/a", () => {
    expect([80, 79.99, 60, 59.99, 100, 0].map((v) => scoreTone(v, bands))).toEqual(["good", "warn", "warn", "bad", "good", "bad"]);
    expect(scoreTone(null, bands)).toBe("neutral");
  });
  it("follows the run's own grade bands", () => {
    expect(scoreTone(72, { A: 85, B: 70, C: 55, D: 40 })).toBe("good");
    expect(scoreTone(72, { A: null, B: null, C: null, D: null })).toBe("warn"); // missing bands: 80 / 60
  });
});

describe("supplier initials", () => {
  it("skips the company form and number-only words", () => {
    expect(initials("PT Mostbud Sejahtera")).toBe("MS");
    expect(initials("PT Contoh 297")).toBe("CO");
    expect(initials("CV. Baltic")).toBe("BA");
    expect(initials("123")).toBe("");
  });
});
