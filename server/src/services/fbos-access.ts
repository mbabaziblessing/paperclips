import { and, eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  companyMemberships,
  companyProfiles,
  principalPermissionGrants,
} from "@paperclipai/db";
import type { CompanyEntityKind, PermissionKey } from "@paperclipai/shared";
import { logActivity } from "./activity-log.js";

/**
 * Authorization for the FBOS S2 corporate/workforce surfaces.
 *
 * This extends the existing membership + explicit-grant model; it never creates
 * a second authentication system. Agents are denied these surfaces outright:
 * they stay inside their own company and have no HR access. The audited
 * `group:read` permission is read-only and only applies to subsidiaries of the
 * holding company whose grant it is.
 */

export type FbosPermission =
  | "company_profile:read"
  | "company_profile:manage"
  | "departments:read"
  | "departments:manage"
  | "workforce:read"
  | "workforce:manage";

export interface FbosActor {
  type: "board" | "agent" | "none";
  userId?: string | null;
  isInstanceAdmin?: boolean;
  source?: string | null;
  /** Companies the actor belongs to; routes use it to resolve the actor's group. */
  companyIds?: string[];
  memberships?: Array<{ companyId: string; membershipRole?: string | null; status?: string }>;
}

/** Structural read permissions ordinary (non-managing) members keep. */
const MEMBER_READ_PERMISSIONS: readonly FbosPermission[] = ["company_profile:read", "departments:read"];

const MANAGER_ROLES = new Set(["owner", "admin"]);

export interface FbosAccessDecision {
  allowed: boolean;
  /** True when access came from the audited group-wide read permission. */
  groupRead: boolean;
  reason: string;
}

const DENY: FbosAccessDecision = { allowed: false, groupRead: false, reason: "denied" };

/** The entity kind recorded for a company, or null when it has no profile. */
export async function getCompanyEntityKind(db: Db, companyId: string): Promise<CompanyEntityKind | null> {
  const row = await db
    .select({ entityKind: companyProfiles.entityKind, parentCompanyId: companyProfiles.parentCompanyId })
    .from(companyProfiles)
    .where(eq(companyProfiles.companyId, companyId))
    .then((rows) => rows[0] ?? null);
  return (row?.entityKind as CompanyEntityKind | undefined) ?? null;
}

/**
 * The holding company that heads this company's group, or null when the company
 * belongs to no group.
 *
 * There is no single holding company per database any more: every tenant group
 * has its own, and a standalone business has none. Callers must therefore ask
 * about a company instead of looking up "the" holding company.
 */
export async function getGroupHoldingCompanyId(db: Db, companyId: string): Promise<string | null> {
  const row = await db
    .select({ entityKind: companyProfiles.entityKind, parentCompanyId: companyProfiles.parentCompanyId })
    .from(companyProfiles)
    .where(eq(companyProfiles.companyId, companyId))
    .then((rows) => rows[0] ?? null);
  if (!row) return null;
  if (row.entityKind === "holding") return companyId;
  if (row.entityKind === "subsidiary") return row.parentCompanyId ?? null;
  return null;
}

async function activeMembershipRole(db: Db, companyId: string, userId: string): Promise<string | null> {
  const row = await db
    .select({ membershipRole: companyMemberships.membershipRole })
    .from(companyMemberships)
    .where(
      and(
        eq(companyMemberships.companyId, companyId),
        eq(companyMemberships.principalType, "user"),
        eq(companyMemberships.principalId, userId),
        eq(companyMemberships.status, "active"),
      ),
    )
    .then((rows) => rows[0] ?? null);
  return row?.membershipRole ?? null;
}

async function hasExplicitGrant(
  db: Db,
  companyId: string,
  userId: string,
  permissionKey: PermissionKey,
): Promise<boolean> {
  const row = await db
    .select({ id: principalPermissionGrants.id })
    .from(principalPermissionGrants)
    .where(
      and(
        eq(principalPermissionGrants.companyId, companyId),
        eq(principalPermissionGrants.principalType, "user"),
        eq(principalPermissionGrants.principalId, userId),
        eq(principalPermissionGrants.permissionKey, permissionKey),
      ),
    )
    .limit(1)
    .then((rows) => rows[0] ?? null);
  return row !== null;
}

/**
 * The audited group-wide read check. A grant only reaches subsidiaries of the
 * holding company that granted it, and it is never read-write.
 *
 * The holding company is resolved from the *target's* own parent link, so a
 * grant made in one tenant group can never reach another group's companies —
 * there is no global "the holding company" to leak across tenants.
 */
export async function hasGroupReadAccess(
  db: Db,
  userId: string,
  targetCompanyId: string,
): Promise<boolean> {
  const target = await db
    .select({ parentCompanyId: companyProfiles.parentCompanyId })
    .from(companyProfiles)
    .where(eq(companyProfiles.companyId, targetCompanyId))
    .then((rows) => rows[0] ?? null);
  const holdingCompanyId = target?.parentCompanyId ?? null;
  if (!holdingCompanyId || holdingCompanyId === targetCompanyId) return false;
  const holdingRole = await activeMembershipRole(db, holdingCompanyId, userId);
  if (!holdingRole) return false;
  return hasExplicitGrant(db, holdingCompanyId, userId, "group:read");
}

export async function decideFbosAccess(
  db: Db,
  actor: FbosActor,
  companyId: string,
  permission: FbosPermission,
): Promise<FbosAccessDecision> {
  if (actor.type === "none") return DENY;
  // Agents never receive HR or organisation administration through these APIs.
  if (actor.type === "agent") return DENY;
  if (actor.source === "local_implicit" || actor.isInstanceAdmin) {
    return { allowed: true, groupRead: false, reason: "instance_admin" };
  }
  const userId = actor.userId?.trim();
  if (!userId) return DENY;

  const role = await activeMembershipRole(db, companyId, userId);
  if (role) {
    if (MANAGER_ROLES.has(role)) return { allowed: true, groupRead: false, reason: "company_manager" };
    if (MEMBER_READ_PERMISSIONS.includes(permission)) {
      return { allowed: true, groupRead: false, reason: "company_member_read" };
    }
  }

  if (await hasExplicitGrant(db, companyId, userId, permission)) {
    return { allowed: true, groupRead: false, reason: "explicit_grant" };
  }

  // Only read permissions may be satisfied by the audited group-wide grant.
  if (permission.endsWith(":read") && (await hasGroupReadAccess(db, userId, companyId))) {
    return { allowed: true, groupRead: true, reason: "group_read" };
  }

  return DENY;
}

/** Record a cross-company read in the target company's activity log. */
export async function recordGroupRead(
  db: Db,
  input: {
    actor: FbosActor;
    targetCompanyId: string;
    resourceType: string;
    resourceId: string | null;
    action: string;
    details?: Record<string, unknown>;
  },
) {
  await logActivity(db, {
    companyId: input.targetCompanyId,
    actorType: "user",
    actorId: input.actor.userId ?? "unknown",
    action: "group.access.read",
    entityType: input.resourceType,
    entityId: input.resourceId ?? input.targetCompanyId,
    details: {
      permission: "group:read",
      action: input.action,
      readOnly: true,
      ...input.details,
    },
  });
}
