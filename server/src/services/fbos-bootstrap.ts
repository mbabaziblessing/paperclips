import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agents,
  authUsers,
  companies,
  companyMemberships,
  companyProfiles,
  departmentMembers,
  departments,
  instanceUserRoles,
} from "@paperclipai/db";
import {
  FBOS_EXECUTIVE_COUNCIL,
  departmentSlug,
  planGroupCompanies,
  type FbosGroupCompanyDefinition,
} from "@paperclipai/shared";
import { logActivity } from "./activity-log.js";
import { environmentService } from "./environments.js";

const BOOTSTRAP_ACTOR = { actorType: "system" as const, actorId: "fbos-bootstrap" };

export type FbosDeploymentMode = "local_trusted" | "authenticated";

export interface FbosBootstrapOptions {
  /**
   * The founder's login. Required in an authenticated deployment; only the
   * development-only local_trusted mode may fall back to `local-board`.
   */
  founderUserId?: string;
  /** The deployment the bootstrap is running against. Defaults to authenticated. */
  deploymentMode?: FbosDeploymentMode;
  /** Report the plan without writing anything. */
  dryRun?: boolean;
  /**
   * Grant the founder instance administration. In an authenticated deployment
   * this must be asked for explicitly (the `--grant-instance-admin` flag); it is
   * never inferred. local_trusted keeps granting it as a development
   * convenience.
   */
  grantInstanceAdmin?: boolean;
}

export interface FbosFounderResolution {
  founderUserId: string;
  /** True only for the implicit local_trusted board identity. */
  developmentFallback: boolean;
}

/**
 * Decide who the bootstrap may treat as founder, and fail closed otherwise.
 *
 * In authenticated production the founder must be named explicitly and must be
 * a real user. The implicit `local-board` identity of a local_trusted instance
 * is never accepted there, and no identity is ever inferred from a name or
 * email. This is a pure function so the rule can be tested directly.
 */
export function resolveFbosFounder(input: {
  deploymentMode: FbosDeploymentMode;
  founderUserId?: string | null;
  userExists: boolean;
}): FbosFounderResolution {
  const requested = input.founderUserId?.trim() ?? "";
  if (input.deploymentMode === "authenticated") {
    if (!requested) {
      throw new Error(
        "FBOS bootstrap requires an explicit founder user id in an authenticated deployment.",
      );
    }
    if (requested === "local-board") {
      throw new Error("FBOS bootstrap refuses the implicit local board identity in an authenticated deployment.");
    }
    if (!input.userExists) {
      throw new Error(`FBOS bootstrap founder user ${requested} does not exist.`);
    }
    return { founderUserId: requested, developmentFallback: false };
  }
  const founderUserId = requested || "local-board";
  if (founderUserId !== "local-board" && !input.userExists) {
    throw new Error(`FBOS bootstrap founder user ${founderUserId} does not exist.`);
  }
  return { founderUserId, developmentFallback: founderUserId === "local-board" };
}

export interface FbosBootstrapCompanySummary {
  key: string;
  name: string;
  issuePrefix: string;
  companyId: string;
  created: boolean;
  departmentsCreated: number;
  departmentsExisting: number;
  executiveSeatsCreated: number;
  executiveSeatsExisting: number;
}

export interface FbosBootstrapSummary {
  dryRun: boolean;
  deploymentMode: FbosDeploymentMode;
  founderUserId: string;
  developmentFallback: boolean;
  companies: FbosBootstrapCompanySummary[];
  membershipsCreated: number;
  instanceAdminEnsured: boolean;
  /** True when authenticated mode refused to grant instance admin automatically. */
  instanceAdminSkipped: boolean;
}

export function fbosBootstrapService(db: Db) {
  const environments = environmentService(db);

  async function ensureProfile(
    companyId: string,
    definition: FbosGroupCompanyDefinition,
    parentCompanyId: string | null,
  ) {
    const existing = await db
      .select({ companyId: companyProfiles.companyId })
      .from(companyProfiles)
      .where(eq(companyProfiles.companyId, companyId))
      .then((rows) => rows[0] ?? null);
    if (existing) return false;
    await db.insert(companyProfiles).values({
      companyId,
      entityKind: definition.entityKind,
      parentCompanyId,
      // The marker is how every later run recognises this company as one the
      // bootstrap created. It is never derived from the name.
      bootstrapKey: definition.key,
      legalName: definition.name,
    });
    return true;
  }

  async function ensureDepartment(companyId: string, definition: FbosGroupCompanyDefinition) {
    let created = 0;
    let existing = 0;
    for (const department of definition.departments) {
      const slug = department.slug || departmentSlug(department.name);
      const row = await db
        .select({ id: departments.id })
        .from(departments)
        .where(and(eq(departments.companyId, companyId), eq(departments.slug, slug)))
        .then((rows) => rows[0] ?? null);
      if (row) {
        existing += 1;
        continue;
      }
      await db.insert(departments).values({
        companyId,
        name: department.name,
        slug,
        kind: department.kind,
      });
      created += 1;
    }
    return { created, existing };
  }

  async function ensureExecutiveSeats(companyId: string) {
    const rows = await db
      .select({ id: agents.id, seat: sql<string | null>`${agents.metadata} ->> 'fbosExecutiveRole'` })
      .from(agents)
      .where(eq(agents.companyId, companyId));
    const occupied = new Set(rows.map((row) => row.seat).filter((seat): seat is string => Boolean(seat)));

    let created = 0;
    let existing = 0;
    for (const seat of FBOS_EXECUTIVE_COUNCIL) {
      if (occupied.has(seat.key)) {
        existing += 1;
        continue;
      }
      await db.insert(agents).values({
        companyId,
        name: seat.title.replace(/^AI /, ""),
        role: "executive",
        title: seat.title,
        status: "paused",
        pauseReason: "Created by the FBOS bootstrap. Configure an adapter and resume when ready.",
        adapterType: "process",
        adapterConfig: { command: "echo", args: ["FBOS executive seat — not configured"] },
        metadata: { fbosExecutiveRole: seat.key },
      });
      created += 1;
    }
    return { created, existing };
  }

  async function ensureFounderMembership(companyId: string, founderUserId: string) {
    const row = await db
      .select({ id: companyMemberships.id })
      .from(companyMemberships)
      .where(
        and(
          eq(companyMemberships.companyId, companyId),
          eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.principalId, founderUserId),
        ),
      )
      .then((rows) => rows[0] ?? null);
    if (row) return false;
    await db.insert(companyMemberships).values({
      companyId,
      principalType: "user",
      principalId: founderUserId,
      status: "active",
      membershipRole: "owner",
    });
    await logActivity(db, {
      companyId,
      ...BOOTSTRAP_ACTOR,
      action: "membership.created",
      entityType: "company_membership",
      entityId: founderUserId,
      details: { source: "fbos_bootstrap", principalType: "user", membershipRole: "owner" },
    });
    return true;
  }

  async function ensureExecutiveDepartmentMemberships(companyId: string) {
    const department = await db
      .select({ id: departments.id })
      .from(departments)
      .where(and(eq(departments.companyId, companyId), eq(departments.kind, "executive")))
      .then((rows) => rows[0] ?? null);
    if (!department) return;
    const executiveAgents = await db
      .select({ id: agents.id })
      .from(agents)
      .where(
        and(
          eq(agents.companyId, companyId),
          sql`${agents.metadata} ->> 'fbosExecutiveRole' is not null`,
        ),
      );
    for (const agent of executiveAgents) {
      const row = await db
        .select({ id: departmentMembers.id })
        .from(departmentMembers)
        .where(
          and(
            eq(departmentMembers.departmentId, department.id),
            eq(departmentMembers.principalType, "agent"),
            eq(departmentMembers.principalId, agent.id),
          ),
        )
        .then((rows) => rows[0] ?? null);
      if (row) continue;
      await db.insert(departmentMembers).values({
        companyId,
        departmentId: department.id,
        principalType: "agent",
        principalId: agent.id,
        memberRole: "member",
      });
    }
  }

  return {
    async run(options: FbosBootstrapOptions = {}): Promise<FbosBootstrapSummary> {
      const deploymentMode: FbosDeploymentMode = options.deploymentMode ?? "authenticated";
      const dryRun = options.dryRun === true;

      // Resolve (and validate) the founder before writing anything so a
      // misconfigured deployment fails closed with no partial elevation.
      const requestedFounder = options.founderUserId?.trim() || null;
      const founderUserExists =
        requestedFounder && requestedFounder !== "local-board"
          ? await db
              .select({ id: authUsers.id })
              .from(authUsers)
              .where(eq(authUsers.id, requestedFounder))
              .then((rows) => rows.length > 0)
          : false;
      const founder = resolveFbosFounder({
        deploymentMode,
        founderUserId: requestedFounder,
        userExists: founderUserExists,
      });
      const founderUserId = founder.founderUserId;

      const existing = await db
        .select({
          id: companies.id,
          name: companies.name,
          issuePrefix: companies.issuePrefix,
          bootstrapKey: companyProfiles.bootstrapKey,
        })
        .from(companies)
        .leftJoin(companyProfiles, eq(companyProfiles.companyId, companies.id));
      const { entries, prefixConflicts } = planGroupCompanies(existing);
      if (prefixConflicts.length > 0) {
        const detail = prefixConflicts
          .map((conflict) => `${conflict.definition.issuePrefix} is already used by "${conflict.companyName}"`)
          .join("; ");
        throw new Error(
          `FBOS bootstrap cannot claim group issue prefixes: ${detail}. ` +
            "The bootstrap only reuses companies carrying its own marker, so a company it did not create " +
            "is never adopted or renamed. On a database restored from before migration 0507, run " +
            "SELECT fbos_backfill_bootstrap_keys(); once to mark the seeded group.",
        );
      }

      if (dryRun) {
        return {
          dryRun,
          deploymentMode,
          founderUserId,
          developmentFallback: founder.developmentFallback,
          instanceAdminEnsured: false,
          instanceAdminSkipped: deploymentMode === "authenticated" && options.grantInstanceAdmin !== true,
          membershipsCreated: 0,
          companies: entries.map(({ definition, existingId }) => ({
            key: definition.key,
            name: definition.name,
            issuePrefix: definition.issuePrefix,
            companyId: existingId ?? "",
            created: existingId === null,
            departmentsCreated: existingId === null ? definition.departments.length : 0,
            departmentsExisting: 0,
            executiveSeatsCreated:
              definition.entityKind === "holding" && existingId === null ? FBOS_EXECUTIVE_COUNCIL.length : 0,
            executiveSeatsExisting: 0,
          })),
        };
      }

      let holdingCompanyId: string | null = null;
      const summaries: FbosBootstrapCompanySummary[] = [];
      let membershipsCreated = 0;

      for (const { definition, existingId } of entries) {
        let companyId = existingId;
        let created = false;
        if (!companyId) {
          const rows = await db
            .insert(companies)
            .values({
              name: definition.name,
              description: definition.description,
              status: "active",
              issuePrefix: definition.issuePrefix,
            })
            .returning({ id: companies.id });
          companyId = rows[0]!.id;
          created = true;
          await logActivity(db, {
            companyId,
            ...BOOTSTRAP_ACTOR,
            action: "company.created",
            entityType: "company",
            entityId: companyId,
            details: { source: "fbos_bootstrap", entityKind: definition.entityKind },
          });
        }
        if (definition.entityKind === "holding") holdingCompanyId = companyId;

        await environments.ensureLocalEnvironment(companyId);
        // The founder membership comes first: the parent guard only accepts a
        // subsidiary link between companies that already share an owner.
        if (await ensureFounderMembership(companyId, founderUserId)) membershipsCreated += 1;
        await ensureProfile(companyId, definition, definition.entityKind === "holding" ? null : holdingCompanyId);
        const departmentResult = await ensureDepartment(companyId, definition);
        const seats =
          definition.entityKind === "holding"
            ? await ensureExecutiveSeats(companyId)
            : { created: 0, existing: 0 };
        await ensureExecutiveDepartmentMemberships(companyId);

        summaries.push({
          key: definition.key,
          name: definition.name,
          issuePrefix: definition.issuePrefix,
          companyId,
          created,
          departmentsCreated: departmentResult.created,
          departmentsExisting: departmentResult.existing,
          executiveSeatsCreated: seats.created,
          executiveSeatsExisting: seats.existing,
        });
      }

      // Instance administration is never inferred. local_trusted grants it as a
      // development convenience; an authenticated deployment only grants it when
      // the operator asks for it explicitly.
      const wantsInstanceAdmin =
        deploymentMode === "local_trusted" || options.grantInstanceAdmin === true;
      let instanceAdminEnsured = false;
      if (wantsInstanceAdmin) {
        const adminRole = await db
          .select({ id: instanceUserRoles.id })
          .from(instanceUserRoles)
          .where(and(eq(instanceUserRoles.userId, founderUserId), eq(instanceUserRoles.role, "instance_admin")))
          .then((rows) => rows[0] ?? null);
        if (!adminRole) {
          await db.insert(instanceUserRoles).values({ userId: founderUserId, role: "instance_admin" });
          instanceAdminEnsured = true;
          const adminCompanyId = summaries[0]?.companyId ?? holdingCompanyId;
          if (adminCompanyId) {
            await logActivity(db, {
              companyId: adminCompanyId,
              ...BOOTSTRAP_ACTOR,
              action: "instance_admin.granted",
              entityType: "instance_user_role",
              entityId: founderUserId,
              details: { source: "fbos_bootstrap", deploymentMode },
            });
          }
        }
      }

      return {
        dryRun,
        deploymentMode,
        founderUserId,
        developmentFallback: founder.developmentFallback,
        companies: summaries,
        membershipsCreated,
        instanceAdminEnsured,
        instanceAdminSkipped: deploymentMode === "authenticated" && !instanceAdminEnsured,
      };
    },
  };
}
