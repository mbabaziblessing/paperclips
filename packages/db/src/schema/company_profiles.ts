import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { companies } from "./companies.js";

/**
 * Corporate metadata for a company. `companies` stays the tenancy boundary and
 * the import/export contract; the group relation, legal identity and fiscal
 * defaults live here so FBOS does not widen the core company contract.
 */
export const companyProfiles = pgTable(
  "company_profiles",
  {
    companyId: uuid("company_id")
      .primaryKey()
      .references(() => companies.id, { onDelete: "cascade" }),
    entityKind: text("entity_kind").notNull().default("subsidiary"),
    parentCompanyId: uuid("parent_company_id").references(() => companies.id, { onDelete: "restrict" }),
    legalName: text("legal_name"),
    registrationNumber: text("registration_number"),
    country: text("country").notNull().default("UG"),
    baseCurrency: text("base_currency").notNull().default("UGX"),
    timezone: text("timezone").notNull().default("Africa/Kampala"),
    fiscalYearStartMonth: integer("fiscal_year_start_month").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("company_profiles_parent_idx").on(table.parentCompanyId),
    check("company_profiles_kind_check", sql`${table.entityKind} in ('holding','subsidiary')`),
    check(
      "company_profiles_not_self_parent",
      sql`${table.parentCompanyId} is null or ${table.parentCompanyId} <> ${table.companyId}`,
    ),
    check(
      "company_profiles_fiscal_month_check",
      sql`${table.fiscalYearStartMonth} between 1 and 12`,
    ),
    uniqueIndex("company_profiles_one_holding_uq")
      .on(table.entityKind)
      .where(sql`${table.entityKind} = 'holding'`),
  ],
);
