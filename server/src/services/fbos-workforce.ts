import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { authUsers, departments, employees } from "@paperclipai/db";
import {
  employeeRecordError,
  type CreateEmployee,
  type ListEmployeesQuery,
  type UpdateEmployee,
} from "@paperclipai/shared";
import { badRequest, conflict, notFound } from "../errors.js";

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: string }).code === "23505"
  );
}

export interface EmployeeView {
  id: string;
  companyId: string;
  employeeNumber: string | null;
  fullName: string;
  jobTitle: string | null;
  departmentId: string | null;
  departmentName: string | null;
  employmentType: string;
  status: string;
  reportsToEmployeeId: string | null;
  reportsToName: string | null;
  startedOn: string | null;
  endedOn: string | null;
  userId: string | null;
  workEmail: string | null;
  phone: string | null;
  createdAt: string;
  updatedAt: string;
}

function dateValue(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function fbosWorkforceService(db: Db) {
  async function descendantEmployeeIds(employeeId: string): Promise<string[]> {
    const rows = await db.execute<{ id: string }>(sql`
      WITH RECURSIVE reports AS (
        SELECT id FROM employees WHERE id = ${employeeId}
        UNION ALL
        SELECT e.id FROM employees e JOIN reports r ON e.reports_to_employee_id = r.id
      )
      SELECT id FROM reports WHERE id <> ${employeeId}
    `);
    const list = Array.isArray(rows) ? rows : ((rows as { rows?: Array<{ id: string }> }).rows ?? []);
    return list.map((row) => row.id);
  }

  async function toViews(companyId: string, ids: string[]): Promise<EmployeeView[]> {
    if (ids.length === 0) return [];
    const rows = await db
      .select({
        employee: employees,
        departmentName: departments.name,
      })
      .from(employees)
      .leftJoin(departments, eq(departments.id, employees.departmentId))
      .where(and(eq(employees.companyId, companyId), inArray(employees.id, ids)));
    const managerIds = rows.flatMap((row) => (row.employee.reportsToEmployeeId ? [row.employee.reportsToEmployeeId] : []));
    const managers = managerIds.length
      ? await db
          .select({ id: employees.id, fullName: employees.fullName })
          .from(employees)
          .where(inArray(employees.id, managerIds))
      : [];
    const managerNames = new Map(managers.map((row) => [row.id, row.fullName]));
    return rows.map(({ employee, departmentName }) => ({
      id: employee.id,
      companyId: employee.companyId,
      employeeNumber: employee.employeeNumber,
      fullName: employee.fullName,
      jobTitle: employee.jobTitle,
      departmentId: employee.departmentId,
      departmentName: departmentName ?? null,
      employmentType: employee.employmentType,
      status: employee.status,
      reportsToEmployeeId: employee.reportsToEmployeeId,
      reportsToName: employee.reportsToEmployeeId ? managerNames.get(employee.reportsToEmployeeId) ?? null : null,
      startedOn: dateValue(employee.startedOn),
      endedOn: dateValue(employee.endedOn),
      userId: employee.userId,
      workEmail: employee.workEmail,
      phone: employee.phone,
      createdAt: employee.createdAt.toISOString(),
      updatedAt: employee.updatedAt.toISOString(),
    }));
  }

  async function listEmployees(companyId: string, filters: ListEmployeesQuery): Promise<{ employees: EmployeeView[]; total: number }> {
    const conditions = [eq(employees.companyId, companyId)];
    if (filters.status) conditions.push(eq(employees.status, filters.status));
    if (filters.employmentType) conditions.push(eq(employees.employmentType, filters.employmentType));
    if (filters.departmentId) conditions.push(eq(employees.departmentId, filters.departmentId));
    if (filters.q) {
      const like = `%${filters.q}%`;
      conditions.push(
        or(
          sql`${employees.fullName} ilike ${like}`,
          sql`${employees.jobTitle} ilike ${like}`,
          sql`${employees.employeeNumber} ilike ${like}`,
        )!,
      );
    }
    const where = and(...conditions);
    const total = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(employees)
      .where(where)
      .then((rows) => Number(rows[0]?.count ?? 0));
    const rows = await db
      .select({ id: employees.id })
      .from(employees)
      .where(where)
      .orderBy(asc(employees.fullName))
      .limit(filters.limit ?? 100)
      .offset(filters.offset ?? 0);
    return { employees: await toViews(companyId, rows.map((row) => row.id)), total };
  }

  async function getEmployee(companyId: string, employeeId: string): Promise<EmployeeView> {
    const rows = await db
      .select({ id: employees.id })
      .from(employees)
      .where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId)))
      .then((result) => result);
    if (rows.length === 0) throw notFound("Employee not found");
    const [employee] = await toViews(companyId, [employeeId]);
    if (!employee) throw notFound("Employee not found");
    return employee;
  }

  async function assertReferences(input: {
    companyId: string;
    employeeId: string | null;
    departmentId: string | null;
    reportsToEmployeeId: string | null;
    userId: string | null;
    startedOn: string | null;
    endedOn: string | null;
    status: string;
  }) {
    let departmentExists = false;
    let departmentCompanyId: string | null = null;
    if (input.departmentId) {
      const row = await db
        .select({ id: departments.id, companyId: departments.companyId })
        .from(departments)
        .where(eq(departments.id, input.departmentId))
        .then((rows) => rows[0] ?? null);
      departmentExists = row !== null;
      departmentCompanyId = row?.companyId ?? null;
    }
    let reportsToExists = false;
    let reportsToCompanyId: string | null = null;
    if (input.reportsToEmployeeId) {
      const row = await db
        .select({ id: employees.id, companyId: employees.companyId })
        .from(employees)
        .where(eq(employees.id, input.reportsToEmployeeId))
        .then((rows) => rows[0] ?? null);
      reportsToExists = row !== null;
      reportsToCompanyId = row?.companyId ?? null;
    }
    if (input.userId) {
      const user = await db
        .select({ id: authUsers.id })
        .from(authUsers)
        .where(eq(authUsers.id, input.userId))
        .then((rows) => rows[0] ?? null);
      if (!user) throw badRequest("The linked system account does not exist.");
    }
    const descendants = input.employeeId ? await descendantEmployeeIds(input.employeeId) : [];
    const error = employeeRecordError({
      employeeId: input.employeeId,
      companyId: input.companyId,
      departmentId: input.departmentId,
      departmentCompanyId,
      departmentExists,
      reportsToEmployeeId: input.reportsToEmployeeId,
      reportsToCompanyId,
      reportsToExists,
      reportsToDescendantIds: descendants,
      startedOn: input.startedOn,
      endedOn: input.endedOn,
      status: input.status,
    });
    if (error) throw badRequest(error);
  }

  async function createEmployee(companyId: string, input: CreateEmployee): Promise<EmployeeView> {
    const status = input.status ?? "active";
    await assertReferences({
      companyId,
      employeeId: null,
      departmentId: input.departmentId ?? null,
      reportsToEmployeeId: input.reportsToEmployeeId ?? null,
      userId: input.userId ?? null,
      startedOn: input.startedOn ?? null,
      endedOn: input.endedOn ?? null,
      status,
    });
    let createdId: string;
    try {
      const rows = await db
        .insert(employees)
        .values({
          companyId,
          employeeNumber: input.employeeNumber ?? null,
          fullName: input.fullName,
          jobTitle: input.jobTitle ?? null,
          departmentId: input.departmentId ?? null,
          employmentType: input.employmentType ?? "full_time",
          status,
          reportsToEmployeeId: input.reportsToEmployeeId ?? null,
          startedOn: input.startedOn ?? null,
          endedOn: input.endedOn ?? null,
          userId: input.userId ?? null,
          workEmail: input.workEmail ?? null,
          phone: input.phone ?? null,
        })
        .returning({ id: employees.id });
      createdId = rows[0]!.id;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict("That employee number or linked account is already used in this company.");
      }
      throw error;
    }
    return getEmployee(companyId, createdId);
  }

  async function updateEmployee(
    companyId: string,
    employeeId: string,
    input: UpdateEmployee,
  ): Promise<EmployeeView> {
    const existing = await db
      .select()
      .from(employees)
      .where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
    if (!existing) throw notFound("Employee not found");

    const departmentId = input.departmentId !== undefined ? input.departmentId : existing.departmentId;
    const reportsToEmployeeId =
      input.reportsToEmployeeId !== undefined ? input.reportsToEmployeeId : existing.reportsToEmployeeId;
    const userId = input.userId !== undefined ? input.userId : existing.userId;
    const startedOn = input.startedOn !== undefined ? input.startedOn : dateValue(existing.startedOn);
    const endedOn = input.endedOn !== undefined ? input.endedOn : dateValue(existing.endedOn);
    const status = input.status ?? existing.status;
    await assertReferences({
      companyId,
      employeeId,
      departmentId: departmentId ?? null,
      reportsToEmployeeId: reportsToEmployeeId ?? null,
      userId: userId ?? null,
      startedOn,
      endedOn,
      status,
    });
    try {
      await db
        .update(employees)
        .set({
          employeeNumber: input.employeeNumber !== undefined ? input.employeeNumber : existing.employeeNumber,
          fullName: input.fullName ?? existing.fullName,
          jobTitle: input.jobTitle !== undefined ? input.jobTitle : existing.jobTitle,
          departmentId: departmentId ?? null,
          employmentType: input.employmentType ?? existing.employmentType,
          status,
          reportsToEmployeeId: reportsToEmployeeId ?? null,
          startedOn,
          endedOn,
          userId: userId ?? null,
          workEmail: input.workEmail !== undefined ? input.workEmail : existing.workEmail,
          phone: input.phone !== undefined ? input.phone : existing.phone,
          updatedAt: new Date(),
        })
        .where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId)));
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict("That employee number or linked account is already used in this company.");
      }
      throw error;
    }
    return getEmployee(companyId, employeeId);
  }

  /** Ending employment keeps the HR record and never touches system access. */
  async function endEmployment(companyId: string, employeeId: string, endedOn?: string | null): Promise<EmployeeView> {
    const existing = await getEmployee(companyId, employeeId);
    const endDate = endedOn ?? new Date().toISOString().slice(0, 10);
    if (existing.startedOn && endDate < existing.startedOn) {
      throw badRequest("The end date cannot be before the start date.");
    }
    await db
      .update(employees)
      .set({ status: "ended", endedOn: endDate, updatedAt: new Date() })
      .where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId)));
    return getEmployee(companyId, employeeId);
  }

  async function exportCsv(companyId: string): Promise<string> {
    const rows = await db
      .select({ id: employees.id })
      .from(employees)
      .where(eq(employees.companyId, companyId))
      .orderBy(asc(employees.fullName));
    const views = await toViews(companyId, rows.map((row) => row.id));
    const header = [
      "Employee ID",
      "Full name",
      "Job title",
      "Department",
      "Employment type",
      "Status",
      "Manager",
      "Start date",
      "End date",
      "Work email",
      "Phone",
    ];
    const escape = (value: string | null) => {
      const text = value ?? "";
      return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const lines = views.map((row) =>
      [
        row.employeeNumber ?? row.id,
        row.fullName,
        row.jobTitle,
        row.departmentName,
        row.employmentType,
        row.status,
        row.reportsToName,
        row.startedOn,
        row.endedOn,
        row.workEmail,
        row.phone,
      ]
        .map(escape)
        .join(","),
    );
    return [header.join(","), ...lines].join("\n");
  }

  return {
    listEmployees,
    getEmployee,
    createEmployee,
    updateEmployee,
    endEmployment,
    exportCsv,
    descendantEmployeeIds,
  };
}

export type FbosWorkforceService = ReturnType<typeof fbosWorkforceService>;
