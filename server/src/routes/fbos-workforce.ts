import { Router, type Request } from "express";
import type { Db } from "@paperclipai/db";
import {
  createEmployeeSchema,
  listEmployeesQuerySchema,
  updateEmployeeSchema,
} from "@paperclipai/shared";
import { forbidden } from "../errors.js";
import { validate } from "../middleware/validate.js";
import { logActivity } from "../services/activity-log.js";
import { decideFbosAccess, recordGroupRead, type FbosPermission } from "../services/fbos-access.js";
import { fbosWorkforceService } from "../services/fbos-workforce.js";
import { getActorInfo } from "./authz.js";

export function fbosWorkforceRoutes(db: Db) {
  const router = Router();
  const svc = fbosWorkforceService(db);

  async function requirePermission(req: Request, companyId: string, permission: FbosPermission) {
    // The S2 decision is the gate: it understands audited group-wide read
    // access, which deliberately reaches subsidiaries the reader is not in.
    const decision = await decideFbosAccess(db, req.actor, companyId, permission);
    if (!decision.allowed) {
      throw forbidden("You do not have permission to access this company's workforce records.");
    }
    return decision;
  }

  async function audit(req: Request, companyId: string, input: { action: string; employeeId: string; details?: Record<string, unknown> }) {
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      runId: actor.runId,
      agentApiKeyId: actor.agentApiKeyId,
      action: input.action,
      entityType: "employee",
      entityId: input.employeeId,
      details: input.details ?? null,
    });
  }

  router.get("/companies/:companyId/employees", async (req, res) => {
    const companyId = req.params.companyId as string;
    const decision = await requirePermission(req, companyId, "workforce:read");
    const query = listEmployeesQuerySchema.parse(req.query);
    const result = await svc.listEmployees(companyId, query);
    if (decision.groupRead) {
      await recordGroupRead(db, {
        actor: req.actor,
        targetCompanyId: companyId,
        resourceType: "workforce",
        resourceId: companyId,
        action: "workforce.list",
        details: { count: result.employees.length },
      });
    }
    res.json(result);
  });

  router.get("/companies/:companyId/employees/export", async (req, res) => {
    const companyId = req.params.companyId as string;
    const decision = await requirePermission(req, companyId, "workforce:read");
    const csv = await svc.exportCsv(companyId);
    if (decision.groupRead) {
      await recordGroupRead(db, {
        actor: req.actor,
        targetCompanyId: companyId,
        resourceType: "workforce",
        resourceId: companyId,
        action: "workforce.export",
      });
    }
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="workforce.csv"');
    res.send(csv);
  });

  router.get("/companies/:companyId/employees/:employeeId", async (req, res) => {
    const companyId = req.params.companyId as string;
    const employeeId = req.params.employeeId as string;
    const decision = await requirePermission(req, companyId, "workforce:read");
    const employee = await svc.getEmployee(companyId, employeeId);
    if (decision.groupRead) {
      await recordGroupRead(db, {
        actor: req.actor,
        targetCompanyId: companyId,
        resourceType: "employee",
        resourceId: employeeId,
        action: "workforce.read",
      });
    }
    res.json(employee);
  });

  router.post(
    "/companies/:companyId/employees",
    validate(createEmployeeSchema),
    async (req, res) => {
      const companyId = req.params.companyId as string;
      await requirePermission(req, companyId, "workforce:manage");
      const employee = await svc.createEmployee(companyId, req.body);
      await audit(req, companyId, {
        action: "employee.created",
        employeeId: employee.id,
        details: {
          fullName: employee.fullName,
          employeeNumber: employee.employeeNumber,
          departmentId: employee.departmentId,
          employmentType: employee.employmentType,
          status: employee.status,
        },
      });
      res.status(201).json(employee);
    },
  );

  router.patch(
    "/companies/:companyId/employees/:employeeId",
    validate(updateEmployeeSchema),
    async (req, res) => {
      const companyId = req.params.companyId as string;
      const employeeId = req.params.employeeId as string;
      await requirePermission(req, companyId, "workforce:manage");
      const employee = await svc.updateEmployee(companyId, employeeId, req.body);
      await audit(req, companyId, {
        action: "employee.updated",
        employeeId: employee.id,
        details: {
          fullName: employee.fullName,
          jobTitle: employee.jobTitle,
          departmentId: employee.departmentId,
          status: employee.status,
          reportsToEmployeeId: employee.reportsToEmployeeId,
        },
      });
      res.json(employee);
    },
  );

  router.post("/companies/:companyId/employees/:employeeId/end", async (req, res) => {
    const companyId = req.params.companyId as string;
    const employeeId = req.params.employeeId as string;
    await requirePermission(req, companyId, "workforce:manage");
    const endedOn = typeof req.body?.endedOn === "string" ? req.body.endedOn : null;
    const employee = await svc.endEmployment(companyId, employeeId, endedOn);
    await audit(req, companyId, {
      action: "employee.ended",
      employeeId: employee.id,
      details: { endedOn: employee.endedOn, accessRevoked: false },
    });
    res.json(employee);
  });

  return router;
}
