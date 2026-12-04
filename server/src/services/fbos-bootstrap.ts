import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agents,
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

export interface FbosBootstrapOptions {
  /** The founder's login. Defaults to the implicit local_trusted board user. */
  founderUserId?: string;
  /** Report the plan without writing anything. */
  dryRun?: boolean;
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
  founderUserId: string;
  companies: FbosBootstrapCompanySummary[];
  membershipsCreated: number;
  instanceAdminEnsured: boolean;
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
      const founderUserId = options.founderUserId?.trim() || "local-board";
      const dryRun = options.dryRun === true;

      const existing = await db
        .select({ id: companies.id, name: companies.name, issuePrefix: companies.issuePrefix })
        .from(companies);
      const { entries, prefixConflicts } = planGroupCompanies(existing);
      if (prefixConflicts.length > 0) {
        const detail = prefixConflicts
          .map((conflict) => `${conflict.definition.issuePrefix} is already used by "${conflict.companyName}"`)
          .join("; ");
        throw new Error(`FBOS bootstrap cannot claim group issue prefixes: ${detail}`);
      }

      if (dryRun) {
        return {
          dryRun,
          founderUserId,
          instanceAdminEnsured: false,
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
        await ensureProfile(companyId, definition, definition.entityKind === "holding" ? null : holdingCompanyId);
        const departmentResult = await ensureDepartment(companyId, definition);
        const seats =
          definition.entityKind === "holding"
            ? await ensureExecutiveSeats(companyId)
            : { created: 0, existing: 0 };
        if (await ensureFounderMembership(companyId, founderUserId)) membershipsCreated += 1;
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

      const adminRole = await db
        .select({ id: instanceUserRoles.id })
        .from(instanceUserRoles)
        .where(and(eq(instanceUserRoles.userId, founderUserId), eq(instanceUserRoles.role, "instance_admin")))
        .then((rows) => rows[0] ?? null);
      if (!adminRole) {
        await db.insert(instanceUserRoles).values({ userId: founderUserId, role: "instance_admin" });
      }

      return {
        dryRun,
        founderUserId,
        companies: summaries,
        membershipsCreated,
        instanceAdminEnsured: adminRole === null,
      };
    },
  };
}
