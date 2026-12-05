import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  check,
  date,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { companies } from "./companies.js";

/**
 * HR record for a person who works for a company. This is deliberately separate
 * from `company_memberships`: membership is access (a login), employment is
 * HR data. An employee may have no login at all, and ending employment does not
 * silently revoke access.
 */
export const employees = pgTable(
  "employees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    userId: text("user_id"),
    employeeNumber: text("employee_number"),
    fullName: text("full_name").notNull(),
    jobTitle: text("job_title"),
    departmentId: uuid("department_id"),
    workEmail: text("work_email"),
    phone: text("phone"),
    employmentType: text("employment_type").notNull().default("full_time"),
    status: text("status").notNull().default("active"),
    reportsToEmployeeId: uuid("reports_to_employee_id").references((): AnyPgColumn => employees.id, {
      onDelete: "set null",
    }),
    startedOn: date("started_on"),
    endedOn: date("ended_on"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("employees_company_status_idx").on(table.companyId, table.status),
    // Target for the same-company manager foreign key.
    uniqueIndex("employees_id_company_uq").on(table.id, table.companyId),
    index("employees_company_department_idx").on(table.companyId, table.departmentId),
    index("employees_company_manager_idx").on(table.companyId, table.reportsToEmployeeId),
    uniqueIndex("employees_company_number_uq")
      .on(table.companyId, table.employeeNumber)
      .where(sql`${table.employeeNumber} is not null`),
    uniqueIndex("employees_company_user_uq")
      .on(table.companyId, table.userId)
      .where(sql`${table.userId} is not null`),
    check(
      "employees_employment_type_check",
      sql`${table.employmentType} in ('full_time','part_time','contract','intern')`,
    ),
    check("employees_status_check", sql`${table.status} in ('active','on_leave','ended')`),
    check(
      "employees_dates_check",
      sql`${table.endedOn} is null or ${table.startedOn} is null or ${table.endedOn} >= ${table.startedOn}`,
    ),
    check(
      "employees_not_self_manager",
      sql`${table.reportsToEmployeeId} is null or ${table.reportsToEmployeeId} <> ${table.id}`,
    ),
  ],
);
