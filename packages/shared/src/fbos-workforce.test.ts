import { describe, expect, it } from "vitest";
import {
  addDepartmentMemberSchema,
  canHoldGroupRead,
  companyHierarchyError,
  createEmployeeSchema,
  departmentParentError,
  departmentSlugFromName,
  employeeRecordError,
  updateDepartmentSchema,
} from "./fbos-workforce.js";

describe("FBOS company hierarchy rules", () => {
  it("accepts a subsidiary beneath the holding company", () => {
    expect(
      companyHierarchyError({
        entityKind: "subsidiary",
        companyId: "child",
        parentCompanyId: "holding",
        parentExists: true,
        parentKind: "holding",
      }),
    ).toBeNull();
  });

  it("rejects a holding company with a parent", () => {
    expect(
      companyHierarchyError({
        entityKind: "holding",
        companyId: "holding",
        parentCompanyId: "other",
        parentExists: true,
        parentKind: "holding",
      }),
    ).toMatch(/holding company cannot have a parent/i);
  });

  it("rejects a subsidiary without a parent", () => {
    expect(
      companyHierarchyError({
        entityKind: "subsidiary",
        companyId: "child",
        parentCompanyId: null,
        parentExists: false,
        parentKind: null,
      }),
    ).toMatch(/must belong to a parent/i);
  });

  it("rejects self-parenting and a non-holding parent", () => {
    expect(
      companyHierarchyError({
        entityKind: "subsidiary",
        companyId: "child",
        parentCompanyId: "child",
        parentExists: true,
        parentKind: "holding",
      }),
    ).toMatch(/own parent/i);
    expect(
      companyHierarchyError({
        entityKind: "subsidiary",
        companyId: "child",
        parentCompanyId: "sibling",
        parentExists: true,
        parentKind: "subsidiary",
      }),
    ).toMatch(/holding company/i);
  });
});

describe("FBOS department rules", () => {
  it("rejects a parent in another company", () => {
    expect(
      departmentParentError({
        departmentId: "d1",
        companyId: "c1",
        parentDepartmentId: "d2",
        parentCompanyId: "c2",
        parentExists: true,
        descendantIds: [],
      }),
    ).toMatch(/same company/i);
  });

  it("rejects self-parenting and cycles", () => {
    expect(
      departmentParentError({
        departmentId: "d1",
        companyId: "c1",
        parentDepartmentId: "d1",
        parentCompanyId: "c1",
        parentExists: true,
        descendantIds: [],
      }),
    ).toMatch(/own parent/i);
    expect(
      departmentParentError({
        departmentId: "d1",
        companyId: "c1",
        parentDepartmentId: "d3",
        parentCompanyId: "c1",
        parentExists: true,
        descendantIds: ["d3"],
      }),
    ).toMatch(/sub-departments/i);
  });

  it("normalises a department name into a slug", () => {
    expect(departmentSlugFromName("  People & Culture ")).toBe("people-culture");
  });

  it("validates department membership input", () => {
    expect(
      addDepartmentMemberSchema.safeParse({ principalType: "employee", principalId: "emp-1" }).success,
    ).toBe(true);
    expect(
      addDepartmentMemberSchema.safeParse({ principalType: "robot", principalId: "x" }).success,
    ).toBe(false);
  });

  it("accepts manager assignment in an update", () => {
    expect(
      updateDepartmentSchema.safeParse({ managerEmployeeId: "7f3c9f1e-4a0f-4f0f-8f0f-1f0f0f0f0f0f" }).success,
    ).toBe(true);
  });
});

describe("FBOS employee rules", () => {
  const base = {
    employeeId: "e1",
    companyId: "c1",
    departmentId: null,
    departmentCompanyId: null,
    departmentExists: false,
    reportsToEmployeeId: null,
    reportsToCompanyId: null,
    reportsToExists: false,
    reportsToDescendantIds: [],
    startedOn: null,
    endedOn: null,
    status: "active",
  };

  it("rejects a department from another company", () => {
    expect(
      employeeRecordError({
        ...base,
        departmentId: "d1",
        departmentExists: true,
        departmentCompanyId: "c2",
      }),
    ).toMatch(/own company/i);
  });

  it("rejects a manager from another company, self and a cycle", () => {
    expect(
      employeeRecordError({
        ...base,
        reportsToEmployeeId: "m1",
        reportsToExists: true,
        reportsToCompanyId: "c2",
      }),
    ).toMatch(/same company/i);
    expect(
      employeeRecordError({
        ...base,
        reportsToEmployeeId: "e1",
        reportsToExists: true,
        reportsToCompanyId: "c1",
      }),
    ).toMatch(/themselves/i);
    expect(
      employeeRecordError({
        ...base,
        reportsToEmployeeId: "e2",
        reportsToExists: true,
        reportsToCompanyId: "c1",
        reportsToDescendantIds: ["e2"],
      }),
    ).toMatch(/own reports/i);
  });

  it("requires a valid end date when employment ends", () => {
    expect(
      employeeRecordError({
        ...base,
        startedOn: "2026-01-10",
        endedOn: "2026-01-01",
        status: "ended",
      }),
    ).toMatch(/before the start date/i);
    expect(employeeRecordError({ ...base, status: "ended" })).toMatch(/end date/i);
    expect(
      employeeRecordError({
        ...base,
        startedOn: "2026-01-01",
        endedOn: "2026-06-30",
        status: "ended",
      }),
    ).toBeNull();
  });

  it("validates create input and rejects unknown employment types", () => {
    expect(createEmployeeSchema.safeParse({ fullName: "Amina Okello" }).success).toBe(true);
    expect(
      createEmployeeSchema.safeParse({ fullName: "Amina Okello", employmentType: "gig" }).success,
    ).toBe(false);
  });
});

describe("FBOS group read rule", () => {
  it("is limited to holding-company owners and administrators", () => {
    expect(canHoldGroupRead("owner")).toBe(true);
    expect(canHoldGroupRead("admin")).toBe(true);
    expect(canHoldGroupRead("operator")).toBe(false);
    expect(canHoldGroupRead("viewer")).toBe(false);
    expect(canHoldGroupRead(null)).toBe(false);
  });
});
