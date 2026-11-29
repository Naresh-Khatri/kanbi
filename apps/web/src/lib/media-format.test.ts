import { describe, expect, it } from "vitest";

import { formatDuration, parseStartTime } from "./media-format";

describe("formatDuration", () => {
  it("formats minutes and hours", () => {
    expect(formatDuration(84_000)).toBe("1:24");
    expect(formatDuration(3_725_000)).toBe("1:02:05");
    expect(formatDuration(null)).toBeNull();
  });
});

describe("parseStartTime", () => {
  it("accepts seconds, clock and unit forms", () => {
    expect(parseStartTime("90")).toBe(90);
    expect(parseStartTime("1:30")).toBe(90);
    expect(parseStartTime("1m30s")).toBe(90);
    expect(parseStartTime("1h")).toBe(3600);
    expect(parseStartTime("junk")).toBe(0);
    expect(parseStartTime("")).toBe(0);
  });
});
