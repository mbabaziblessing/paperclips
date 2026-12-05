import { describe, expect, it } from "vitest";
import { resolveFbosFounder } from "./fbos-bootstrap.js";

describe("FBOS bootstrap founder resolution", () => {
  it("fails closed in authenticated mode when no founder is named", () => {
    expect(() => resolveFbosFounder({ deploymentMode: "authenticated", userExists: false })).toThrow(
      /requires an explicit founder/i,
    );
  });

  it("refuses the implicit local board identity in authenticated mode", () => {
    expect(() =>
      resolveFbosFounder({ deploymentMode: "authenticated", founderUserId: "local-board", userExists: true }),
    ).toThrow(/refuses the implicit local board identity/i);
  });

  it("refuses a founder that does not exist in authenticated mode", () => {
    expect(() =>
      resolveFbosFounder({ deploymentMode: "authenticated", founderUserId: "user-1", userExists: false }),
    ).toThrow(/does not exist/i);
  });

  it("accepts a real explicit founder in authenticated mode", () => {
    expect(
      resolveFbosFounder({ deploymentMode: "authenticated", founderUserId: "user-1", userExists: true }),
    ).toEqual({ founderUserId: "user-1", developmentFallback: false });
  });

  it("keeps the development fallback in local_trusted mode", () => {
    expect(resolveFbosFounder({ deploymentMode: "local_trusted", userExists: false })).toEqual({
      founderUserId: "local-board",
      developmentFallback: true,
    });
  });

  it("still validates a named founder in local_trusted mode", () => {
    expect(() =>
      resolveFbosFounder({ deploymentMode: "local_trusted", founderUserId: "user-1", userExists: false }),
    ).toThrow(/does not exist/i);
    expect(
      resolveFbosFounder({ deploymentMode: "local_trusted", founderUserId: "user-1", userExists: true }),
    ).toEqual({ founderUserId: "user-1", developmentFallback: false });
  });
});
