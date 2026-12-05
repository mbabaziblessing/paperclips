import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agents,
  authUsers,
  companies,
  companyMemberships,
  companyProfiles,
  departmentMembers,
  departments,
  employees,
} from "@paperclipai/db";
import {
  companyHierarchyError,
  departmentParentError,
  departmentSlugFromName,
  type CompanyBusinessType,
  type CompanyEntityKind,
  type CompanyProfileUpdate,
  type CreateDepartment,
  type GroupOrgChart,
  type ListDepartmentsQuery,
  type OrgChartCompany,
  type OrgChartDepartment,
  type OrgChartPerson,
  type UpdateDepartment,
} from "@paperclipai/shared";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: string }).code === "23505"
  );
}

function toIsoDate(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return typeof value === "string" && value.length > 0 ? value : null;
}

export interface CompanyProfileView {
  companyId: string;
  name: string;
  issuePrefix: string;
  status: string;
  entityKind: CompanyEntityKind;
  parentCompanyId: string | null;
  businessType: CompanyBusinessType | null;
  legalName: string | null;
  registrationNumber: string | null;
  country: string;
  baseCurrency: string;
  timezone: string;
  fiscalYearStartMonth: number;
  updatedAt: string | null;
}

export interface DepartmentView {
  id: string;
  companyId: string;
  name: string;
  slug: string;
  kind: string;
  description: string | null;
  status: string;
  parentDepartmentId: string | null;
  manager: { employeeId: string; fullName: string } | null;
  leadAgent: { agentId: string; name: string } | null;
  employeeCount: number;
  agentCount: number;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface DepartmentMemberView {
  id: string;
  departmentId: string;
  principalType: string;
  principalId: string;
  memberRole: string;
  displayName: string | null;
  createdAt: string;
}

export function fbosOrganisationService(db: Db) {
  async function descendantDepartmentIds(departmentId: string): Promise<string[]> {
    const rows = await db.execute<{ id: string }>(sql`
      WITH RECURSIVE descendants AS (
        SELECT id FROM departments WHERE id = ${departmentId}
        UNION ALL
        SELECT d.id FROM departments d JOIN descendants c ON d.parent_department_id = c.id
      )
      SELECT id FROM descendants WHERE id <> ${departmentId}
    `);
    const list = Array.isArray(rows) ? rows : ((rows as { rows?: Array<{ id: string }> }).rows ?? []);
    return list.map((row) => row.id);
  }

  async function getCompanyRow(companyId: string) {
    const row = await db
      .select({
        id: companies.id,
        name: companies.name,
        issuePrefix: companies.issuePrefix,
        status: companies.status,
      })
      .from(companies)
      .where(eq(companies.id, companyId))
      .then((rows) => rows[0] ?? null);
    if (!row) throw notFound("Company not found");
    return row;
  }

  async function getCompanyProfile(companyId: string): Promise<CompanyProfileView> {
    const company = await getCompanyRow(companyId);
    const profile = await db
      .select()
      .from(companyProfiles)
      .where(eq(companyProfiles.companyId, companyId))
      .then((rows) => rows[0] ?? null);
    return {
      companyId,
      name: company.name,
      issuePrefix: company.issuePrefix,
      status: company.status,
      entityKind: (profile?.entityKind as CompanyEntityKind | undefined) ?? "standalone",
      parentCompanyId: profile?.parentCompanyId ?? null,
      businessType: (profile?.businessType as CompanyBusinessType | null | undefined) ?? null,
      legalName: profile?.legalName ?? null,
      registrationNumber: profile?.registrationNumber ?? null,
      country: profile?.country ?? "UG",
      baseCurrency: profile?.baseCurrency ?? "UGX",
      timezone: profile?.timezone ?? "Africa/Kampala",
      fiscalYearStartMonth: profile?.fiscalYearStartMonth ?? 1,
      updatedAt: profile?.updatedAt?.toISOString() ?? null,
    };
  }

  async function listCompanyStructure(companyIds: string[]): Promise<CompanyProfileView[]> {
    if (companyIds.length === 0) return [];
    const rows = await db
      .select({
        companyId: companies.id,
        name: companies.name,
        issuePrefix: companies.issuePrefix,
        status: companies.status,
        entityKind: companyProfiles.entityKind,
        parentCompanyId: companyProfiles.parentCompanyId,
        businessType: companyProfiles.businessType,
        legalName: companyProfiles.legalName,
        registrationNumber: companyProfiles.registrationNumber,
        country: companyProfiles.country,
        baseCurrency: companyProfiles.baseCurrency,
        timezone: companyProfiles.timezone,
        fiscalYearStartMonth: companyProfiles.fiscalYearStartMonth,
        updatedAt: companyProfiles.updatedAt,
      })
      .from(companies)
      .leftJoin(companyProfiles, eq(companyProfiles.companyId, companies.id))
      .where(inArray(companies.id, companyIds));
    return rows.map((row) => ({
      companyId: row.companyId,
      name: row.name,
      issuePrefix: row.issuePrefix,
      status: row.status,
      entityKind: (row.entityKind as CompanyEntityKind | undefined) ?? "standalone",
      parentCompanyId: row.parentCompanyId ?? null,
      businessType: (row.businessType as CompanyBusinessType | null | undefined) ?? null,
      legalName: row.legalName ?? null,
      registrationNumber: row.registrationNumber ?? null,
      country: row.country ?? "UG",
      baseCurrency: row.baseCurrency ?? "UGX",
      timezone: row.timezone ?? "Africa/Kampala",
      fiscalYearStartMonth: row.fiscalYearStartMonth ?? 1,
      updatedAt: row.updatedAt?.toISOString() ?? null,
    }));
  }

  /** User ids that hold an active owner membership of a company. */
  async function activeOwnerIds(companyId: string): Promise<Set<string>> {
    const rows = await db
      .select({ principalId: companyMemberships.principalId })
      .from(companyMemberships)
      .where(
        and(
          eq(companyMemberships.companyId, companyId),
          eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.status, "active"),
          eq(companyMemberships.membershipRole, "owner"),
        ),
      );
    return new Set(rows.map((row) => row.principalId));
  }

  /**
   * A company may only join a group whose holding company the same person also
   * owns. This is the service-level half of the cross-tenant guard: the database
   * trigger enforces the same rule for every writer, and this half answers with
   * a readable 403 before the write is attempted.
   */
  async function assertSharedOwner(companyId: string, parentCompanyId: string) {
    const childOwners = await activeOwnerIds(companyId);
    const parentOwners = await activeOwnerIds(parentCompanyId);
    const shared = [...childOwners].some((ownerId) => parentOwners.has(ownerId));
    if (!shared) {
      throw forbidden(
        "A company can only join a group whose holding company you also own. Ask the other company's owner to accept the link.",
      );
    }
  }

  async function updateCompanyProfile(companyId: string, input: CompanyProfileUpdate): Promise<CompanyProfileView> {
    await getCompanyRow(companyId);
    const existing = await db
      .select()
      .from(companyProfiles)
      .where(eq(companyProfiles.companyId, companyId))
      .then((rows) => rows[0] ?? null);
    const entityKind =
      input.entityKind ?? (existing?.entityKind as CompanyEntityKind | undefined) ?? "standalone";
    const parentCompanyId =
      input.parentCompanyId !== undefined ? input.parentCompanyId : existing?.parentCompanyId ?? null;
    const parent = parentCompanyId
      ? await db
          .select({ companyId: companyProfiles.companyId, entityKind: companyProfiles.entityKind })
          .from(companyProfiles)
          .where(eq(companyProfiles.companyId, parentCompanyId))
          .then((rows) => rows[0] ?? null)
      : null;
    const hierarchyError = companyHierarchyError({
      entityKind,
      companyId,
      parentCompanyId,
      parentExists: parent !== null,
      parentKind: (parent?.entityKind as CompanyEntityKind | undefined) ?? null,
    });
    if (hierarchyError) throw badRequest(hierarchyError);

    // Leaving the holding role while subsidiaries still point at this company
    // would leave them beneath a non-holding parent.
    if (entityKind !== "holding" && (existing?.entityKind as string | undefined) === "holding") {
      const child = await db
        .select({ companyId: companyProfiles.companyId })
        .from(companyProfiles)
        .where(eq(companyProfiles.parentCompanyId, companyId))
        .limit(1);
      if (child.length > 0) {
        throw conflict("This company still has subsidiaries. Detach them before changing its group role.");
      }
    }

    if (parentCompanyId) await assertSharedOwner(companyId, parentCompanyId);

    const values = {
      companyId,
      entityKind,
      parentCompanyId,
      businessType:
        input.businessType !== undefined
          ? input.businessType
          : (existing?.businessType as CompanyBusinessType | null | undefined) ?? null,
      legalName: input.legalName !== undefined ? input.legalName : existing?.legalName ?? null,
      registrationNumber:
        input.registrationNumber !== undefined ? input.registrationNumber : existing?.registrationNumber ?? null,
      country: input.country ?? existing?.country ?? "UG",
      baseCurrency: input.baseCurrency ?? existing?.baseCurrency ?? "UGX",
      timezone: input.timezone ?? existing?.timezone ?? "Africa/Kampala",
      fiscalYearStartMonth:
        input.fiscalYearStartMonth ?? existing?.fiscalYearStartMonth ?? 1,
      updatedAt: new Date(),
    };
    if (existing) {
      await db.update(companyProfiles).set(values).where(eq(companyProfiles.companyId, companyId));
    } else {
      await db.insert(companyProfiles).values(values);
    }
    return getCompanyProfile(companyId);
  }

  async function listDepartments(companyId: string, filters: ListDepartmentsQuery = {}): Promise<DepartmentView[]> {
    const conditions = [eq(departments.companyId, companyId)];
    if (filters.status) conditions.push(eq(departments.status, filters.status));
    if (filters.kind) conditions.push(eq(departments.kind, filters.kind));
    if (filters.q) conditions.push(sql`${departments.name} ilike ${`%${filters.q}%`}`);
    const rows = await db
      .select({
        id: departments.id,
        companyId: departments.companyId,
        name: departments.name,
        slug: departments.slug,
        kind: departments.kind,
        description: departments.description,
        status: departments.status,
        parentDepartmentId: departments.parentDepartmentId,
        managerEmployeeId: departments.managerEmployeeId,
        leadAgentId: departments.leadAgentId,
        createdAt: departments.createdAt,
        updatedAt: departments.updatedAt,
      })
      .from(departments)
      .where(and(...conditions))
      .orderBy(asc(departments.sortOrder), asc(departments.name));
    if (rows.length === 0) return [];

    const departmentIds = rows.map((row) => row.id);
    const managerIds = rows.flatMap((row) => (row.managerEmployeeId ? [row.managerEmployeeId] : []));
    const leadIds = rows.flatMap((row) => (row.leadAgentId ? [row.leadAgentId] : []));
    const [managerRows, leadRows, employeeCounts, memberCounts] = await Promise.all([
      managerIds.length
        ? db
            .select({ id: employees.id, fullName: employees.fullName })
            .from(employees)
            .where(inArray(employees.id, managerIds))
        : Promise.resolve([]),
      leadIds.length
        ? db.select({ id: agents.id, name: agents.name }).from(agents).where(inArray(agents.id, leadIds))
        : Promise.resolve([]),
      db
        .select({ departmentId: employees.departmentId, count: sql<number>`count(*)::int` })
        .from(employees)
        .where(and(eq(employees.companyId, companyId), inArray(employees.departmentId, departmentIds)))
        .groupBy(employees.departmentId),
      db
        .select({
          departmentId: departmentMembers.departmentId,
          principalType: departmentMembers.principalType,
          count: sql<number>`count(*)::int`,
        })
        .from(departmentMembers)
        .where(inArray(departmentMembers.departmentId, departmentIds))
        .groupBy(departmentMembers.departmentId, departmentMembers.principalType),
    ]);
    const managers = new Map(managerRows.map((row) => [row.id, row.fullName]));
    const leads = new Map(leadRows.map((row) => [row.id, row.name]));
    const employeeCountByDepartment = new Map(employeeCounts.map((row) => [row.departmentId, Number(row.count)]));
    const agentCountByDepartment = new Map(
      memberCounts
        .filter((row) => row.principalType === "agent")
        .map((row) => [row.departmentId, Number(row.count)]),
    );
    const memberCountByDepartment = memberCounts.reduce((map, row) => {
      map.set(row.departmentId, (map.get(row.departmentId) ?? 0) + Number(row.count));
      return map;
    }, new Map<string, number>());

    return rows.map((row) => ({
      id: row.id,
      companyId: row.companyId,
      name: row.name,
      slug: row.slug,
      kind: row.kind,
      description: row.description,
      status: row.status,
      parentDepartmentId: row.parentDepartmentId,
      manager: row.managerEmployeeId
        ? { employeeId: row.managerEmployeeId, fullName: managers.get(row.managerEmployeeId) ?? "Unknown" }
        : null,
      leadAgent: row.leadAgentId ? { agentId: row.leadAgentId, name: leads.get(row.leadAgentId) ?? "Unknown" } : null,
      employeeCount: employeeCountByDepartment.get(row.id) ?? 0,
      agentCount: agentCountByDepartment.get(row.id) ?? 0,
      memberCount: memberCountByDepartment.get(row.id) ?? 0,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async function getDepartmentRow(companyId: string, departmentId: string) {
    const row = await db
      .select()
      .from(departments)
      .where(and(eq(departments.id, departmentId), eq(departments.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
    if (!row) throw notFound("Department not found");
    return row;
  }

  async function assertDepartmentParent(input: {
    companyId: string;
    departmentId: string | null;
    parentDepartmentId: string | null;
  }) {
    if (!input.parentDepartmentId) return;
    const parent = await db
      .select({ id: departments.id, companyId: departments.companyId })
      .from(departments)
      .where(eq(departments.id, input.parentDepartmentId))
      .then((rows) => rows[0] ?? null);
    const descendants = input.departmentId ? await descendantDepartmentIds(input.departmentId) : [];
    const error = departmentParentError({
      departmentId: input.departmentId,
      companyId: input.companyId,
      parentDepartmentId: input.parentDepartmentId,
      parentCompanyId: parent?.companyId ?? null,
      parentExists: parent !== null,
      descendantIds: descendants,
    });
    if (error) throw badRequest(error);
  }

  async function assertManagerEmployee(companyId: string, employeeId: string | null | undefined) {
    if (!employeeId) return;
    const row = await db
      .select({ id: employees.id })
      .from(employees)
      .where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
    if (!row) throw badRequest("The department manager must be an employee of the same company.");
  }

  async function assertLeadAgent(companyId: string, agentId: string | null | undefined) {
    if (!agentId) return;
    const row = await db
      .select({ id: agents.id })
      .from(agents)
      .where(and(eq(agents.id, agentId), eq(agents.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
    if (!row) throw badRequest("The department lead must be an agent of the same company.");
  }

  async function createDepartment(companyId: string, input: CreateDepartment): Promise<DepartmentView> {
    const slug = input.slug?.trim() || departmentSlugFromName(input.name);
    if (!slug) throw badRequest("A department needs a name.");
    const existing = await db
      .select({ id: departments.id })
      .from(departments)
      .where(and(eq(departments.companyId, companyId), eq(departments.slug, slug)))
      .then((rows) => rows[0] ?? null);
    if (existing) throw conflict("A department with this name already exists in this company.");
    await assertDepartmentParent({ companyId, departmentId: null, parentDepartmentId: input.parentDepartmentId ?? null });
    const rows = await db
      .insert(departments)
      .values({
        companyId,
        name: input.name,
        slug,
        kind: input.kind ?? "operating",
        description: input.description ?? null,
        status: input.status ?? "active",
        parentDepartmentId: input.parentDepartmentId ?? null,
      })
      .returning({ id: departments.id });
    return (await listDepartments(companyId)).find((row) => row.id === rows[0]!.id)!;
  }

  async function updateDepartment(
    companyId: string,
    departmentId: string,
    input: UpdateDepartment,
  ): Promise<DepartmentView> {
    const existing = await getDepartmentRow(companyId, departmentId);
    const slug = input.slug?.trim() ?? existing.slug;
    if (slug !== existing.slug) {
      const clash = await db
        .select({ id: departments.id })
        .from(departments)
        .where(and(eq(departments.companyId, companyId), eq(departments.slug, slug), ne(departments.id, departmentId)))
        .then((rows) => rows[0] ?? null);
      if (clash) throw conflict("A department with this name already exists in this company.");
    }
    const parentDepartmentId =
      input.parentDepartmentId !== undefined ? input.parentDepartmentId : existing.parentDepartmentId;
    await assertDepartmentParent({ companyId, departmentId, parentDepartmentId: parentDepartmentId ?? null });
    await assertManagerEmployee(companyId, input.managerEmployeeId);
    await assertLeadAgent(companyId, input.leadAgentId);
    await db
      .update(departments)
      .set({
        name: input.name ?? existing.name,
        slug,
        kind: input.kind ?? existing.kind,
        description: input.description !== undefined ? input.description : existing.description,
        status: input.status ?? existing.status,
        parentDepartmentId: parentDepartmentId ?? null,
        managerEmployeeId:
          input.managerEmployeeId !== undefined ? input.managerEmployeeId : existing.managerEmployeeId,
        leadAgentId: input.leadAgentId !== undefined ? input.leadAgentId : existing.leadAgentId,
        updatedAt: new Date(),
      })
      .where(and(eq(departments.id, departmentId), eq(departments.companyId, companyId)));
    return (await listDepartments(companyId)).find((row) => row.id === departmentId)!;
  }

  async function archiveDepartment(companyId: string, departmentId: string): Promise<DepartmentView> {
    await getDepartmentRow(companyId, departmentId);
    const activeEmployees = await db
      .select({ id: employees.id })
      .from(employees)
      .where(
        and(
          eq(employees.companyId, companyId),
          eq(employees.departmentId, departmentId),
          ne(employees.status, "ended"),
        ),
      )
      .limit(1);
    if (activeEmployees.length > 0) {
      throw conflict("Move or end the department's employees before archiving it.");
    }
    await db
      .update(departments)
      .set({ status: "archived", updatedAt: new Date() })
      .where(and(eq(departments.id, departmentId), eq(departments.companyId, companyId)));
    return (await listDepartments(companyId)).find((row) => row.id === departmentId)!;
  }

  async function listDepartmentMembers(companyId: string, departmentId: string): Promise<DepartmentMemberView[]> {
    await getDepartmentRow(companyId, departmentId);
    const rows = await db
      .select()
      .from(departmentMembers)
      .where(
        and(eq(departmentMembers.companyId, companyId), eq(departmentMembers.departmentId, departmentId)),
      )
      .orderBy(asc(departmentMembers.createdAt));
    if (rows.length === 0) return [];
    const employeeIds = rows.filter((row) => row.principalType === "employee").map((row) => row.principalId);
    const agentIds = rows.filter((row) => row.principalType === "agent").map((row) => row.principalId);
    const userIds = rows.filter((row) => row.principalType === "user").map((row) => row.principalId);
    const [employeeRows, agentRows, userRows] = await Promise.all([
      employeeIds.length
        ? db
            .select({ id: employees.id, fullName: employees.fullName })
            .from(employees)
            .where(and(eq(employees.companyId, companyId), inArray(employees.id, employeeIds)))
        : Promise.resolve([]),
      agentIds.length
        ? db
            .select({ id: agents.id, name: agents.name })
            .from(agents)
            .where(and(eq(agents.companyId, companyId), inArray(agents.id, agentIds)))
        : Promise.resolve([]),
      userIds.length
        ? db.select({ id: authUsers.id, name: authUsers.name }).from(authUsers).where(inArray(authUsers.id, userIds))
        : Promise.resolve([]),
    ]);
    const names = new Map<string, string>([
      ...employeeRows.map((row) => [row.id, row.fullName] as const),
      ...agentRows.map((row) => [row.id, row.name] as const),
      ...userRows.map((row) => [row.id, row.name] as const),
    ]);
    return rows.map((row) => ({
      id: row.id,
      departmentId: row.departmentId,
      principalType: row.principalType,
      principalId: row.principalId,
      memberRole: row.memberRole,
      displayName: names.get(row.principalId) ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async function addDepartmentMember(
    companyId: string,
    departmentId: string,
    input: { principalType: string; principalId: string; memberRole?: string },
  ): Promise<DepartmentMemberView> {
    await getDepartmentRow(companyId, departmentId);
    if (input.principalType === "agent") {
      const agent = await db
        .select({ id: agents.id })
        .from(agents)
        .where(and(eq(agents.id, input.principalId), eq(agents.companyId, companyId)))
        .then((rows) => rows[0] ?? null);
      if (!agent) throw badRequest("That agent does not belong to this company.");
    } else if (input.principalType === "employee") {
      const employee = await db
        .select({ id: employees.id })
        .from(employees)
        .where(and(eq(employees.id, input.principalId), eq(employees.companyId, companyId)))
        .then((rows) => rows[0] ?? null);
      if (!employee) throw badRequest("That employee does not belong to this company.");
    } else if (input.principalType === "user") {
      const membership = await db
        .select({ id: companyMemberships.id })
        .from(companyMemberships)
        .where(
          and(
            eq(companyMemberships.companyId, companyId),
            eq(companyMemberships.principalType, "user"),
            eq(companyMemberships.principalId, input.principalId),
            eq(companyMemberships.status, "active"),
          ),
        )
        .then((rows) => rows[0] ?? null);
      if (!membership) throw badRequest("That user is not an active member of this company.");
    } else {
      throw badRequest("Unknown department member type.");
    }
    try {
      await db.insert(departmentMembers).values({
        companyId,
        departmentId,
        principalType: input.principalType,
        principalId: input.principalId,
        memberRole: input.memberRole ?? "member",
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict("That member is already in this department.");
      throw error;
    }
    const members = await listDepartmentMembers(companyId, departmentId);
    return members.find((row) => row.principalId === input.principalId && row.principalType === input.principalType)!;
  }

  async function removeDepartmentMember(companyId: string, departmentId: string, memberId: string) {
    await getDepartmentRow(companyId, departmentId);
    const deleted = await db
      .delete(departmentMembers)
      .where(
        and(
          eq(departmentMembers.id, memberId),
          eq(departmentMembers.companyId, companyId),
          eq(departmentMembers.departmentId, departmentId),
        ),
      )
      .returning({ id: departmentMembers.id });
    if (deleted.length === 0) throw notFound("Department member not found");
  }

  async function buildOrgChart(companyIds: string[], options: { includeArchived?: boolean } = {}): Promise<OrgChartCompany[]> {
    if (companyIds.length === 0) return [];
    const companyRows = await db
      .select({
        id: companies.id,
        name: companies.name,
        issuePrefix: companies.issuePrefix,
        status: companies.status,
        entityKind: companyProfiles.entityKind,
        legalName: companyProfiles.legalName,
      })
      .from(companies)
      .leftJoin(companyProfiles, eq(companyProfiles.companyId, companies.id))
      .where(inArray(companies.id, companyIds));

    const departmentRows = await db
      .select()
      .from(departments)
      .where(
        and(
          inArray(departments.companyId, companyIds),
          options.includeArchived ? sql`true` : eq(departments.status, "active"),
        ),
      )
      .orderBy(asc(departments.sortOrder), asc(departments.name));
    const employeeRows = await db
      .select({
        id: employees.id,
        companyId: employees.companyId,
        fullName: employees.fullName,
        jobTitle: employees.jobTitle,
        status: employees.status,
        employmentType: employees.employmentType,
        departmentId: employees.departmentId,
      })
      .from(employees)
      .where(and(inArray(employees.companyId, companyIds), ne(employees.status, "ended")));
    const agentRows = await db
      .select({
        id: agents.id,
        companyId: agents.companyId,
        name: agents.name,
        title: agents.title,
        role: agents.role,
        status: agents.status,
      })
      .from(agents)
      .where(and(inArray(agents.companyId, companyIds), ne(agents.status, "terminated")));
    const agentMemberships = await db
      .select({
        companyId: departmentMembers.companyId,
        departmentId: departmentMembers.departmentId,
        principalId: departmentMembers.principalId,
      })
      .from(departmentMembers)
      .where(and(inArray(departmentMembers.companyId, companyIds), eq(departmentMembers.principalType, "agent")));
    const agentDepartment = new Map(agentMemberships.map((row) => [row.principalId, row.departmentId]));

    const departmentsByCompany = new Map<string, typeof departmentRows>();
    for (const row of departmentRows) {
      const list = departmentsByCompany.get(row.companyId) ?? [];
      list.push(row);
      departmentsByCompany.set(row.companyId, list);
    }
    const employeesByDepartment = new Map<string, OrgChartPerson[]>();
    const unassignedEmployees = new Map<string, OrgChartPerson[]>();
    for (const row of employeeRows) {
      const person: OrgChartPerson = {
        id: row.id,
        principalType: "employee",
        fullName: row.fullName,
        jobTitle: row.jobTitle,
        status: row.status,
        employmentType: row.employmentType,
        departmentId: row.departmentId,
      };
      if (row.departmentId) {
        const list = employeesByDepartment.get(row.departmentId) ?? [];
        list.push(person);
        employeesByDepartment.set(row.departmentId, list);
      } else {
        const list = unassignedEmployees.get(row.companyId) ?? [];
        list.push(person);
        unassignedEmployees.set(row.companyId, list);
      }
    }
    const agentsByDepartment = new Map<string, OrgChartPerson[]>();
    const unassignedAgents = new Map<string, OrgChartPerson[]>();
    for (const row of agentRows) {
      const person: OrgChartPerson = {
        id: row.id,
        principalType: "agent",
        fullName: row.name,
        jobTitle: row.title ?? row.role,
        status: row.status,
      };
      const departmentId = agentDepartment.get(row.id);
      if (departmentId) {
        const list = agentsByDepartment.get(departmentId) ?? [];
        list.push(person);
        agentsByDepartment.set(departmentId, list);
      } else {
        const list = unassignedAgents.get(row.companyId) ?? [];
        list.push(person);
        unassignedAgents.set(row.companyId, list);
      }
    }
    const employeeNames = new Map(employeeRows.map((row) => [row.id, row.fullName]));
    const agentNames = new Map(agentRows.map((row) => [row.id, row.name]));

    return companyRows.map((company) => {
      const rows = departmentsByCompany.get(company.id) ?? [];
      const nodes = new Map<string, OrgChartDepartment>();
      for (const row of rows) {
        nodes.set(row.id, {
          id: row.id,
          name: row.name,
          slug: row.slug,
          kind: row.kind,
          status: row.status,
          description: row.description,
          managerName: row.managerEmployeeId ? employeeNames.get(row.managerEmployeeId) ?? null : null,
          parentDepartmentId: row.parentDepartmentId,
          employees: employeesByDepartment.get(row.id) ?? [],
          agents: agentsByDepartment.get(row.id) ?? [],
          children: [],
        });
      }
      const roots: OrgChartDepartment[] = [];
      for (const row of rows) {
        const node = nodes.get(row.id)!;
        const parent = row.parentDepartmentId ? nodes.get(row.parentDepartmentId) : null;
        if (parent) parent.children.push(node);
        else roots.push(node);
      }
      return {
        companyId: company.id,
        name: company.name,
        issuePrefix: company.issuePrefix,
        entityKind: (company.entityKind as CompanyEntityKind | undefined) ?? "standalone",
        legalName: company.legalName ?? null,
        status: company.status,
        departments: roots,
        unassigned: [
          ...(unassignedEmployees.get(company.id) ?? []),
          ...(unassignedAgents.get(company.id) ?? []),
        ],
      } satisfies OrgChartCompany;
    });
  }

  /**
   * The holding company that heads this company's group, and whether the
   * company asked about is that holding company.
   *
   * Groups are per tenant: there is no single holding company in the database,
   * so every caller names the company it is looking at.
   */
  async function groupRootCompanyId(
    companyId: string,
  ): Promise<{ rootCompanyId: string; isHolding: boolean } | null> {
    const profile = await db
      .select({ entityKind: companyProfiles.entityKind, parentCompanyId: companyProfiles.parentCompanyId })
      .from(companyProfiles)
      .where(eq(companyProfiles.companyId, companyId))
      .then((rows) => rows[0] ?? null);
    if (!profile) return null;
    if (profile.entityKind === "holding") return { rootCompanyId: companyId, isHolding: true };
    if (profile.entityKind === "subsidiary" && profile.parentCompanyId) {
      return { rootCompanyId: profile.parentCompanyId, isHolding: false };
    }
    return { rootCompanyId: companyId, isHolding: false };
  }

  async function buildGroupOrgChart(
    options: { companyId: string; includeArchived?: boolean },
  ): Promise<GroupOrgChart> {
    const root = await groupRootCompanyId(options.companyId);
    if (!root?.isHolding) {
      return { holding: null, subsidiaries: [], generatedAt: new Date().toISOString() };
    }
    const subsidiaryRows = await db
      .select({ companyId: companyProfiles.companyId })
      .from(companyProfiles)
      .where(eq(companyProfiles.parentCompanyId, root.rootCompanyId));
    const ids = [root.rootCompanyId, ...subsidiaryRows.map((row) => row.companyId)];
    const chart = await buildOrgChart(ids, options);
    return {
      holding: chart.find((company) => company.companyId === root.rootCompanyId) ?? null,
      subsidiaries: chart.filter((company) => company.companyId !== root.rootCompanyId),
      generatedAt: new Date().toISOString(),
    };
  }

  return {
    groupRootCompanyId,
    getCompanyProfile,
    listCompanyStructure,
    updateCompanyProfile,
    listDepartments,
    createDepartment,
    updateDepartment,
    archiveDepartment,
    listDepartmentMembers,
    addDepartmentMember,
    removeDepartmentMember,
    buildOrgChart,
    buildGroupOrgChart,
    descendantDepartmentIds,
  };
}

export type FbosOrganisationService = ReturnType<typeof fbosOrganisationService>;

export { toIsoDate };
