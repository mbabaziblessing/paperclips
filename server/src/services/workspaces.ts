import { and, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { companies, companyMemberships, companyProfiles } from "@paperclipai/db";
import { MAX_WORKSPACES_PER_USER, type CreateWorkspace, type WorkspaceSummary } from "@paperclipai/shared";
import { conflict, forbidden } from "../errors.js";
import { logActivity } from "./activity-log.js";
import { environmentService } from "./environments.js";
import {
  deriveIssuePrefixBase,
  isIssuePrefixConflict,
  pickAvailableIssuePrefix,
} from "./issue-prefix.js";

/**
 * Self-serve workspace creation.
 *
 * This is the public sign-up path: a signed-in person creates a company they
 * own, and nothing else. It deliberately does not reuse the instance-admin
 * `POST /companies` route (which stays admin-only) and it cannot choose a parent
 * company, an entity kind, or a permission grant — a new workspace is always a
 * standalone business owned by its creator.
 *
 * The company, its profile, the owner membership and the activity record are
 * written in one transaction, so a failure never leaves a company without an
 * owner. Environment and bundled-agent provisioning run after the commit; both
 * are idempotent and can be retried without touching ownership.
 */

/** Attempts at allocating a free issue prefix inside a fresh transaction. */
const PREFIX_ATTEMPTS = 5;

export interface CreateWorkspaceInput {
  ownerUserId: string;
  workspace: CreateWorkspace;
}

export function workspacesService(db: Db) {
  const environments = environmentService(db);

  /**
   * Workspaces this person created for themselves. Companies the bootstrap
   * created are excluded: the seeded Future Blessing group is one tenant the
   * founder inherited, not five workspaces they signed up for.
   */
  async function countOwnedWorkspaces(ownerUserId: string): Promise<number> {
    const rows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(companyMemberships)
      .innerJoin(companies, eq(companies.id, companyMemberships.companyId))
      .leftJoin(companyProfiles, eq(companyProfiles.companyId, companies.id))
      .where(
        and(
          eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.principalId, ownerUserId),
          eq(companyMemberships.membershipRole, "owner"),
          eq(companyMemberships.status, "active"),
          isNull(companyProfiles.bootstrapKey),
          eq(companies.status, "active"),
        ),
      );
    return rows[0]?.count ?? 0;
  }

  async function create({ ownerUserId, workspace }: CreateWorkspaceInput): Promise<WorkspaceSummary> {
    const owned = await countOwnedWorkspaces(ownerUserId);
    if (owned >= MAX_WORKSPACES_PER_USER) {
      throw forbidden(
        `You can own at most ${MAX_WORKSPACES_PER_USER} workspaces. Ask another owner to create this one, or archive a workspace you no longer use.`,
      );
    }

    const base = deriveIssuePrefixBase(workspace.name);
    for (let attempt = 1; attempt <= PREFIX_ATTEMPTS; attempt += 1) {
      try {
        return await db.transaction(async (tx) => {
          // Picked inside the transaction, then written: a unique violation here
          // aborts the whole transaction, so the retry starts a fresh one.
          const issuePrefix = await pickAvailableIssuePrefix(tx, base);
          if (!issuePrefix) {
            throw conflict("Could not allocate a workspace identifier; try a different name.");
          }
          const [company] = await tx
            .insert(companies)
            .values({
              name: workspace.name,
              description: `Workspace for ${workspace.name}`,
              status: "active",
              issuePrefix,
              defaultResponsibleUserId: ownerUserId,
            })
            .returning({ id: companies.id, name: companies.name, issuePrefix: companies.issuePrefix });

          const [profile] = await tx
            .insert(companyProfiles)
            .values({
              companyId: company!.id,
              // A self-serve workspace is a business on its own. Joining a group
              // is a later, explicit action.
              entityKind: "standalone",
              businessType: workspace.businessType ?? null,
              legalName: workspace.legalName ?? workspace.name,
              ...(workspace.country ? { country: workspace.country } : {}),
              ...(workspace.baseCurrency ? { baseCurrency: workspace.baseCurrency } : {}),
              ...(workspace.timezone ? { timezone: workspace.timezone } : {}),
            })
            .returning({ businessType: companyProfiles.businessType });

          await tx.insert(companyMemberships).values({
            companyId: company!.id,
            principalType: "user",
            principalId: ownerUserId,
            status: "active",
            membershipRole: "owner",
          });

          await logActivity(tx as unknown as Db, {
            companyId: company!.id,
            actorType: "user",
            actorId: ownerUserId,
            action: "company.created",
            entityType: "company",
            entityId: company!.id,
            details: {
              name: company!.name,
              source: "self_serve_workspace",
              businessType: profile?.businessType ?? null,
            },
          });

          return {
            companyId: company!.id,
            name: company!.name,
            issuePrefix: company!.issuePrefix,
            businessType: (profile?.businessType as WorkspaceSummary["businessType"]) ?? null,
            entityKind: "standalone",
          } satisfies WorkspaceSummary;
        });
      } catch (error) {
        if (isIssuePrefixConflict(error) && attempt < PREFIX_ATTEMPTS) continue;
        throw error;
      }
    }
    throw conflict("Could not allocate a workspace identifier; try a different name.");
  }

  /** Idempotent side effects that must not hold the creation transaction open. */
  async function provision(companyId: string): Promise<void> {
    await environments.ensureLocalEnvironment(companyId);
  }

  return { create, countOwnedWorkspaces, provision };
}

export type WorkspacesService = ReturnType<typeof workspacesService>;
