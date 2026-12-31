/**
 * FBOS corporate structure contracts.
 *
 * These constants describe the Future Blessing Ltd group: the holding company,
 * its subsidiaries and the central executive seats. They are shared by the
 * server bootstrap, the API and the UI so the group is defined in one place
 * instead of being inferred from company names on the client.
 */

/**
 * `holding` and `subsidiary` describe an optional multi-company group: one
 * holding company with subsidiaries directly beneath it. `standalone` is the
 * ordinary case — a single business workspace that belongs to no group and can
 * be promoted into one later.
 */
export const COMPANY_ENTITY_KINDS = ["holding", "subsidiary", "standalone"] as const;
export type CompanyEntityKind = (typeof COMPANY_ENTITY_KINDS)[number];

/**
 * What kind of business a workspace runs. It selects the operating template a
 * customer is onboarded with; `other` keeps the door open for anything the
 * catalog does not cover yet.
 */
export const COMPANY_BUSINESS_TYPES = ["landlord", "shop", "school", "motor_dealer", "other"] as const;
export type CompanyBusinessType = (typeof COMPANY_BUSINESS_TYPES)[number];

export const DEPARTMENT_KINDS = ["executive", "operating", "support"] as const;
export type DepartmentKind = (typeof DEPARTMENT_KINDS)[number];

export const DEPARTMENT_STATUSES = ["active", "archived"] as const;
export type DepartmentStatus = (typeof DEPARTMENT_STATUSES)[number];

export const DEPARTMENT_MEMBER_PRINCIPAL_TYPES = ["agent", "user", "employee"] as const;
export type DepartmentMemberPrincipalType = (typeof DEPARTMENT_MEMBER_PRINCIPAL_TYPES)[number];

export const DEPARTMENT_MEMBER_ROLES = ["member", "manager"] as const;
export type DepartmentMemberRole = (typeof DEPARTMENT_MEMBER_ROLES)[number];

export const EMPLOYMENT_TYPES = ["full_time", "part_time", "contract", "intern"] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export const EMPLOYMENT_STATUSES = ["active", "on_leave", "ended"] as const;
export type EmploymentStatus = (typeof EMPLOYMENT_STATUSES)[number];

export interface FbosExecutiveRole {
  /** Stable key. Agents declare it in `metadata.fbosExecutiveRole`. */
  key: string;
  title: string;
  abbreviation: string;
  /** One-line mandate shown on the council card. */
  mandate: string;
  responsibilities: string[];
  /** Title/name fragments used to recognise an existing agent for this seat. */
  matchTerms: string[];
}

export const FBOS_EXECUTIVE_COUNCIL: readonly FbosExecutiveRole[] = [
  {
    key: "executive-assistant",
    title: "AI Executive Assistant",
    abbreviation: "EA",
    mandate: "Supports the founder: priorities, briefings, deadlines and executive summaries.",
    responsibilities: [
      "Prepare the founder's daily briefing",
      "Track decisions and deadlines",
      "Summarise executive activity",
    ],
    matchTerms: ["executive assistant", "chief of staff"],
  },
  {
    key: "managing-director",
    title: "AI Managing Director",
    abbreviation: "MD",
    mandate: "Coordinates group operations and tracks subsidiary performance.",
    responsibilities: [
      "Coordinate the executive departments",
      "Track subsidiary performance",
      "Escalate operational problems",
    ],
    matchTerms: ["managing director", "general manager"],
  },
  {
    key: "chief-financial-officer",
    title: "AI Chief Financial Officer",
    abbreviation: "CFO",
    mandate: "Prepares financial summaries, budgets and risk assessments.",
    responsibilities: [
      "Review budgets and planned spend",
      "Monitor planned versus actual expenditure",
      "Prepare forecasts and flag financial risk",
    ],
    matchTerms: ["chief financial officer", "cfo", "finance director"],
  },
  {
    key: "chief-technology-officer",
    title: "AI Chief Technology Officer",
    abbreviation: "CTO",
    mandate: "Oversees technology delivery, architecture and technical teams.",
    responsibilities: [
      "Track technology projects",
      "Review architecture proposals",
      "Coordinate engineering delivery",
    ],
    matchTerms: ["chief technology officer", "cto", "head of engineering"],
  },
  {
    key: "chief-operating-officer",
    title: "AI Chief Operating Officer",
    abbreviation: "COO",
    mandate: "Monitors operational performance, processes and bottlenecks.",
    responsibilities: [
      "Track operational KPIs",
      "Identify process bottlenecks",
      "Coordinate project delivery",
    ],
    matchTerms: ["chief operating officer", "coo", "head of operations"],
  },
  {
    key: "chief-marketing-officer",
    title: "AI Chief Marketing Officer",
    abbreviation: "CMO",
    mandate: "Plans marketing strategy, campaigns and growth recommendations.",
    responsibilities: [
      "Plan marketing strategy",
      "Coordinate campaigns",
      "Track marketing performance",
    ],
    matchTerms: ["chief marketing officer", "cmo", "marketing director"],
  },
] as const;

export interface FbosDepartmentDefinition {
  name: string;
  slug: string;
  kind: DepartmentKind;
}

export interface FbosGroupCompanyDefinition {
  key: string;
  name: string;
  issuePrefix: string;
  entityKind: CompanyEntityKind;
  description: string;
  departments: readonly FbosDepartmentDefinition[];
}

const SUBSIDIARY_DEPARTMENTS: readonly FbosDepartmentDefinition[] = [
  { name: "Operations", slug: "operations", kind: "operating" },
  { name: "Finance", slug: "finance", kind: "operating" },
  { name: "Technology", slug: "technology", kind: "operating" },
  { name: "Marketing", slug: "marketing", kind: "operating" },
  { name: "People", slug: "people", kind: "support" },
];

export const FBOS_HOLDING_COMPANY_KEY = "holding";

export const FBOS_GROUP_COMPANIES: readonly FbosGroupCompanyDefinition[] = [
  {
    key: FBOS_HOLDING_COMPANY_KEY,
    name: "Future Blessing Ltd",
    issuePrefix: "FUT",
    entityKind: "holding",
    description: "Group holding company and central executive office.",
    departments: [{ name: "Executive Office", slug: "executive-office", kind: "executive" }],
  },
  {
    key: "bless-fashion-house",
    name: "Bless Fashion House",
    issuePrefix: "BFH",
    entityKind: "subsidiary",
    description: "Fashion and apparel subsidiary.",
    departments: SUBSIDIARY_DEPARTMENTS,
  },
  {
    key: "pearlmart-uganda",
    name: "PearlMart Uganda",
    issuePrefix: "PMU",
    entityKind: "subsidiary",
    description: "Retail and commerce subsidiary.",
    departments: SUBSIDIARY_DEPARTMENTS,
  },
  {
    key: "blesspay",
    name: "BlessPay",
    issuePrefix: "BPY",
    entityKind: "subsidiary",
    description: "Payments and financial services subsidiary.",
    departments: SUBSIDIARY_DEPARTMENTS,
  },
  {
    key: "future-blessing-cloud",
    name: "Future Blessing Cloud",
    issuePrefix: "FBC",
    entityKind: "subsidiary",
    description: "Cloud and technology services subsidiary.",
    departments: SUBSIDIARY_DEPARTMENTS,
  },
] as const;

export interface ExistingGroupCompanyRef {
  id: string;
  name: string;
  issuePrefix: string;
  /** The stored bootstrap marker, when the bootstrap created this company. */
  bootstrapKey?: string | null;
}

/**
 * Match the group definition against the companies the bootstrap itself
 * created.
 *
 * Matching is by the stored marker alone. A company that merely shares a seeded
 * name or issue prefix belongs to a customer, and the bootstrap must never adopt
 * it: on a multi-tenant database a business may legitimately be called "Future
 * Blessing Ltd". Legacy FBOS databases get their markers from migration 0507,
 * which backfills them once for the exact seeded name/prefix pair.
 *
 * An existing company holding a seeded issue prefix without the marker is a hard
 * conflict — the bootstrap stops instead of renaming a customer's company.
 */
export function planGroupCompanies(
  existing: readonly ExistingGroupCompanyRef[],
  definitions: readonly FbosGroupCompanyDefinition[] = FBOS_GROUP_COMPANIES,
): {
  entries: Array<{ definition: FbosGroupCompanyDefinition; existingId: string | null }>;
  prefixConflicts: Array<{ definition: FbosGroupCompanyDefinition; companyName: string }>;
} {
  const byKey = new Map(
    existing
      .filter((company) => Boolean(company.bootstrapKey))
      .map((company) => [company.bootstrapKey as string, company]),
  );
  const byPrefix = new Map(existing.map((company) => [company.issuePrefix.trim().toUpperCase(), company]));
  const prefixConflicts: Array<{ definition: FbosGroupCompanyDefinition; companyName: string }> = [];

  const entries = definitions.map((definition) => {
    const match = byKey.get(definition.key) ?? null;
    if (!match) {
      const prefixOwner = byPrefix.get(definition.issuePrefix.trim().toUpperCase());
      if (prefixOwner) {
        prefixConflicts.push({ definition, companyName: prefixOwner.name });
      }
    }
    return { definition, existingId: match?.id ?? null };
  });

  return { entries, prefixConflicts };
}

/** Normalise a department name into the stable slug stored in the database. */
export function departmentSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
