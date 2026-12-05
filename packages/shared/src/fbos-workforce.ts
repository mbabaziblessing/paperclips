import { z } from "zod";
import {
  COMPANY_BUSINESS_TYPES,
  COMPANY_ENTITY_KINDS,
  DEPARTMENT_KINDS,
  DEPARTMENT_MEMBER_PRINCIPAL_TYPES,
  DEPARTMENT_MEMBER_ROLES,
  DEPARTMENT_STATUSES,
  EMPLOYMENT_STATUSES,
  EMPLOYMENT_TYPES,
  type CompanyEntityKind,
} from "./fbos-corporate.js";

/**
 * FBOS S2 contracts: corporate organisation and human workforce.
 *
 * These schemas are the wire contract between the API and the board UI. The
 * hierarchy rules below are also enforced server-side (and, where PostgreSQL
 * can express them, by the database), because a client is never a security
 * boundary.
 */

const trimmedText = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === "" ? null : value))
    .nullable()
    .optional();

export const companyProfileUpdateSchema = z.object({
  entityKind: z.enum(COMPANY_ENTITY_KINDS).optional(),
  businessType: z.enum(COMPANY_BUSINESS_TYPES).nullable().optional(),
  legalName: optionalText(200),
  registrationNumber: optionalText(80),
  country: z.string().trim().length(2).toUpperCase().optional(),
  baseCurrency: z.string().trim().length(3).toUpperCase().optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  fiscalYearStartMonth: z.coerce.number().int().min(1).max(12).optional(),
  parentCompanyId: z.string().uuid().nullable().optional(),
});
export type CompanyProfileUpdate = z.infer<typeof companyProfileUpdateSchema>;

export const createDepartmentSchema = z.object({
  name: trimmedText(120),
  slug: z
    .string()
    .trim()
    .max(120)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and single dashes")
    .optional()
    .nullable(),
  kind: z.enum(DEPARTMENT_KINDS).optional(),
  description: optionalText(2000),
  parentDepartmentId: z.string().uuid().optional().nullable(),
  status: z.enum(DEPARTMENT_STATUSES).optional(),
});
export type CreateDepartment = z.infer<typeof createDepartmentSchema>;

export const updateDepartmentSchema = createDepartmentSchema.partial().extend({
  managerEmployeeId: z.string().uuid().optional().nullable(),
  leadAgentId: z.string().uuid().optional().nullable(),
});
export type UpdateDepartment = z.infer<typeof updateDepartmentSchema>;

export const addDepartmentMemberSchema = z.object({
  principalType: z.enum(DEPARTMENT_MEMBER_PRINCIPAL_TYPES),
  principalId: trimmedText(120),
  memberRole: z.enum(DEPARTMENT_MEMBER_ROLES).optional(),
});
export type AddDepartmentMember = z.infer<typeof addDepartmentMemberSchema>;

export const listDepartmentsQuerySchema = z.object({
  status: z.enum(DEPARTMENT_STATUSES).optional(),
  kind: z.enum(DEPARTMENT_KINDS).optional(),
  q: z.string().trim().max(120).optional(),
});
export type ListDepartmentsQuery = z.infer<typeof listDepartmentsQuerySchema>;

const isoDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .optional()
  .nullable();

export const createEmployeeSchema = z.object({
  fullName: trimmedText(160),
  employeeNumber: optionalText(40),
  jobTitle: optionalText(120),
  departmentId: z.string().uuid().optional().nullable(),
  employmentType: z.enum(EMPLOYMENT_TYPES).optional(),
  status: z.enum(EMPLOYMENT_STATUSES).optional(),
  reportsToEmployeeId: z.string().uuid().optional().nullable(),
  startedOn: isoDate,
  endedOn: isoDate,
  userId: optionalText(120),
  workEmail: z.string().trim().email().max(200).optional().nullable().or(z.literal("").transform(() => null)),
  phone: optionalText(40),
});
export type CreateEmployee = z.infer<typeof createEmployeeSchema>;

export const updateEmployeeSchema = createEmployeeSchema.partial();
export type UpdateEmployee = z.infer<typeof updateEmployeeSchema>;

export const listEmployeesQuerySchema = z.object({
  status: z.enum(EMPLOYMENT_STATUSES).optional(),
  employmentType: z.enum(EMPLOYMENT_TYPES).optional(),
  departmentId: z.string().uuid().optional(),
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});
export type ListEmployeesQuery = z.infer<typeof listEmployeesQuerySchema>;

export const grantGroupReadSchema = z.object({
  userId: trimmedText(120),
});
export type GrantGroupRead = z.infer<typeof grantGroupReadSchema>;

export const orgChartQuerySchema = z.object({
  includeArchived: z.coerce.boolean().optional().default(false),
});

/** A department node in the organisational chart. */
export interface OrgChartDepartment {
  id: string;
  name: string;
  slug: string;
  kind: string;
  status: string;
  description: string | null;
  managerName: string | null;
  parentDepartmentId: string | null;
  employees: OrgChartPerson[];
  agents: OrgChartPerson[];
  children: OrgChartDepartment[];
}

export interface OrgChartPerson {
  id: string;
  principalType: "employee" | "agent";
  fullName: string;
  jobTitle: string | null;
  /**
   * Omitted for employees when the reader has structural access
   * (`company_profile:read`) but not `workforce:read`.
   */
  status?: string;
  employmentType?: string;
  departmentId?: string | null;
}

export interface OrgChartCompany {
  companyId: string;
  name: string;
  issuePrefix: string;
  entityKind: CompanyEntityKind;
  legalName: string | null;
  status: string;
  departments: OrgChartDepartment[];
  /** People and agents without a department, shown at the company level. */
  unassigned: OrgChartPerson[];
}

export interface GroupOrgChart {
  holding: OrgChartCompany | null;
  subsidiaries: OrgChartCompany[];
  generatedAt: string;
}

export const DEPARTMENT_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function departmentSlugFromName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Validate a company's place in the group hierarchy. A group is one holding
 * company with subsidiaries directly beneath it; deeper nesting and cycles are
 * rejected rather than guessed at. A standalone business belongs to no group,
 * so it carries no parent and is the root of nothing.
 */
export function companyHierarchyError(input: {
  entityKind: CompanyEntityKind;
  companyId: string;
  parentCompanyId: string | null;
  parentExists: boolean;
  parentKind: CompanyEntityKind | null;
}): string | null {
  if (!COMPANY_ENTITY_KINDS.includes(input.entityKind)) return "Unknown company type.";
  if (input.entityKind === "holding") {
    return input.parentCompanyId ? "A holding company cannot have a parent company." : null;
  }
  if (input.entityKind === "standalone") {
    return input.parentCompanyId
      ? "A standalone business cannot belong to a group; make it a holding company first."
      : null;
  }
  if (!input.parentCompanyId) return "A subsidiary must belong to a parent company.";
  if (input.parentCompanyId === input.companyId) return "A company cannot be its own parent.";
  if (!input.parentExists) return "The parent company does not exist.";
  if (input.parentKind !== "holding") return "A subsidiary's parent must be the group holding company.";
  return null;
}

/**
 * Validate a department's parent. `ancestorIds` are the ids of every ancestor of
 * the proposed parent; a department may not be moved beneath itself or one of
 * its own descendants.
 */
export function departmentParentError(input: {
  departmentId: string | null;
  companyId: string;
  parentDepartmentId: string | null;
  parentCompanyId: string | null;
  parentExists: boolean;
  descendantIds: readonly string[];
}): string | null {
  if (!input.parentDepartmentId) return null;
  if (!input.parentExists) return "The parent department does not exist.";
  if (input.parentCompanyId !== input.companyId) {
    return "A department's parent must belong to the same company.";
  }
  if (input.departmentId && input.parentDepartmentId === input.departmentId) {
    return "A department cannot be its own parent.";
  }
  if (input.departmentId && input.descendantIds.includes(input.parentDepartmentId)) {
    return "A department cannot be moved beneath one of its own sub-departments.";
  }
  return null;
}

/** Validate an employee's reporting line and employment dates. */
export function employeeRecordError(input: {
  employeeId: string | null;
  companyId: string;
  departmentId: string | null;
  departmentCompanyId: string | null;
  departmentExists: boolean;
  reportsToEmployeeId: string | null;
  reportsToCompanyId: string | null;
  reportsToExists: boolean;
  reportsToDescendantIds: readonly string[];
  startedOn: string | null;
  endedOn: string | null;
  status: string;
}): string | null {
  if (input.departmentId) {
    if (!input.departmentExists) return "The department does not exist.";
    if (input.departmentCompanyId !== input.companyId) {
      return "An employee can only be assigned to a department in their own company.";
    }
  }
  if (input.reportsToEmployeeId) {
    if (!input.reportsToExists) return "The manager record does not exist.";
    if (input.reportsToCompanyId !== input.companyId) {
      return "An employee's manager must belong to the same company.";
    }
    if (input.employeeId && input.reportsToEmployeeId === input.employeeId) {
      return "An employee cannot report to themselves.";
    }
    if (input.employeeId && input.reportsToDescendantIds.includes(input.reportsToEmployeeId)) {
      return "An employee cannot report to one of their own reports.";
    }
  }
  if (input.startedOn && input.endedOn && input.endedOn < input.startedOn) {
    return "The end date cannot be before the start date.";
  }
  if (input.status === "ended" && !input.endedOn) {
    return "Record an end date when employment ends.";
  }
  return null;
}

/** Only the founder's central office may hold audited group-wide read access. */
export function canHoldGroupRead(role: string | null | undefined): boolean {
  return role === "owner" || role === "admin";
}
