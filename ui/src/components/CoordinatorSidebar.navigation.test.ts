import { describe, expect, it } from "vitest";
import { moreDestinations } from "./CoordinatorSidebar";

describe("FBOS workspace navigation", () => {
  it("labels AI platform costs honestly and keeps the existing route", () => {
    const costs = moreDestinations.find((destination) => destination.to === "/costs");
    expect(costs?.label).toBe("AI Usage & Costs");
    expect(moreDestinations.map((destination) => String(destination.label))).not.toContain("Finance");
  });

  it("keeps the group surfaces reachable", () => {
    const labels = moreDestinations.map((destination) => destination.label);
    expect(labels).toEqual(expect.arrayContaining(["Companies", "About FBOS"]));
  });
});
