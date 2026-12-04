import { describe, expect, it } from "vitest";
import { partialNote, sumAvailable, summarizeAvailability, type SourceState } from "./data-availability";

const ready: SourceState = { isLoading: false, isError: false, hasData: true };
const loading: SourceState = { isLoading: true, isError: false, hasData: false };
const failed: SourceState = { isLoading: false, isError: true, hasData: false };

describe("dashboard data availability", () => {
  it("is idle when there is nothing to load", () => {
    expect(summarizeAvailability([])).toBe("idle");
  });

  it("is loading until the first source answers", () => {
    expect(summarizeAvailability([loading, loading])).toBe("loading");
    expect(summarizeAvailability([loading, failed])).toBe("loading");
  });

  it("is ready only when every source answered", () => {
    expect(summarizeAvailability([ready, ready])).toBe("ready");
  });

  it("distinguishes a partial result from a total failure", () => {
    expect(summarizeAvailability([ready, failed])).toBe("partial");
    expect(summarizeAvailability([failed, failed])).toBe("unavailable");
  });

  it("returns null instead of a fabricated zero", () => {
    expect(sumAvailable([], (row: number) => row)).toBeNull();
    expect(sumAvailable([1, 2, 3], (row) => row)).toBe(6);
  });

  it("labels a partial result with how many companies answered", () => {
    expect(partialNote("partial", 2, 3)).toBe("2 of 3 companies readable");
    expect(partialNote("ready", 3, 3)).toBeNull();
  });
});
