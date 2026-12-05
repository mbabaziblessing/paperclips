# FBOS — Future Business Operating System

FBOS is the corporate operating platform of **Future Blessing Ltd**, built on the
open-source [Paperclip](https://github.com/paperclipai/paperclip) control plane.
This document records the transformation: what the base repository provides,
what FBOS adds, and what is deliberately still missing.

**Tagline:** Intelligence. Automation. Enterprise Control.
**Defaults:** currency `UGX`, timezone `Africa/Kampala` (product defaults; agent
spend is still reported in the currency the model provider bills in).

## Phase 0 — repository assessment

| Area | Finding |
| --- | --- |
| Stack | pnpm monorepo (Node ≥ 24.11). Express + TypeScript API (`server/`), React + Vite UI (`ui/`), Drizzle + PostgreSQL (`packages/db/`), shared contracts in `packages/shared/`. |
| Dev runtime | One process: the API serves the UI through Vite dev middleware on port 3100. Embedded PostgreSQL is used when `DATABASE_URL` is unset. |
| Tenancy | Every domain record is company-scoped. `companies` is the tenancy boundary; membership roles are `owner / admin / operator / viewer`, plus per-principal permission grants. |
| Auth | Better Auth session (email/password, invites, board claim). Route-level authorization lives in `server/src/routes/*` and `server/src/services/access.ts`. |
| Work model | Tasks ("issues") with single assignee (human or agent), atomic checkout, projects, goals, routines, cases. |
| Agent runtime | Adapters (Claude, Codex, Cursor, custom HTTP, etc.), heartbeat runs, run transcripts, per-agent budgets and pause/hard-stop controls. |
| Governance | Approval records, budget policies and incidents, activity log, agent action audit. |
| Existing UI | Company-scoped board: dashboard, tasks, projects, agents, approvals, activity/audit, costs, settings, integrations ("Connectors"). |
| Risks | Paperclip vocabulary (agents as workers, "issues" as tasks) differs from corporate vocabulary; no department entity; no corporate finance ledger (only agent spend); brand is not FBOS. |

**Decision:** FBOS is a corporate layer over the existing model, not a rewrite.
Companies are subsidiaries; existing tasks/projects/approvals/audit stay the
system of record. No second auth system, database or agent runtime is added.

## Phase 1 — FBOS foundation (implemented)

- **Identity**: FBOS wordmark and lockup, product title/metadata, sign-in copy,
  About page with parent company, defaults, security posture and MIT attribution.
- **Design tokens**: an FBOS tier in `ui/src/index.css` (navy foundation,
  electric-blue accent, gold reserved for executive elements), mapped into
  Tailwind via `@theme inline`.
- **Shell**: the sidebar leads with an FBOS group — Command Centre, Executive
  Office, Companies, Approvals, AI Usage & Costs, About FBOS — and the
  organisation group is relabelled to FBOS vocabulary (AI Workforce,
  Integrations, Audit Logs). Both the streamlined and classic sidebars are
  covered. The former "Finance" label was misleading: that page is AI platform
  and agent expenditure, not corporate accounting.
- **Home**: the company home redirects to the Command Centre.
- **CEO Command Centre** (`/:company/command-centre`): group KPIs (companies,
  active projects, open/completed tasks, active AI agents, people, pending
  approvals, monthly AI spend vs budget), subsidiary performance table, pending
  decisions, attention counters, run-activity chart, task distribution,
  budget-vs-spend bars and the recorded activity feed. Every figure comes from
  the platform API; empty states are explicit, and each panel tracks its own
  loading, error and partial-data state so a failed request is never shown as
  a real zero. Spend is labelled AI platform expenditure, not corporate finance.
- **AI Executive Council** (`/:company/executive-office`): the six executive
  seats, each matched to a real agent (by `metadata.fbosExecutiveRole` or title)
  or shown as *Configuration required*. Assigning work creates a real task
  assigned to that agent; nothing is simulated. Governance is stated plainly:
  executives propose, humans decide high-impact actions.

### Data model changes

None. Phase 1 uses existing tables. Departments, corporate finance records and
reports are Phase 2/4 work and will need their own schema and migrations.

### Permissions and central executive ownership

No new role system and no cross-company bypass. The model distinguishes:

- **Central Group Executive Office** — the holding company, Future Blessing Ltd.
  Its members are the central executives. The Executive Council is a
  configuration layer over agents in that company.
- **Subsidiary AI teams** — agents are rows with a `companyId` and a company
  membership; they only run inside their own company. They are never moved
  between companies to "share" them.

A central executive coordinates a subsidiary only through an **active membership
in that subsidiary**, granted from Company settings → Members (or by an instance
administrator through the existing `setUserCompanyAccess` service). Every route
calls `assertCompanyAccess` / `authorization.decide`, so that membership is
checked server-side on each request and mutations are written to the activity
log. The Executive Office page states this explicitly and shows which companies
the signed-in executive can access; it does not attempt to read companies the
API would deny. If group-wide read-only visibility is needed later, it should be
added as an explicit, audited permission in the authorization service — not by
weakening `assertCompanyAccess`.

### Command Centre data reliability

Every panel tracks its own request state. A source that did not answer renders
“—” with an explicit *unavailable* note, never a fabricated zero. When only some
companies answered, the page says so (partial indicator), and a **Retry failed**
action refetches the failed queries. Spend figures are labelled **AI platform
spend** everywhere so they are not mistaken for corporate accounting.

### Corporate Finance (designed, not implemented)

The `/costs` page stays the AI usage and cost ledger. A future Corporate Finance
module needs its own schema and workflows; nothing below is operational yet:

- **Entities**: `corporate_budgets`, `subsidiary_budgets`, `income_records`,
  `expense_records`, `cash_flow_entries`, `procurement_requests`,
  `financial_approvals`, `financial_reports` — all company-scoped, with the
  holding company owning group-level budgets and consolidations.
- **Workflow**: budget → commitment → expense → approval → report. Financial
  approvals reuse the existing approval records rather than a second engine.
- **Currency**: UGX by default (`FBOS_DEFAULT_CURRENCY`), with explicit FX
  records for any foreign-currency line.
- **Guardrail**: until these tables, routes and tests exist, the UI must not
  present any corporate income, expense, cash-flow or procurement figure.

## Phase 2 — Corporate structure foundations (S1, implemented)

The first Phase 2 stage adds the group as data rather than a name comparison:

- **`company_profiles`** — one row per company with `entity_kind`
  (`holding` | `subsidiary`), `parent_company_id`, legal name and UGX fiscal
  defaults. A partial unique index allows exactly one holding company.
- **`departments` / `department_members`** — company-scoped organisation
  structure. Membership is a link table (`agent` | `user` | `employee`), so
  agents and people join a department without changing the core tables.
- **`employees`** — HR records kept separate from `company_memberships`, which
  remains the access relationship. An employee may have no login.
- **Shared contracts** — `packages/shared/src/fbos-corporate.ts` defines the
  group (Future Blessing Ltd plus Bless Fashion House, PearlMart Uganda,
  BlessPay and Future Blessing Cloud), the executive seats and the department
  seeds. The UI re-exports the same council definition instead of keeping a
  second copy.
- **Idempotent bootstrap** — `pnpm fbos:bootstrap` creates the holding company,
  the four subsidiaries, each company's departments, the six central executive
  seats as **paused** agents (`metadata.fbosExecutiveRole`), and the founder's
  `owner` membership plus `instance_admin`. `--dry-run` prints the plan;
  `--founder <userId>` targets a real account. A second run creates nothing.

Still not implemented: department/employee routes and UI, corporate finance,
approval thresholds and restricted actions, and the persisted executive-seat
registry. AI spend remains AI platform expenditure, never corporate finance.

## Phase 1 — foundation and checks (implemented)

- **Dev stack in this repository**: `docker-compose.base44.yml` runs PostgreSQL 17
  and the app from the cloned source (`node:24-trixie-slim`, source bind-mounted,
  `pnpm install` then `pnpm --filter @paperclipai/server dev` with the Vite dev
  middleware). The app server only binds loopback in `local_trusted` mode, so
  `.base44/nginx.conf` publishes it on `0.0.0.0:3000` for the preview proxy.
  Placeholders live in `.env.base44-defaults`; platform secrets from
  `/run/base44/app.env` are loaded last and win.
- **Typecheck memory**: the server typecheck is layered
  (`server/scripts/typecheck-layers.mjs`). On a small sandbox run
  `pnpm typecheck:low-memory` (one package at a time, one checker thread, ~3.8 GiB
  peak) instead of `pnpm -r typecheck`. Recorded in
  `doc/test-infrastructure.md` and used by CI.
- **CI**: `.github/workflows/fbos-ci.yml` runs typecheck, the Vitest suite against
  a PostgreSQL 17 service, and the build on every pull request. It is
  self-contained; it does not call the upstream `paperclipai/paperclip` reusable
  workflows, which do not exist in this fork.
- **Telemetry off by default**: `telemetryEnabled` defaults to `false`. Opt in
  with `PAPERCLIP_TELEMETRY_ENABLED=true`; `PAPERCLIP_TELEMETRY_DISABLED=1`,
  `DO_NOT_TRACK=1` and CI still force it off. The Base44 compose sets the disable
  flag explicitly.
- **Branding audit**: [`FBOS-BRANDING-AUDIT.md`](FBOS-BRANDING-AUDIT.md) lists the
  remaining Paperclip names, links, assets and outbound calls. The PWA manifest
  was still "Paperclip" and now says FBOS.
- **Codex review of PR #4**: three P2 findings fixed in
  `server/src/routes/fbos-organisation.ts` — the company-structure endpoint now
  checks access per company (and returns nothing to agents), group-wide reads
  through it are audited, and the org chart redacts employee status and
  employment type for readers without `workforce:read`. Covered by
  `server/src/services/fbos-organisation-postgres.test.ts`.

## Roadmap

Phase 2 is specified in
[`doc/plans/2026-12-04-fbos-phase-2-enterprise-architecture.md`](plans/2026-12-04-fbos-phase-2-enterprise-architecture.md):
an audit of this implementation, the data and permission architecture it needs
(company profiles, departments, employees, corporate finance, approval
thresholds), and a staged order of work. Stages S1 (schema and bootstrap)
and S2 (corporate organisation, human workforce, group access and security) are
implemented; S3–S6 are not.

| Phase | Scope |
| --- | --- |
| 2 | Departments, human workforce records, company reporting, approval routing, audit views per company. S1 schema/bootstrap and S2 organisation/workforce/group-read are implemented. |
| 3 | Executive briefings, multi-agent coordination, recommendation review, AI governance controls. |
| 4 | Corporate budgets, income/expense records, budget approvals, BI reports (UGX). |
| 5 | Integrations, notification channels, scheduled reports, automation. |
| 6 | Security and permission testing, performance review, backups, deployment, acceptance. |

## Operating the preview

The app needs Node ≥ 24.11 and runs from source:

```sh
pnpm install
pnpm dev            # API + UI at http://localhost:3100
```

The Base44 preview maps host port 3000 to the development server through a
same-container nginx. It runs in `local_trusted` mode: the local process
boundary grants an implicit board identity, so **the preview is a development
environment, not a production deployment**. Do not expose it publicly.

The Base44 compose stack (`docker-compose.base44.yml`) keeps PostgreSQL data in
the `paperclip-db` volume and Paperclip instance state (including generated
keys) in the `paperclip-home` volume, and receives durable secrets from
`/run/base44/app.env`. The app server binds loopback only in `local_trusted`
mode, so `.base44/nginx.conf` forwards host port 3000 to it. Backups are written
under `PAPERCLIP_HOME`; the production build and deployment procedure is Phase 3
work and does not exist yet.

## Security posture

- Passwords are hashed by Better Auth; no password, API key or session secret is
  shipped to the browser or committed to this repository.
- The preview's session and tool-action signing secrets come from the platform
  secret store, so they survive restarts. Development placeholders must be
  replaced before any authenticated deployment.
- Company data is isolated by `assertCompanyAccess` and the authorization
  service. The Command Centre only queries companies the caller can access.
- Mutating routes write to the activity log; high-impact agent actions raise
  approvals instead of executing directly.
- FBOS S2 adds `company_profile:*`, `departments:*`, `workforce:*` and
  `group:read` permissions. Ordinary members can read the organisation
  structure but not HR records; agents are denied the S2 surfaces outright.
  `group:read` is explicit, read-only, limited to holding-company owners and
  administrators, and every cross-company read is written to the target
  company's activity log.
- The FBOS bootstrap requires an explicit, existing founder in
  `authenticated` deployments and never grants `instance_admin` there. Only the
  development-only `local_trusted` mode may fall back to `local-board`.
- `local_trusted` mode is development-only. A production deployment must set
  `PAPERCLIP_DEPLOYMENT_MODE=authenticated`, a stable `BETTER_AUTH_SECRET`, and
  HTTPS, and must not reuse preview credentials.
- The preview's board identity is the implicit local board, which is an instance
  administrator. It exists only in `local_trusted` mode. Production
  administrators are real accounts granted `instance_admin` through the existing
  `instanceUserRoles` table (`promoteInstanceAdmin`), never a shared preview
  login.

## Attribution

FBOS is built on Paperclip (MIT). The Paperclip name and brand remain the
property of their respective owners; the licence notice is kept in the About
page and in `LICENSE`.
