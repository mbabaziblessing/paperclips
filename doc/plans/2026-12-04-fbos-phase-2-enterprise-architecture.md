# FBOS Phase 2 — Enterprise organisational architecture

**Status:** stage S1 (schema foundations and bootstrap) and stage S2 (corporate
organisation, human workforce, audited group-wide read access and bootstrap
security) are implemented; S3–S6 are still planned.
**Baseline:** `master` after PR #1 (`fbos-transformation`) and PR #2
(`fbos-navigation-structure`).
**Scope:** audit of the current implementation, the data and permission
architecture Phase 2 needs, and a staged implementation order. Phase 2 does not
rewrite the application; it adds a corporate layer over the existing Paperclip
control plane.

Product context lives in [`doc/FBOS.md`](../FBOS.md). Schema rules live in
[`doc/DATABASE.md`](../DATABASE.md).

---

## 1. Audit of the current implementation

Everything below was read from this checkout on 2026-12-04, not from the design
docs.

### 1.1 Stack and boundaries

| Area | What actually exists |
| --- | --- |
| Monorepo | pnpm workspace; `server/` (Express + TS), `ui/` (React + Vite), `packages/db` (Drizzle + PostgreSQL), `packages/shared` (types, constants, validators), `packages/adapters`, `cli/`. |
| Migrations | 503 numbered SQL files under `packages/db/src/migrations` (plus Drizzle metadata), guarded by `check:migrations` (numbering, safety baseline, compatibility). |
| Runtime | One process serves API and UI; host port 3000 → nginx → dev server on 3100. `local_trusted` mode in the preview. |
| Tenancy | `companies` is the boundary. `companies` has **no** parent/group column. |
| Deletion | Most company-scoped tables cascade from `companies.id`; `activity_log`, `company_memberships`, `approvals`, `projects`, `issues`, `agents` reference it without cascade in places — new tables must choose deliberately. |

### 1.2 What already supports Phase 2

| Requirement | Existing mechanism | Gap |
| --- | --- | --- |
| Multi-company | `companies`, per-company issue prefix, company switcher, `/companies` page, `company-home` redirect. | No parent/subsidiary relation, no entity kind, no group roll-up that is not client-side. |
| Roles | `COMPANY_MEMBERSHIP_ROLES` (`owner/admin/operator/viewer/member`), `principalPermissionGrants`, 22 `PERMISSION_KEYS`, `authorizationService.decide()` with typed `AuthorizationAction` / `AuthorizationResource`. | No finance, HR or department permission keys. |
| Isolation | `assertCompanyAccess` + `authorization.decide()` on company routes; `issueReadSqlCondition`. | New corporate routes must repeat this; no automated cross-company test suite for them. |
| AI workforce | `agents` (company-scoped) with `reportsTo` self-FK, `role`, `title`, `metadata`, `adapterType`/`adapterConfig`/`runtimeConfig`, `budgetMonthlyCents`, `spentMonthlyCents`, pause/error state, lifecycle states, heartbeat runs, per-agent `budget_policies`. | No department, no seat registry in the database, no workforce view that joins reporting line + spend + performance. |
| Executive council | `ui/src/lib/fbos.ts` — six seats, matched by `metadata.fbosExecutiveRole` or title; `/:company/executive-office`. | Seat occupancy is only agent metadata resolved on the client; not queryable server-side, no seat registry, no group mandate. |
| Approvals | `approvals` table (`type` is plain `text`, `status`, `payload` JSONB, `decidedByUserId`, `decisionNote`), `approvalComments`, approval work notifications, `/:company/approvals` UI. | `APPROVAL_TYPES` is a 4-value shared enum; no thresholds, no routing rules, no corporate approval categories, no enforcement hook for financial actions. |
| Audit | `activity_log` (companyId, actorType/actorId, action, entityType/entityId, agentId, runId, responsibleUserId, details JSONB) with company+entity indexes; the `/:company/activity` hub (the legacy `/:company/audit` paths redirect there). | Corporate entities are not logged yet because they do not exist. |
| Secrets | `company_secrets` / `company_secret_versions` / bindings, `secret_access_events`; platform secrets arrive via `/run/base44/app.env`. | Nothing to change; corporate routes must not add their own secret store. |
| AI spend | `cost_events`, `provider_billing_snapshots`, `run_usage_receipts`, `billing_invoices`, `billing_invoice_lines`, `budget_reservations`, `budget_policies`, `companies.budgetMonthlyCents`/`spentMonthlyCents`. | This is **provider cost accounting only**. There is no income, expense, budget-vs-actual or cash-flow ledger. |

### 1.3 What does not exist

- **No department anywhere.** `grep -r department packages/db/src` returns 0
  hits. Phase 1 deliberately shipped without it.
- **No employee record.** `company_memberships` is an access relationship
  (a login), not HR data. There is no way to represent a person who works for a
  subsidiary but has no account.
- **No corporate finance ledger.** No chart of accounts, budget, income,
  expense, procurement or cash-flow table.
- **No parent/group entity.** "Future Blessing Ltd is the holding company" is
  expressed today only by comparing `companies.name` to a string
  (`isGroupCompany` in `ui/src/lib/fbos.ts`). That is a UI convention, not a
  data relationship, and it breaks if the company is renamed.
- **No persisted executive seat.** Seat occupancy is inferred from agent title
  or `metadata.fbosExecutiveRole` on the client.

### 1.4 Bootstrap was not reproducible (fixed in S1)

The Phase 1 holding company and founder account were created by hand through the
API, so a recreated environment started empty. S1 adds `pnpm fbos:bootstrap`
(`scripts/fbos-bootstrap.ts`), which recreates the group structure idempotently:
a second run creates nothing. The plan's audit found the volume at 0 companies;
the bootstrap is now the documented way to restore it.

### 1.5 Constraints the plan must respect

- Additive migrations only; preserve existing rows. No renames, no destructive
  alters, no backfilled invented data.
- Every new domain table is company-scoped (AGENTS.md §5.1). The only
  instance-wide data stays the documented exception list.
- Contracts stay synchronised: `packages/db` → `packages/shared` → `server` →
  `ui`.
- New permissions must not lock existing owners/admins out.
- Approval `type` is `text`, so new approval types need no migration — only the
  shared enum, the routes and the UI.
- Files past ~1,000 lines need a stated reason; split new pages by section.

---

## 2. Target architecture

Three layers, each owning its own data:

1. **Group layer (holding company).** Future Blessing Ltd as a real company row
   with `entity_kind = 'holding'`; central executive office staffed by agents in
   that company; group roll-up reads subsidiaries through explicit membership,
   never through a bypass.
2. **Subsidiary layer.** Each subsidiary is an existing `companies` row. Its
   departments, employees, AI workforce, projects, tasks, budgets, approvals and
   audit are company-scoped exactly like today.
3. **Corporate operations layer.** Departments, HR records, corporate finance,
   governance thresholds and reporting — all new, all company-scoped, all
   additive.

The existing agent runtime, task model, approval engine, activity log and
authorization service stay the system of record. Phase 2 adds **no** second
agent runtime, **no** second auth system and **no** second audit log.

### 2.1 Group and subsidiary relationship

Keep `companies` untouched for portability and instead add a 1:1 profile table.

```ts
// packages/db/src/schema/company_profiles.ts
export const companyProfiles = pgTable("company_profiles", {
  companyId: uuid("company_id").primaryKey().references(() => companies.id, { onDelete: "cascade" }),
  entityKind: text("entity_kind").notNull().default("subsidiary"), // 'holding' | 'subsidiary'
  parentCompanyId: uuid("parent_company_id").references(() => companies.id, { onDelete: "restrict" }),
  legalName: text("legal_name"),
  registrationNumber: text("registration_number"),
  country: text("country").default("UG"),
  baseCurrency: text("base_currency").notNull().default("UGX"),
  timezone: text("timezone").notNull().default("Africa/Kampala"),
  fiscalYearStartMonth: integer("fiscal_year_start_month").notNull().default(1),
  createdAt, updatedAt,
}, table => ({
  parentIdx: index("company_profiles_parent_idx").on(table.parentCompanyId),
  kindCheck: check("company_profiles_kind_check", sql`${table.entityKind} in ('holding','subsidiary')`),
  notSelf: check("company_profiles_not_self_parent", sql`${table.parentCompanyId} is null or ${table.parentCompanyId} <> ${table.companyId}`),
  oneHolding: uniqueIndex("company_profiles_one_holding_uq").on(table.entityKind).where(sql`${table.entityKind} = 'holding'`),
}));
```

Why a profile table rather than columns on `companies`:

- `companies` is the contract for company import/export
  (`companyPortability*`), the company switcher and dozens of routes. Adding
  FBOS-only columns there widens that contract for every consumer.
- Corporate metadata (legal name, registration, fiscal year) is a different
  concern from tenancy.
- One holding company is enforced by a partial unique index; `onDelete:
  "restrict"` on the parent prevents deleting a holding company that still has
  subsidiaries.

**Group roll-up rule.** The holding company reads a subsidiary's aggregate only
when the caller has an active membership in that subsidiary. This is the Phase 1
rule and it stays: no cross-company bypass, no "group admin" shortcut. A
holding-company executive who must see group figures gets memberships (or, if
the founder wants true group-wide read, a new audited permission — see §9 open
decision 4).

### 2.2 Departments

```ts
// packages/db/src/schema/departments.ts
export const departments = pgTable("departments", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  parentDepartmentId: uuid("parent_department_id").references((): AnyPgColumn => departments.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  kind: text("kind").notNull().default("operating"), // 'executive' | 'operating' | 'support'
  description: text("description"),
  status: text("status").notNull().default("active"), // 'active' | 'archived'
  leadAgentId: uuid("lead_agent_id").references(() => agents.id, { onDelete: "set null" }),
  leadUserId: text("lead_user_id"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt, updatedAt,
}, table => ({
  companySlugUq: uniqueIndex("departments_company_slug_uq").on(table.companyId, table.slug),
  companyStatusIdx: index("departments_company_status_idx").on(table.companyId, table.status),
  parentIdx: index("departments_parent_idx").on(table.parentDepartmentId),
  kindCheck: ..., // in ('executive','operating','support')
  leadCheck: check("departments_single_lead", sql`${table.leadAgentId} is null or ${table.leadUserId} is null`),
}));

export const departmentMembers = pgTable("department_members", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  departmentId: uuid("department_id").notNull().references(() => departments.id, { onDelete: "cascade" }),
  principalType: text("principal_type").notNull(), // 'agent' | 'user' | 'employee'
  principalId: text("principal_id").notNull(),
  memberRole: text("member_role").notNull().default("member"), // 'member' | 'manager'
  createdAt,
}, table => ({
  memberUq: uniqueIndex("department_members_uq").on(table.departmentId, table.principalType, table.principalId),
  companyPrincipalIdx: index("department_members_company_principal_idx").on(table.companyId, table.principalType, table.principalId),
  principalCheck: check(..., sql`${table.principalType} in ('agent','user','employee')`),
}));
```

Decisions:

- **Membership link table, not a column on `agents`/`issues`/`projects`.** One
  person or agent can belong to a department without altering the core tables
  that portability, checkout and authorization depend on.
- **Projects and tasks are not re-scoped.** A task's department is derived from
  its assignee's department membership (join), which keeps existing board
  behaviour untouched. If per-project department ownership is needed later, it
  is a nullable `department_id` on `projects` in its own migration.
- Department deletion is archival (`status = 'archived'`), never a hard delete,
  so audit history and budget lines keep resolving.

### 2.3 Human workforce

```ts
// packages/db/src/schema/employees.ts
export const employees = pgTable("employees", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  userId: text("user_id"), // optional: not every employee has a login
  fullName: text("full_name").notNull(),
  jobTitle: text("job_title"),
  employmentType: text("employment_type").notNull().default("full_time"),
  status: text("status").notNull().default("active"), // 'active' | 'on_leave' | 'ended'
  reportsToEmployeeId: uuid("reports_to_employee_id").references((): AnyPgColumn => employees.id, { onDelete: "set null" }),
  startedOn: date("started_on"),
  endedOn: date("ended_on"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>(),
  createdAt, updatedAt,
}, table => ({
  companyStatusIdx: index("employees_company_status_idx").on(table.companyId, table.status),
  companyUserUq: uniqueIndex("employees_company_user_uq").on(table.companyId, table.userId).where(sql`${table.userId} is not null`),
}));
```

An employee record is **HR data**; `company_memberships` is **access**. Linking
them with an optional `userId` keeps the two honest: ending employment does not
silently revoke or grant access, and removing access does not erase the
employment record. Both actions are audited separately.

### 2.4 Corporate finance

The existing `accounting.ts` / `finance_events.ts` / `cost_events.ts` tables are
**AI provider cost accounting** and stay exactly as they are. Corporate finance
is a separate set of tables:

```ts
// packages/db/src/schema/corporate_finance.ts
corporateAccounts   // chart of accounts (lite)
  id, companyId, code, name, kind ('asset'|'liability'|'equity'|'income'|'expense'),
  parentAccountId, currency, isActive, createdAt
  unique (companyId, code)

budgets
  id, companyId, departmentId?, fiscalYear, period? ('YYYY-MM' or null for annual),
  name, amountMinor bigint, currency, status ('draft'|'submitted'|'approved'|'active'|'closed'),
  approvedByUserId?, approvedAt?, approvalId?, createdByUserId, createdAt, updatedAt
  check amountMinor >= 0

financialEntries
  id, companyId, entryGroupId uuid, accountId, departmentId?, budgetId?,
  entryKind ('income'|'expense'|'transfer'), direction ('debit'|'credit'),
  amountMinor bigint, currency, occurredOn date, description,
  source ('manual'|'import'|'agent_proposal'), approvalId?,
  createdByUserId?, createdByAgentId?, createdAt
  index (companyId, occurredOn), (companyId, budgetId), (companyId, departmentId)

aiSpendAllocations   // memo rows that mirror provider cost — never income/expense totals
  id, companyId, sourceCostEventId?, period ('YYYY-MM'), amountMinor, currency,
  recordedEntryId? (set only when a human posts the corresponding expense), createdAt
```

Rules that make the finance module honest:

1. **`financialEntries` is the only source of corporate totals.** No figure in
   the UI is computed from `cost_events` except inside the AI-spend panel, where
   it is labelled *AI platform expenditure* and marked *memo*.
2. **AI spend never enters a corporate total automatically.** It appears as a
   memo line. Converting it into a real expense requires a human to post an
   entry (`recordedEntryId`), which is an audited action.
3. **No invented data.** Budgets start in `draft`; nothing is seeded with
   amounts.
4. **Currency.** One base currency per company (`company_profiles.base_currency`,
   default `UGX`). Cross-currency lines are out of scope until an FX table
   exists; the plan does not pretend to do consolidation.
5. **Approval before posting.** An entry above the company's threshold cannot be
   created without an approved `corporate_expense` approval; the service rejects
   it and returns the threshold it hit.

### 2.5 Governance

Reuse `approvals`. Add types to the shared enum (no migration — `type` is
`text`):

| Type | Requested by | Decided by |
| --- | --- | --- |
| `corporate_budget` | department lead / agent proposal | company owner/admin, or founder above threshold |
| `corporate_expense` | any member, or an agent proposal | company owner/admin, or founder above threshold |
| `restricted_action` | agent or operator | company owner/admin |
| `subsidiary_onboarding` | instance admin | founder |

New table for thresholds and restricted actions:

```ts
// packages/db/src/schema/approval_thresholds.ts
approvalThresholds
  id, companyId, scope ('company'|'department'), departmentId?,
  category ('expense'|'budget'|'procurement'),
  amountMinor bigint, currency,
  approverRole ('admin'|'owner'|'founder'), requiresFounder boolean,
  isActive, createdByUserId, createdAt, updatedAt

restrictedActions
  id, companyId, actionKey (e.g. 'finance:post_entry', 'payroll:run', 'agent:raise_budget'),
  requiresApproval boolean, approverRole, isActive, createdAt, updatedAt
  unique (companyId, actionKey)
```

Enforcement lives in one service, `corporateGovernance`, called by every
corporate mutating route before the write:

```ts
assertActionAllowed({ companyId, actionKey, actor, amountMinor? })
  → { allowed: true } | { allowed: false, reason: 'threshold'|'restricted'|'forbidden', approvalId? }
```

Agents reach these actions only through existing tool-access governance and
approval creation; they never write `financialEntries` directly.

### 2.6 Permissions

Add to `PERMISSION_KEYS` (shared constant) and map in
`authorization.ts` (`permissionForAction`):

| Key | Covers |
| --- | --- |
| `departments:read` | list/read departments and members |
| `departments:manage` | create/update/archive departments, assign members |
| `workforce:read` | employees and workforce views |
| `workforce:manage` | employee records |
| `finance:read` | accounts, budgets, entries, reports |
| `finance:manage` | create budgets/entries (subject to thresholds) |
| `finance:approve` | decide corporate approvals |
| `corporate:admin` | thresholds, restricted actions, group profile |

Default grants must be extended for existing `owner`/`admin` roles in the same
migration path (`ensureHumanRoleDefaultGrants`), otherwise the first deploy
locks the founder out of the new pages.

### 2.7 API surface

New route modules, each following `rules/api-route-expectations.mdc`
(company access check → authorization decision → activity log → typed errors):

| Module | Path | Notes |
| --- | --- | --- |
| `routes/departments.ts` | `/api/companies/:companyId/departments` | CRUD + members |
| `routes/workforce.ts` | `/api/companies/:companyId/employees` | CRUD, no auth side effects |
| `routes/corporate-finance.ts` | `/api/companies/:companyId/finance/...` | accounts, budgets, entries, reports |
| `routes/corporate-governance.ts` | `/api/companies/:companyId/governance/...` | thresholds, restricted actions |
| `routes/group.ts` | `/api/group/overview` | holding company roll-up; returns only companies the caller can access, with a per-company `unavailable` marker |

### 2.8 UI

| Surface | Route | Reuses |
| --- | --- | --- |
| Group Command Centre | `/:company/command-centre` | existing page; add subsidiary roll-up from `/api/group/overview`, keep per-panel availability states |
| Central Executive Office | `/:company/executive-office` | existing page; seat occupancy persists in `agents.metadata.fbosExecutiveRole` plus the Executive Office department lead, validated server-side; group mandate added |
| Companies | `/companies` | group tree: holding company → subsidiaries, entity kind badge |
| Departments | `/:company/departments`, `/:company/departments/:departmentId` | new; list + detail with members, lead, linked projects, budget |
| Human Workforce | `/:company/workforce` | new; employee list + detail |
| AI Workforce | `/:company/agents` | existing; add department, reporting line, individual spend limit and performance from real runs |
| Corporate Finance | `/:company/finance` | new; budgets, entries, AI-spend memo, reports |
| Approval Centre | `/:company/approvals` | existing; add corporate type filters and threshold context |
| Reporting | `/:company/reports` | new; derived from real rows only |

Every new page uses `FbosPageHeader`, the FBOS token tier and the
`data-availability` helpers, and states an explicit empty/unavailable state.

---

## 3. Migration strategy

1. **S1 creates tables only.** One generated migration per table group
   (`company_profiles`, `departments` + `department_members`, `employees`,
   `corporate_finance`, `approval_thresholds` + `restricted_actions`), in that
   order to satisfy foreign keys.
2. **No data backfill.** Existing companies get a profile row lazily (created on
   first read/write by the service, `entity_kind = 'subsidiary'`), so no
   migration guesses which company is the holding company. The bootstrap script
   marks Future Blessing Ltd explicitly.
3. **No changes to existing columns.** If a nullable column is needed later
   (`projects.department_id`), it ships in its own migration.
4. **Portability check.** `packages/db` exports and the company export/import
   selection must be reviewed for every new table: either the table is exported
   (and imported) or it is explicitly excluded with a comment. A new
   company-scoped table that is silently omitted produces broken imports.
5. **Deletion check.** Company deletion must not fail on the new foreign keys;
   `company_profiles` cascades, `employees`/`departments` cascade, and
   `financialEntries` keeps `onDelete: cascade` only if the product accepts that
   finance history disappears with the company — otherwise `restrict` and an
   explicit archive path.
6. **Snapshot rule.** Keep the five newest Drizzle snapshots
   (`rules/database-migration-snapshots.mdc`); never delete migration files.

---

## 4. Staged implementation plan

Each stage is independently shippable and testable. Later stages do not start
until the earlier one passes its checks.

### S0 — Audit and plan (this document)

- [x] Audit current implementation.
- [x] Identify schema changes, dependencies and constraints.
- [x] Record open decisions for the founder (§9).

### S1 — Schema foundations and bootstrap (implemented)

Deliverables:

- [x] `company_profiles`, `departments`, `department_members`, `employees`
  tables (`migration 0505`) + shared constants and the group definition in
  `packages/shared/src/fbos-corporate.ts`.
- [x] Profile rows are ensured lazily by the bootstrap instead of a separate
  `ensureCompanyProfile` helper: a company without a profile is treated as a
  plain subsidiary until the bootstrap runs.
- [x] Idempotent bootstrap command (`pnpm fbos:bootstrap`): ensures the holding
  company, the four subsidiaries (empty, no invented data), the six executive
  seats as **paused** agents with `metadata.fbosExecutiveRole`, the seeded
  departments per company, and founder membership + `instance_admin`. Re-runnable
  without duplicating rows; `--dry-run` prints the plan.
- [x] Unit tests for slug/uniqueness/idempotency planning
  (`packages/shared/src/fbos-corporate.test.ts`).

Exit criteria: migrations apply on a fresh database and on the current volume;
bootstrap runs twice with the same result; `pnpm -r typecheck` passes.

### S2 — Departments, workforce and group structure

Deliverables:

- Department and employee routes with `assertCompanyAccess` + new permission
  keys + activity log; default role grants extended.
- Cross-company isolation tests (company A cannot read or mutate company B's
  departments/employees), including the agent actor path.
- Departments and Workforce UI; Companies page group tree; Command Centre
  subsidiary roll-up with per-company availability markers.

Exit criteria: isolation tests pass; a department and an employee can be created,
edited and archived through the UI; holding company cannot read a subsidiary
without membership (test proves the denial).

### S3 — Governance

Deliverables:

- New approval types in `APPROVAL_TYPES`, threshold and restricted-action tables
  and routes, `corporateGovernance.assertActionAllowed`.
- Approval Centre filters and threshold context; founder escalation path.
- Tests: an expense above threshold without approval is rejected; an approval
  decision releases it; a restricted action by an agent raises an approval
  instead of executing.

Exit criteria: no corporate write path bypasses the governance service (enforced
by test, not by review).

### S4 — Corporate finance

Deliverables:

- Accounts, budgets, entries, AI-spend memo, derived reports.
- UI clearly separates *Corporate finance* from *AI platform expenditure*, with
  the memo caveat stated on the page.
- Tests: totals only from `financialEntries`; AI spend never enters a corporate
  total; budget vs actual reconciles; currency formatting in UGX.

Exit criteria: an empty ledger renders explicit empty states (no zeros that look
like real figures); a posted entry appears in the report and in the audit log.

### S5 — AI workforce management

Deliverables:

- Department assignment, reporting lines (existing `agents.reportsTo`),
  individual spend limits surfaced (existing `budgetMonthlyCents` /
  `budget_policies`), performance from real runs and tasks only.
- Executive seat registry persisted and validated; Executive Office reads it.
- Tests: seat uniqueness, reporting cycle rejection, spend limit surfaced from
  the real budget service.

Exit criteria: every AI workforce figure traces to an existing table.

### S6 — Hardening

- Permission matrix test suite (human and agent actors, every corporate route).
- Audit coverage test: every corporate mutation writes `activity_log`.
- Backup/restore drill documented and executed once (see §6).
- Mobile responsive pass on every new page.
- Docs: `doc/FBOS.md` updated with what is actually operational.

---

## 5. Testing and verification per stage

| Check | Command | When |
| --- | --- | --- |
| Affected tests | `pnpm verify` | every stage; exit 2 means broader coverage is needed |
| Full typecheck | `pnpm -r typecheck` (or `node scripts/typecheck-low-memory.mjs`) | S1, S4 |
| Migration checks | `pnpm --filter @paperclipai/db run check:migrations` | every schema change |
| Browser acceptance | `pnpm test:e2e` | only when a stage changes routing or a critical flow |
| Manual preview | sign in, open each changed route, exercise the write path | every UI stage |

Known limitation: permission tests that require a non-root runner cannot run
inside the current container. They must run in CI; this is recorded as a gap, not
as a pass.

---

## 6. Security, secrets and backup

- **Isolation**: every corporate route calls `assertCompanyAccess` and
  `authorization.decide()`. The group overview returns only accessible companies.
- **RBAC**: new permission keys with default grants for owner/admin; agent actors
  go through the same authorization service.
- **Approval enforcement**: server-side only, in one service; the UI is never the
  gate.
- **Audit**: every corporate mutation writes `activity_log` with `entityType`
  naming the corporate entity.
- **Secrets**: no new secret store. Corporate integrations use
  `company_secrets`; deployment secrets stay in `/run/base44/app.env`.
- **Backup/recovery**: `pg_dump` of the `paperclip-db` volume plus the
  `paperclip-home` volume (instance keys), with a documented restore procedure
  in the environment repository's `DEPLOYMENT.md`. Phase 2 adds tables only, so
  the existing dump/restore covers them; the drill in S6 proves it.
- **Deployment mode**: the preview is `local_trusted` (implicit admin). Corporate
  finance and HR must not be exposed until `PAPERCLIP_DEPLOYMENT_MODE=authenticated`
  with a stable `BETTER_AUTH_SECRET` and HTTPS.

---

## 7. Explicit non-goals for Phase 2

- No second agent runtime, no second auth system, no second audit log.
- No payroll, tax filing, banking integration or statutory reporting.
- No multi-currency consolidation or FX revaluation.
- No automatic agent execution of financial actions.
- No seeded financial or operational figures.
- No cross-company data bypass for "convenience".

---

## 8. Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| New permission keys lock out existing owners | Founder cannot open the new pages | Default grants extended in the same change; covered by test |
| Portability export omits new tables | Imported company loses departments/finance | Explicit inclusion/exclusion decision per table in S1 |
| Company deletion blocked by finance FKs | Admin cannot remove a company | Decide cascade vs archive per table before writing the migration |
| Finance module misread as full accounting | False financial statements | Memo labelling, separate navigation, no AI spend in totals |
| Bootstrap run against a populated database | Duplicate subsidiaries | Idempotent by unique key (slug/prefix), dry-run flag, test |
| Permission tests skipped in the container | Isolation regressions ship | CI required for the matrix; gap reported, never claimed as passing |
| Large new pages | Review and render cost | Split by section; follow `rules/ui-render-cost.mdc` |

---

## 9. Open decisions for the founder

1. **Subsidiary issue prefixes.** Proposed `FUT` (holding), `BFH`, `PMU`, `BPY`,
   `FBC`. Prefixes are unique per instance and hard to change later.
2. **Approval thresholds.** Proposed starting values, all editable in the UI:
   expenses above UGX 500,000 require an admin; above UGX 5,000,000 require the
   founder. No value is hardcoded in code.
3. **Department taxonomy per subsidiary.** Proposed starting set for each
   subsidiary: Operations, Finance, Technology, Marketing, People. The holding
   company gets a single Executive Office department. Empty of members until
   assigned.
4. **Group-wide read access.** Today a central executive sees a subsidiary only
   with a membership there. Should the founder's office get an explicit,
   audited group-wide *read-only* permission, or continue with per-subsidiary
   memberships?
5. **Employees without logins.** Confirm that HR records exist independently of
   user accounts (recommended) before S1 ships the `employees` table.

S1 resolves 1, 3 and 5: prefixes `FUT`/`BFH`/`PMU`/`BPY`/`FBC` and the
Operations/Finance/Technology/Marketing/People taxonomy are implemented, and
`employees.user_id` is optional. Decisions 2 (thresholds) and 4 (group-wide
read) are still open for S3 and S2 respectively.


---

## 10. Stage S2 implementation (2026-12-05)

### What shipped

| Area | Implementation |
| --- | --- |
| Company hierarchy | `company_profiles` keeps `companies` as the tenancy boundary. The server validates that a subsidiary's parent is the holding company and that no company is its own parent; a database trigger repeats the rule and rejects cycles. |
| Departments | Company-scoped directory with kind, status, description, parent department, HR manager, AI lead and members (`employee`, `agent`, `user`). Composite foreign keys keep parents, members and managers inside the same company. |
| Human workforce | Employee records with employee number, title, department, employment type/status, manager, dates, work contact and an optional linked login. Employment types are full-time, part-time, contract and intern; statuses are active, on leave and ended. Ending employment keeps the record and never changes access. |
| Organisational chart | Generated from live company, department, employee and agent rows, with expand/collapse, human/AI distinction and per-company boundaries; a group view is available where access allows. |
| Group-wide read | `group:read` is an explicit grant on the holding company. It is read-only, only reaches subsidiaries whose profile names that holding company, never grants writes, and writes `group.access.read` to the target company's activity log on every cross-company read. |
| Bootstrap security | `resolveFbosFounder` fails closed in `authenticated` mode without an existing explicit founder, refuses `local-board`, and never auto-grants `instance_admin` outside `local_trusted`. Privilege grants are idempotent and audited. |
| Migration | `0506_grey_songbird.sql`: employee department/contact/number columns, department manager, composite same-company foreign keys, unique employee number per company, ended-date check, and hierarchy/cycle triggers. Declared `requires_staging` for a maintenance deploy. |

### Permissions added

`company_profile:read`, `company_profile:manage`, `departments:read`,
`departments:manage`, `workforce:read`, `workforce:manage`, `group:read`.

Owner and administrator roles receive read+manage; operator and viewer receive
structural read only; `group:read` is never a role default.

### API

`GET/PUT /companies/:companyId/profile`, `GET /companies/:companyId/fbos-capabilities`,
`GET /fbos/company-structure`, department CRUD + members, org chart
(`/companies/:companyId/org-chart`, `/group/org-chart`), employee CRUD + export,
and holding-company group-read grants.

### Next stages

- **S3 — Corporate governance.** Configurable approval types and thresholds,
  restricted actions, founder escalation and server-side enforcement. The
  proposed starting thresholds (company administrator above UGX 500,000;
  founder above UGX 5,000,000) remain configurable data, never constants.
- **S4 — Corporate finance.** Chart of accounts, budgets, income/expense entries,
  cash-flow reporting, procurement and approval-controlled posting. AI provider
  expenditure stays in its own AI-usage ledger and only becomes a corporate
  entry through a recorded human-authorised transaction.
