import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { agents } from "./agents.js";
import { companies } from "./companies.js";

/**
 * A department is company-scoped organisation structure, not an access
 * boundary. Membership is a link table so an agent or person can belong to a
 * department without changing the core tables that checkout, authorization and
 * portability depend on.
 */
export const departments = pgTable(
  "departments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    parentDepartmentId: uuid("parent_department_id").references((): AnyPgColumn => departments.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    kind: text("kind").notNull().default("operating"),
    description: text("description"),
    status: text("status").notNull().default("active"),
    leadAgentId: uuid("lead_agent_id").references(() => agents.id, { onDelete: "set null" }),
    leadUserId: text("lead_user_id"),
    /** HR manager of the department. Kept separate from the AI lead seat. */
    managerEmployeeId: uuid("manager_employee_id"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("departments_company_slug_uq").on(table.companyId, table.slug),
    // Target for composite foreign keys that keep children inside the company.
    uniqueIndex("departments_id_company_uq").on(table.id, table.companyId),
    index("departments_company_status_idx").on(table.companyId, table.status),
    index("departments_parent_idx").on(table.parentDepartmentId),
    index("departments_company_manager_idx").on(table.companyId, table.managerEmployeeId),
    check("departments_kind_check", sql`${table.kind} in ('executive','operating','support')`),
    check("departments_status_check", sql`${table.status} in ('active','archived')`),
    check(
      "departments_single_lead",
      sql`${table.leadAgentId} is null or ${table.leadUserId} is null`,
    ),
  ],
);

export const departmentMembers = pgTable(
  "department_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id, { onDelete: "cascade" }),
    principalType: text("principal_type").notNull(),
    principalId: text("principal_id").notNull(),
    memberRole: text("member_role").notNull().default("member"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("department_members_uq").on(table.departmentId, table.principalType, table.principalId),
    index("department_members_company_principal_idx").on(
      table.companyId,
      table.principalType,
      table.principalId,
    ),
    check("department_members_principal_check", sql`${table.principalType} in ('agent','user','employee')`),
    check("department_members_role_check", sql`${table.memberRole} in ('member','manager')`),
  ],
);
