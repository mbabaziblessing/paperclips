import { and, eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { authUsers, companyMemberships, principalPermissionGrants } from "@paperclipai/db";
import { canHoldGroupRead } from "@paperclipai/shared";
import { badRequest, notFound } from "../errors.js";
import { getCompanyEntityKind } from "./fbos-access.js";

export interface GroupReadGrantView {
  id: string;
  userId: string;
  userName: string | null;
  userEmail: string | null;
  companyId: string;
  grantedByUserId: string | null;
  createdAt: string;
}

/**
 * The audited group-wide read grant lives on the holding company as an explicit
 * `group:read` permission. It is never a role default and never grants writes.
 */
export function fbosGroupAccessService(db: Db) {
  /**
   * Grants live on a group's holding company, and the caller names the company
   * it is acting on. Refusing a non-holding company keeps a grant from being
   * minted on a standalone workspace, where it would reach nothing.
   */
  async function requireHoldingCompany(companyId: string): Promise<string> {
    const entityKind = await getCompanyEntityKind(db, companyId);
    if (entityKind === null) throw badRequest("This company has no organisation profile yet.");
    if (entityKind !== "holding") throw badRequest("Group read grants are managed on the holding company.");
    return companyId;
  }

  async function listGrants(companyId: string): Promise<GroupReadGrantView[]> {
    const holdingCompanyId = await requireHoldingCompany(companyId);
    const rows = await db
      .select({
        id: principalPermissionGrants.id,
        userId: principalPermissionGrants.principalId,
        grantedByUserId: principalPermissionGrants.grantedByUserId,
        createdAt: principalPermissionGrants.createdAt,
        userName: authUsers.name,
        userEmail: authUsers.email,
      })
      .from(principalPermissionGrants)
      .leftJoin(authUsers, eq(authUsers.id, principalPermissionGrants.principalId))
      .where(
        and(
          eq(principalPermissionGrants.companyId, holdingCompanyId),
          eq(principalPermissionGrants.principalType, "user"),
          eq(principalPermissionGrants.permissionKey, "group:read"),
        ),
      );
    return rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      userName: row.userName ?? null,
      userEmail: row.userEmail ?? null,
      companyId: holdingCompanyId,
      grantedByUserId: row.grantedByUserId ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async function grant(
    companyId: string,
    userId: string,
    grantedByUserId: string | null,
  ): Promise<{ id: string; created: boolean }> {
    const holdingCompanyId = await requireHoldingCompany(companyId);
    const user = await db
      .select({ id: authUsers.id })
      .from(authUsers)
      .where(eq(authUsers.id, userId))
      .then((rows) => rows[0] ?? null);
    if (!user) throw badRequest("The user does not exist.");
    const membership = await db
      .select({ membershipRole: companyMemberships.membershipRole })
      .from(companyMemberships)
      .where(
        and(
          eq(companyMemberships.companyId, holdingCompanyId),
          eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.principalId, userId),
          eq(companyMemberships.status, "active"),
        ),
      )
      .then((rows) => rows[0] ?? null);
    if (!membership) throw badRequest("Group read access requires an active membership of the holding company.");
    if (!canHoldGroupRead(membership.membershipRole)) {
      throw badRequest("Only a holding-company owner or administrator can hold group-wide read access.");
    }
    const existing = await db
      .select({ id: principalPermissionGrants.id })
      .from(principalPermissionGrants)
      .where(
        and(
          eq(principalPermissionGrants.companyId, holdingCompanyId),
          eq(principalPermissionGrants.principalType, "user"),
          eq(principalPermissionGrants.principalId, userId),
          eq(principalPermissionGrants.permissionKey, "group:read"),
        ),
      )
      .then((rows) => rows[0] ?? null);
    if (existing) return { id: existing.id, created: false };
    const rows = await db
      .insert(principalPermissionGrants)
      .values({
        companyId: holdingCompanyId,
        principalType: "user",
        principalId: userId,
        permissionKey: "group:read",
        scope: { readOnly: true },
        grantedByUserId,
      })
      .returning({ id: principalPermissionGrants.id });
    return { id: rows[0]!.id, created: true };
  }

  async function revoke(companyId: string, userId: string): Promise<void> {
    const holdingCompanyId = await requireHoldingCompany(companyId);
    const deleted = await db
      .delete(principalPermissionGrants)
      .where(
        and(
          eq(principalPermissionGrants.companyId, holdingCompanyId),
          eq(principalPermissionGrants.principalType, "user"),
          eq(principalPermissionGrants.principalId, userId),
          eq(principalPermissionGrants.permissionKey, "group:read"),
        ),
      )
      .returning({ id: principalPermissionGrants.id });
    if (deleted.length === 0) throw notFound("Group read grant not found");
  }

  return { listGrants, grant, revoke, requireHoldingCompany };
}

export type FbosGroupAccessService = ReturnType<typeof fbosGroupAccessService>;
