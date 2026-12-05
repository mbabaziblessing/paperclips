# Multi-tenancy (Stage 1)

FBOS used to assume one group: a single holding company with subsidiaries, seeded
into every database. That assumption is gone. A company is now a **workspace**:
any business signs up, gets its own company, and is isolated from every other
customer's companies. The holding-company group survives as an optional feature
for customers who run several businesses.

The code and its tests are the source of truth; this document records the rules
and the operational notes that the code cannot state.

## Tenancy model

| Concept | Where it lives |
| --- | --- |
| A workspace | one row in `companies` (the tenancy boundary) |
| Who belongs to it | `company_memberships` (`principal_type = 'user'`, `membership_role` owner/admin/member/…) |
| What kind of business it is | `company_profiles.business_type` (`landlord`, `shop`, `school`, `motor_dealer`, `other`) |
| Its place in a group | `company_profiles.entity_kind` + `parent_company_id` |
| Instance-wide administration | `instance_user_roles` — separate from company ownership |

`company_profiles.entity_kind` is one of:

- `standalone` — the default. A single business that belongs to no group.
- `holding` — the root of an optional group. May have subsidiaries; has no parent.
- `subsidiary` — belongs to exactly one holding company.

A group is therefore **one holding company plus its direct subsidiaries**. Every
tenant group has its own holding; there is no global "the holding company" to
look up. Code that needs a group asks about a company (`groupRootCompanyId`) and
the answer is scoped to that company's own group.

## Cross-tenant safety

A parent link is only accepted between companies that share an **active owner**.

- Enforced in the database by the `fbos_company_profile_parent_guard` trigger
  (migration `0507`). A direct SQL insert or update that would attach one
  customer's company to another customer's holding is rejected with
  `a parent link requires the same active owner on both companies`.
- Enforced again in the service (`updateCompanyProfile`) so the API answers with a
  readable `403` before the write is attempted.
- `group:read` grants live on the group's holding company and are resolved from
  the *target company's* parent link, so a grant in one group can never reach
  another group's companies.

The "explicit acceptance from the other side" variant (an invitation the target
tenant accepts) is not built yet. Until it is, the shared-owner rule is the only
way to form a group, and it is the safe default.

Tests: `server/src/services/fbos-tenancy-postgres.test.ts` covers the database
guard, the service guard, and the group-read isolation between two tenants.

## Issue prefixes

`companies.issue_prefix` stays **globally unique**: the board addresses a company
as `/{prefix}/...`, and two companies sharing a prefix would make those URLs
ambiguous. `POST /api/workspaces` therefore derives a prefix from the business
name and resolves collisions the way the rest of the app does (`SHO`, `SHO2`,
`SHO3`, …). A rename keeps its allocated suffix unless the new name derives a
different base.

## Self-serve workspace creation

`POST /api/workspaces` is the public sign-up path. It is deliberately **not**
`POST /companies`, which stays instance-admin only.

- Requires a signed-in person (board session); refuses an anonymous caller.
- Writes the company, its `standalone` profile, the owner membership and the
  activity record in **one transaction**, so a failure never leaves a company
  without an owner. Environment provisioning runs after the commit and is
  idempotent.
- Refuses a Cloud-managed instance, where company creation belongs to Cloud.
- Limits: at most `MAX_WORKSPACES_PER_USER` (5) workspaces per person, and 5
  creations per minute. Companies the bootstrap created do not count against the
  limit — the seeded group is one inherited tenant, not five sign-ups.
- The request cannot choose a parent company, an entity kind, or a permission
  grant.

The UI reaches it from the empty home screen ("Create your workspace") and after
sign-up on an authenticated instance. The page is dismissible ("Skip for now")
and resumable: the empty home screen is the way back in.

## Bootstrap

`pnpm fbos:bootstrap` seeds the Future Blessing group. On a multi-tenant database
that group is just one tenant.

- Companies the bootstrap created carry `company_profiles.bootstrap_key`. Matching
  is **by that marker only** — never by name. A customer company that happens to be
  called "Future Blessing Ltd" is left alone.
- A company holding a seeded issue prefix without the marker is a hard conflict:
  the bootstrap stops rather than adopting or renaming it.
- Databases created before `0507` have no markers. `0507` backfills them once for
  the exact seeded name **and** prefix pair, exactly one candidate each. The
  function `fbos_backfill_bootstrap_keys()` stays available so a staging database
  restored from an older dump can be marked the same way; it is idempotent and
  returns how many rows it marked.
- Instance administration is granted only in `local_trusted` mode, or in an
  authenticated deployment with the explicit
  `--founder <userId> --grant-instance-admin` flags.

## Migration 0507 — staging requirement and rollback

`0507_busy_red_hulk.sql` removes the one-holding-company rule, adds the
cross-tenant guard, `business_type` and `bootstrap_key`.

**It is a maintenance deploy.** The file carries the repository's
`-- paperclip:migration-compat requires_staging:` header for that reason: the
previous release can still write rows the new constraints reject (a second
holding company, a profile whose kind/parent combination is now invalid), and the
trigger replacement changes behaviour that release depends on. Ship it in a
window with writes stopped, and take a verified backup first.

**Rollback.** The schema change is not cleanly reversible once a database holds
more than one holding company or any `standalone` profile:

1. Preferred: restore the pre-deploy backup.
2. Targeted rollback, only while the database still has exactly one holding
   company and no `standalone` profile rows:
   - restore the `fbos_company_profile_parent_guard` function from
     `0506_grey_songbird.sql`;
   - `DROP INDEX company_profiles_bootstrap_key_uq;`
   - `ALTER TABLE company_profiles DROP COLUMN bootstrap_key, DROP COLUMN business_type;`
   - re-add `company_profiles_one_holding_uq` and the two-value kind check;
   - `ALTER TABLE company_profiles ALTER COLUMN entity_kind SET DEFAULT 'subsidiary';`
   - delete the `0507` row from `drizzle.__drizzle_migrations` only if the
     migration will be re-applied.

Verification after deploy: the seeded group must still work — five companies,
the holding's org chart, and the founder's memberships. That is asserted in
`fbos-tenancy-postgres.test.ts` ("bootstrap keeps the seeded group working").

## Sign-up, sessions and consent

- **Accounts** are email + password. Sign-up asks for the business workspace in a
  second step, so an account can exist before it owns a company.
- **Consent.** The sign-up form links to placeholder terms and privacy documents
  and requires the checkbox. The server stores `user.terms_version`,
  `user.privacy_version` and `user.terms_accepted_at`; in an authenticated
  deployment it refuses a sign-up that carries no versions. The acceptance time
  is set server-side, so a client cannot backdate it.
- **Sessions** expire after 7 days and are extended at most once a day
  (`session.expiresIn` / `updateAge` in `server/src/auth/better-auth.ts`).
- **Lockout.** Better Auth rate-limits requests per IP. On top of that,
  `server/src/auth/login-lockout.ts` locks one email address for 15 minutes
  after 5 failed sign-ins in a 15-minute window and answers `429` with
  `Retry-After`. The state is process-local; a multi-instance deployment needs a
  shared store.
- **Password reset.** `request-password-reset` is always reported to the person
  as "if an account exists, a link is on its way" — the UI and the client never
  reveal whether the address is registered. Reset tokens are single-use and
  expire. `POST /reset-password` on the UI side is `/reset-password?token=…`.
- **Sign-up conflicts** are reported as a generic failure, not as "this email
  already exists".

## Audit log

`activity_log` is company-scoped, and every owner can read only their own
company's rows. Stage 1 records workspace creation, invite creation/revocation,
member role and status changes, and group grants. A sign-up that owns no company
yet is recorded by the `user` row itself (`created_at`, plus the consent columns
above); there is no cross-tenant instance log in Stage 1.

## Launch requirements (not done)

- **Email verification and password reset are stubbed.** There is no transactional
  email provider. `sendStubbedAuthEmail` logs the attempt and drops it; nothing is
  sent. In an authenticated deployment email verification is required by default
  (`PAPERCLIP_AUTH_REQUIRE_EMAIL_VERIFICATION`; set it to `false` only for local
  authenticated-mode testing), so **a real sender must be wired up before launch**,
  together with password reset delivery.
- Group formation currently requires a shared owner; an invitation flow for the
  other tenant to accept a link is not built.
