import { Router, type Request } from "express";
import { eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { companyProfiles } from "@paperclipai/db";
import {
  addDepartmentMemberSchema,
  companyProfileUpdateSchema,
  createDepartmentSchema,
  grantGroupReadSchema,
  listDepartmentsQuerySchema,
  orgChartQuerySchema,
  updateDepartmentSchema,
  type GroupOrgChart,
  type OrgChartCompany,
  type OrgChartDepartment,
  type OrgChartPerson,
} from "@paperclipai/shared";
import { forbidden } from "../errors.js";
import { validate } from "../middleware/validate.js";
import { logActivity } from "../services/activity-log.js";
import {
  decideFbosAccess,
  recordGroupRead,
  type FbosPermission,
} from "../services/fbos-access.js";
import { fbosGroupAccessService } from "../services/fbos-group-access.js";
import { fbosOrganisationService } from "../services/fbos-organisation.js";
import { getActorInfo } from "./authz.js";

/**
 * Structural readers (`company_profile:read`) may see who reports to whom, but
 * employment status and employment type belong to `workforce:read`. Drop those
 * two fields for readers without it.
 */
function redactEmployeeDetails(people: OrgChartPerson[]): OrgChartPerson[] {
  return people.map((person) => {
    if (person.principalType !== "employee") return person;
    const { status: _status, employmentType: _employmentType, ...rest } = person;
    return rest;
  });
}

function redactWorkforceDetails(company: OrgChartCompany | null): OrgChartCompany | null {
  if (!company) return null;
  const redactDepartment = (department: OrgChartDepartment): OrgChartDepartment => ({
    ...department,
    employees: redactEmployeeDetails(department.employees),
    children: department.children.map(redactDepartment),
  });
  return {
    ...company,
    departments: company.departments.map(redactDepartment),
    unassigned: redactEmployeeDetails(company.unassigned),
  };
}

export function fbosOrganisationRoutes(db: Db) {
  const router = Router();
  const svc = fbosOrganisationService(db);
  const groupAccess = fbosGroupAccessService(db);

  async function requirePermission(
    req: Request,
    companyId: string,
    permission: FbosPermission,
  ) {
    // Group-wide read access intentionally reaches subsidiaries the reader is
    // not a member of, so the S2 decision (not membership alone) is the gate.
    const decision = await decideFbosAccess(db, req.actor, companyId, permission);
    if (!decision.allowed) {
      throw forbidden(`You do not have permission to ${permission.replace(":", " this company's ")}.`);
    }
    return decision;
  }

  async function audit(
    req: Request,
    input: {
      companyId: string;
      action: string;
      entityType: string;
      entityId: string;
      details?: Record<string, unknown>;
    },
  ) {
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId: input.companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      runId: actor.runId,
      agentApiKeyId: actor.agentApiKeyId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      details: input.details ?? null,
    });
  }

  // --- Company profiles -----------------------------------------------------

  router.get("/companies/:companyId/profile", async (req, res) => {
    const companyId = req.params.companyId as string;
    await requirePermission(req, companyId, "company_profile:read");
    res.json(await svc.getCompanyProfile(companyId));
  });

  router.put(
    "/companies/:companyId/profile",
    validate(companyProfileUpdateSchema),
    async (req, res) => {
      const companyId = req.params.companyId as string;
      await requirePermission(req, companyId, "company_profile:manage");
      const profile = await svc.updateCompanyProfile(companyId, req.body);
      await audit(req, {
        companyId,
        action: "company_profile.updated",
        entityType: "company_profile",
        entityId: companyId,
        details: {
          legalName: profile.legalName,
          registrationNumber: profile.registrationNumber,
          country: profile.country,
          baseCurrency: profile.baseCurrency,
          timezone: profile.timezone,
          fiscalYearStartMonth: profile.fiscalYearStartMonth,
          parentCompanyId: profile.parentCompanyId,
        },
      });
      res.json(profile);
    },
  );

  router.get("/companies/:companyId/fbos-capabilities", async (req, res) => {
    const companyId = req.params.companyId as string;
    const [profileRead, profileManage, departmentsRead, departmentsManage, workforceRead, workforceManage] =
      await Promise.all([
        decideFbosAccess(db, req.actor, companyId, "company_profile:read"),
        decideFbosAccess(db, req.actor, companyId, "company_profile:manage"),
        decideFbosAccess(db, req.actor, companyId, "departments:read"),
        decideFbosAccess(db, req.actor, companyId, "departments:manage"),
        decideFbosAccess(db, req.actor, companyId, "workforce:read"),
        decideFbosAccess(db, req.actor, companyId, "workforce:manage"),
      ]);
    const groupRoot = await svc.groupRootCompanyId(companyId);
    res.json({
      companyId,
      isHolding: groupRoot?.isHolding === true,
      groupRead: [profileRead, departmentsRead, workforceRead].some((decision) => decision.groupRead),
      companyProfile: { read: profileRead.allowed, manage: profileManage.allowed },
      departments: { read: departmentsRead.allowed, manage: departmentsManage.allowed },
      workforce: { read: workforceRead.allowed, manage: workforceManage.allowed },
    });
  });

  router.get("/fbos/company-structure", async (req, res) => {
    // Agents never receive FBOS organisation data.
    if (req.actor.type !== "board") {
      res.json([]);
      return;
    }
    const candidates = new Set<string>(req.actor.companyIds ?? []);
    // Expand each company into the group it belongs to, so a group member sees
    // the siblings they have access to. Groups are per tenant, so this never
    // reaches into another customer's companies.
    for (const candidateId of [...candidates]) {
      const root = await svc.groupRootCompanyId(candidateId);
      if (!root) continue;
      candidates.add(root.rootCompanyId);
      if (!root.isHolding) continue;
      const subsidiaries = await db
        .select({ companyId: companyProfiles.companyId })
        .from(companyProfiles)
        .where(eq(companyProfiles.parentCompanyId, root.rootCompanyId));
      for (const subsidiary of subsidiaries) candidates.add(subsidiary.companyId);
    }
    const readable: string[] = [];
    for (const companyId of candidates) {
      const decision = await decideFbosAccess(db, req.actor, companyId, "company_profile:read");
      if (!decision.allowed) continue;
      readable.push(companyId);
      if (decision.groupRead) {
        await recordGroupRead(db, {
          actor: req.actor,
          targetCompanyId: companyId,
          resourceType: "company_structure",
          resourceId: companyId,
          action: "company_structure.read",
        });
      }
    }
    res.json(await svc.listCompanyStructure(readable));
  });

  // --- Departments ----------------------------------------------------------

  router.get("/companies/:companyId/departments", async (req, res) => {
    const companyId = req.params.companyId as string;
    await requirePermission(req, companyId, "departments:read");
    const query = listDepartmentsQuerySchema.parse(req.query);
    res.json(await svc.listDepartments(companyId, query));
  });

  router.post(
    "/companies/:companyId/departments",
    validate(createDepartmentSchema),
    async (req, res) => {
      const companyId = req.params.companyId as string;
      await requirePermission(req, companyId, "departments:manage");
      const department = await svc.createDepartment(companyId, req.body);
      await audit(req, {
        companyId,
        action: "department.created",
        entityType: "department",
        entityId: department.id,
        details: { name: department.name, slug: department.slug, kind: department.kind },
      });
      res.status(201).json(department);
    },
  );

  router.patch(
    "/companies/:companyId/departments/:departmentId",
    validate(updateDepartmentSchema),
    async (req, res) => {
      const companyId = req.params.companyId as string;
      const departmentId = req.params.departmentId as string;
      await requirePermission(req, companyId, "departments:manage");
      const department = await svc.updateDepartment(companyId, departmentId, req.body);
      await audit(req, {
        companyId,
        action: "department.updated",
        entityType: "department",
        entityId: department.id,
        details: {
          name: department.name,
          status: department.status,
          parentDepartmentId: department.parentDepartmentId,
          managerEmployeeId: department.manager?.employeeId ?? null,
        },
      });
      res.json(department);
    },
  );

  router.post("/companies/:companyId/departments/:departmentId/archive", async (req, res) => {
    const companyId = req.params.companyId as string;
    const departmentId = req.params.departmentId as string;
    await requirePermission(req, companyId, "departments:manage");
    const department = await svc.archiveDepartment(companyId, departmentId);
    await audit(req, {
      companyId,
      action: "department.archived",
      entityType: "department",
      entityId: department.id,
      details: { name: department.name },
    });
    res.json(department);
  });

  router.get("/companies/:companyId/departments/:departmentId/members", async (req, res) => {
    const companyId = req.params.companyId as string;
    const departmentId = req.params.departmentId as string;
    await requirePermission(req, companyId, "departments:read");
    res.json(await svc.listDepartmentMembers(companyId, departmentId));
  });

  router.post(
    "/companies/:companyId/departments/:departmentId/members",
    validate(addDepartmentMemberSchema),
    async (req, res) => {
      const companyId = req.params.companyId as string;
      const departmentId = req.params.departmentId as string;
      await requirePermission(req, companyId, "departments:manage");
      const member = await svc.addDepartmentMember(companyId, departmentId, req.body);
      await audit(req, {
        companyId,
        action: "department.member_added",
        entityType: "department_member",
        entityId: member.id,
        details: {
          departmentId,
          principalType: member.principalType,
          principalId: member.principalId,
          memberRole: member.memberRole,
        },
      });
      res.status(201).json(member);
    },
  );

  router.delete("/companies/:companyId/departments/:departmentId/members/:memberId", async (req, res) => {
    const companyId = req.params.companyId as string;
    const departmentId = req.params.departmentId as string;
    const memberId = req.params.memberId as string;
    await requirePermission(req, companyId, "departments:manage");
    await svc.removeDepartmentMember(companyId, departmentId, memberId);
    await audit(req, {
      companyId,
      action: "department.member_removed",
      entityType: "department_member",
      entityId: memberId,
      details: { departmentId },
    });
    res.status(204).end();
  });

  // --- Organisation chart ---------------------------------------------------

  router.get("/companies/:companyId/org-chart", async (req, res) => {
    const companyId = req.params.companyId as string;
    const decision = await requirePermission(req, companyId, "company_profile:read");
    const query = orgChartQuerySchema.parse(req.query);
    const chart = await svc.buildOrgChart([companyId], query);
    if (decision.groupRead) {
      await recordGroupRead(db, {
        actor: req.actor,
        targetCompanyId: companyId,
        resourceType: "org_chart",
        resourceId: companyId,
        action: "org_chart.read",
      });
    }
    const workforce = await decideFbosAccess(db, req.actor, companyId, "workforce:read");
    const company = chart[0] ?? null;
    res.json(workforce.allowed ? company : redactWorkforceDetails(company));
  });

  /**
   * Resolve the group the request is about. A named company wins; otherwise the
   * first group among the actor's own companies is used, which keeps the old
   * single-group behaviour while never guessing across tenants.
   */
  async function resolveRequestGroupCompanyId(req: Request): Promise<string | null> {
    const named = typeof req.query.companyId === "string" ? req.query.companyId.trim() : "";
    if (named) {
      const root = await svc.groupRootCompanyId(named);
      return root?.rootCompanyId ?? null;
    }
    for (const companyId of req.actor.companyIds ?? []) {
      const root = await svc.groupRootCompanyId(companyId);
      if (root?.isHolding) return root.rootCompanyId;
    }
    return null;
  }

  router.get("/group/org-chart", async (req, res) => {
    const holdingCompanyId = await resolveRequestGroupCompanyId(req);
    if (!holdingCompanyId) {
      res.json({ holding: null, subsidiaries: [], generatedAt: new Date().toISOString() } satisfies GroupOrgChart);
      return;
    }
    const query = orgChartQuerySchema.parse(req.query);
    const holdingDecision = await decideFbosAccess(db, req.actor, holdingCompanyId, "company_profile:read");
    if (!holdingDecision.allowed) {
      throw forbidden("You do not have access to the group structure.");
    }
    const subsidiaryIds = await db
      .select({ companyId: companyProfiles.companyId })
      .from(companyProfiles)
      .where(eq(companyProfiles.parentCompanyId, holdingCompanyId))
      .then((rows) => rows.map((row) => row.companyId));
    const readable: string[] = [];
    for (const subsidiaryId of subsidiaryIds) {
      const decision = await decideFbosAccess(db, req.actor, subsidiaryId, "company_profile:read");
      if (!decision.allowed) continue;
      readable.push(subsidiaryId);
      if (decision.groupRead) {
        await recordGroupRead(db, {
          actor: req.actor,
          targetCompanyId: subsidiaryId,
          resourceType: "org_chart",
          resourceId: subsidiaryId,
          action: "group_org_chart.read",
        });
      }
    }
    const chart = await svc.buildOrgChart([holdingCompanyId, ...readable], query);
    const workforceReadable = new Set<string>();
    for (const chartCompanyId of [holdingCompanyId, ...readable]) {
      const workforce = await decideFbosAccess(db, req.actor, chartCompanyId, "workforce:read");
      if (workforce.allowed) workforceReadable.add(chartCompanyId);
    }
    const visible = (company: OrgChartCompany): OrgChartCompany =>
      workforceReadable.has(company.companyId) ? company : (redactWorkforceDetails(company) as OrgChartCompany);
    const holding = chart.find((company) => company.companyId === holdingCompanyId) ?? null;
    res.json({
      holding: holding ? visible(holding) : null,
      subsidiaries: chart.filter((company) => company.companyId !== holdingCompanyId).map(visible),
      generatedAt: new Date().toISOString(),
    } satisfies GroupOrgChart);
  });

  // --- Audited group-wide read grants ---------------------------------------

  async function requireHoldingManager(req: Request, companyId: string) {
    const root = await svc.groupRootCompanyId(companyId);
    if (!root?.isHolding) {
      throw forbidden("Group read grants are managed on the holding company.");
    }
    return requirePermission(req, companyId, "company_profile:manage");
  }

  router.get("/companies/:companyId/group-read-grants", async (req, res) => {
    const companyId = req.params.companyId as string;
    await requireHoldingManager(req, companyId);
    res.json(await groupAccess.listGrants(companyId));
  });

  router.post(
    "/companies/:companyId/group-read-grants",
    validate(grantGroupReadSchema),
    async (req, res) => {
      const companyId = req.params.companyId as string;
      await requireHoldingManager(req, companyId);
      const actor = getActorInfo(req);
      const result = await groupAccess.grant(
        companyId,
        req.body.userId,
        actor.actorType === "user" ? actor.actorId : null,
      );
      await audit(req, {
        companyId,
        action: "group.read_granted",
        entityType: "permission_grant",
        entityId: result.id,
        details: { userId: req.body.userId, permission: "group:read", readOnly: true },
      });
      res.status(result.created ? 201 : 200).json({ id: result.id, userId: req.body.userId, created: result.created });
    },
  );

  router.delete("/companies/:companyId/group-read-grants/:userId", async (req, res) => {
    const companyId = req.params.companyId as string;
    const userId = req.params.userId as string;
    await requireHoldingManager(req, companyId);
    await groupAccess.revoke(companyId, userId);
    await audit(req, {
      companyId,
      action: "group.read_revoked",
      entityType: "permission_grant",
      entityId: userId,
      details: { userId, permission: "group:read" },
    });
    res.status(204).end();
  });

  return router;
}
