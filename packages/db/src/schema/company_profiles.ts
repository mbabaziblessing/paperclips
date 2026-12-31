import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { companies } from "./companies.js";

/**
 * Corporate metadata for a company. `companies` stays the tenancy boundary and
 * the import/export contract; the group relation, legal identity and fiscal
 * defaults live here so FBOS does not widen the core company contract.
 *
 * Tenancy: a workspace is a company owned by the people who signed up for it.
 * `entity_kind` describes whether it belongs to an optional multi-company group
 * (`holding`/`subsidiary`) or stands alone (`standalone`, the default). There is
 * no longer one global holding company per database; a parent link is only
 * accepted between companies that share an active owner, which the
 * `fbos_company_profile_parent_guard` trigger enforces.
 */
export const companyProfiles = pgTable(
  "company_profiles",
  {
    companyId: uuid("company_id")
      .primaryKey()
      .references(() => companies.id, { onDelete: "cascade" }),
    entityKind: text("entity_kind").notNull().default("standalone"),
    parentCompanyId: uuid("parent_company_id").references(() => companies.id, { onDelete: "restrict" }),
    /**
     * What kind of business this workspace runs (landlord, shop, school,
     * motor dealer, other). Selects the operating template at onboarding.
     */
    businessType: text("business_type"),
    /**
     * Stable marker written by the FBOS bootstrap for companies it created.
     * Bootstrap matches on this key alone — never on a company name — so a
     * customer company that happens to share a seeded name is never adopted.
     */
    bootstrapKey: text("bootstrap_key"),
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
    check(
      "company_profiles_kind_check",
      sql`${table.entityKind} in ('holding','subsidiary','standalone')`,
    ),
    check(
      "company_profiles_not_self_parent",
      sql`${table.parentCompanyId} is null or ${table.parentCompanyId} <> ${table.companyId}`,
    ),
    check(
      "company_profiles_fiscal_month_check",
      sql`${table.fiscalYearStartMonth} between 1 and 12`,
    ),
    check(
      "company_profiles_business_type_check",
      sql`${table.businessType} is null or ${table.businessType} in ('landlord','shop','school','motor_dealer','other')`,
    ),
    uniqueIndex("company_profiles_bootstrap_key_uq").on(table.bootstrapKey),
  ],
);
