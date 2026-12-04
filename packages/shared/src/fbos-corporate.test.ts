import { describe, expect, it } from "vitest";
import {
  FBOS_EXECUTIVE_COUNCIL,
  FBOS_GROUP_COMPANIES,
  departmentSlug,
  planGroupCompanies,
} from "./fbos-corporate.js";

describe("FBOS group definition", () => {
  it("has exactly one holding company, Future Blessing Ltd", () => {
    const holding = FBOS_GROUP_COMPANIES.filter((company) => company.entityKind === "holding");
    expect(holding).toHaveLength(1);
    expect(holding[0]?.name).toBe("Future Blessing Ltd");
    expect(holding[0]?.issuePrefix).toBe("FUT");
  });

  it("lists the four subsidiaries with their agreed prefixes", () => {
    const subsidiaries = FBOS_GROUP_COMPANIES.filter((company) => company.entityKind === "subsidiary");
    expect(subsidiaries.map((company) => `${company.issuePrefix}:${company.name}`)).toEqual([
      "BFH:Bless Fashion House",
      "PMU:PearlMart Uganda",
      "BPY:BlessPay",
      "FBC:Future Blessing Cloud",
    ]);
  });

  it("keeps issue prefixes unique", () => {
    const prefixes = FBOS_GROUP_COMPANIES.map((company) => company.issuePrefix);
    expect(new Set(prefixes).size).toBe(prefixes.length);
  });

  it("keeps department slugs unique within each company", () => {
    for (const company of FBOS_GROUP_COMPANIES) {
      const slugs = company.departments.map((department) => department.slug);
      expect(new Set(slugs).size).toBe(slugs.length);
    }
  });

  it("gives the holding company one executive office and each subsidiary operating departments", () => {
    for (const company of FBOS_GROUP_COMPANIES) {
      if (company.entityKind === "holding") {
        expect(company.departments).toEqual([
          { name: "Executive Office", slug: "executive-office", kind: "executive" },
        ]);
      } else {
        expect(company.departments.map((department) => department.name)).toEqual([
          "Operations",
          "Finance",
          "Technology",
          "Marketing",
          "People",
        ]);
      }
    }
  });

  it("defines one stable key per executive seat", () => {
    const keys = FBOS_EXECUTIVE_COUNCIL.map((seat) => seat.key);
    expect(keys).toEqual([
      "executive-assistant",
      "managing-director",
      "chief-financial-officer",
      "chief-technology-officer",
      "chief-operating-officer",
      "chief-marketing-officer",
    ]);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("planGroupCompanies", () => {
  it("plans every company when none exist", () => {
    const { entries, prefixConflicts } = planGroupCompanies([]);
    expect(prefixConflicts).toEqual([]);
    expect(entries).toHaveLength(FBOS_GROUP_COMPANIES.length);
    expect(entries.every((entry) => entry.existingId === null)).toBe(true);
  });

  it("matches an existing company by name regardless of case and spacing", () => {
    const { entries, prefixConflicts } = planGroupCompanies([
      { id: "company-1", name: "  future blessing ltd ", issuePrefix: "XYZ" },
    ]);
    expect(prefixConflicts).toEqual([]);
    expect(entries[0]).toMatchObject({ existingId: "company-1" });
  });

  it("does not duplicate a company that already exists", () => {
    const existing = FBOS_GROUP_COMPANIES.map((company, index) => ({
      id: `company-${index}`,
      name: company.name,
      issuePrefix: company.issuePrefix,
    }));
    const { entries, prefixConflicts } = planGroupCompanies(existing);
    expect(prefixConflicts).toEqual([]);
    expect(entries.every((entry) => entry.existingId !== null)).toBe(true);
  });

  it("reports a prefix owned by a different company instead of renaming it", () => {
    const { entries, prefixConflicts } = planGroupCompanies([
      { id: "other", name: "Unrelated Co", issuePrefix: "BPY" },
    ]);
    expect(prefixConflicts).toEqual([
      { definition: expect.objectContaining({ issuePrefix: "BPY" }), companyName: "Unrelated Co" },
    ]);
    expect(entries.find((entry) => entry.definition.issuePrefix === "BPY")?.existingId).toBeNull();
  });
});

describe("departmentSlug", () => {
  it("normalises a department name into a stable slug", () => {
    expect(departmentSlug("Executive Office")).toBe("executive-office");
    expect(departmentSlug("  People & Culture  ")).toBe("people-culture");
    expect(departmentSlug("Finance")).toBe("finance");
  });
});
