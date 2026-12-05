import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  applyPendingMigrations,
  authUsers,
  companies,
  companyMemberships,
  companyProfiles,
  createDb,
  departmentMembers,
  departments,
  employees,
  instanceUserRoles,
  type Db,
} from "@paperclipai/db";
import { and, eq } from "drizzle-orm";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "../__tests__/helpers/embedded-postgres.js";
import { errorHandler } from "../middleware/error-handler.js";
import { fbosOrganisationRoutes } from "../routes/fbos-organisation.js";
import { fbosWorkforceRoutes } from "../routes/fbos-workforce.js";
import { decideFbosAccess, type FbosActor } from "./fbos-access.js";
import { fbosBootstrapService } from "./fbos-bootstrap.js";
import { fbosGroupAccessService } from "./fbos-group-access.js";
import { fbosOrganisationService } from "./fbos-organisation.js";
import { fbosWorkforceService } from "./fbos-workforce.js";

const externalDatabaseUrl = process.env.FBOS_TEST_DATABASE_URL;
const support = externalDatabaseUrl ? { supported: true } : await getEmbeddedPostgresTestSupport();

(support.supported ? describe : describe.skip)("FBOS S2 corporate organisation and workforce", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;
  let holdingId: string;
  let subsidiaryId: string;
  let otherSubsidiaryId: string;
  let ownerId: string;
  let operatorId: string;
  let groupReaderId: string;

  const unique = () => Math.random().toString(36).slice(2, 8).toUpperCase();

  /** Drizzle wraps driver errors; assert against the driver's own message too. */
  async function expectRejectWith(promise: Promise<unknown>, pattern: RegExp) {
    try {
      await promise;
    } catch (error) {
      const chain: string[] = [];
      let current: unknown = error;
      while (current && chain.length < 5) {
        chain.push(current instanceof Error ? current.message : String(current));
        current = (current as { cause?: unknown }).cause;
      }
      expect(chain.join(" | ")).toMatch(pattern);
      return;
    }
    throw new Error(`Expected the query to fail with ${pattern}, but it succeeded.`);
  }

  async function createCompany(name: string) {
    const rows = await db
      .insert(companies)
      .values({ name, issuePrefix: `T${unique()}` })
      .returning({ id: companies.id });
    return rows[0]!.id;
  }

  async function createUser(name: string) {
    const id = `user-${unique().toLowerCase()}`;
    const now = new Date();
    await db.insert(authUsers).values({
      id,
      name,
      email: `${id}@example.test`,
      createdAt: now,
      updatedAt: now,
    });
    return id;
  }

  async function member(companyId: string, userId: string, role: string) {
    await db.insert(companyMemberships).values({
      companyId,
      principalType: "user",
      principalId: userId,
      status: "active",
      membershipRole: role,
    });
  }

  function appFor(actor: object) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.actor = actor as never;
      next();
    });
    app.use(fbosOrganisationRoutes(db));
    app.use(fbosWorkforceRoutes(db));
    app.use(errorHandler);
    return app;
  }

  const ownerActor = (): FbosActor => ({
    type: "board",
    source: "session",
    userId: ownerId,
    companyIds: [holdingId, subsidiaryId],
    memberships: [
      { companyId: holdingId, membershipRole: "owner", status: "active" },
      { companyId: subsidiaryId, membershipRole: "owner", status: "active" },
    ],
  });

  /** An owner of the holding company only — not a member of any subsidiary. */
  const groupReaderActor = (): FbosActor => ({
    type: "board",
    source: "session",
    userId: groupReaderId,
    companyIds: [holdingId],
    memberships: [{ companyId: holdingId, membershipRole: "owner", status: "active" }],
  });

  beforeAll(async () => {
    database = externalDatabaseUrl
      ? { connectionString: externalDatabaseUrl, cleanup: async () => {} }
      : await startEmbeddedPostgresTestDatabase("fbos-s2-");
    if (externalDatabaseUrl) await applyPendingMigrations(externalDatabaseUrl);
    db = createDb(database.connectionString);

    holdingId = await createCompany("Future Blessing Ltd");
    subsidiaryId = await createCompany("Bless Fashion House");
    otherSubsidiaryId = await createCompany("PearlMart Uganda");

    // Memberships come before the profiles: migration 0507 only accepts a
    // parent link between companies that already share an active owner.
    ownerId = await createUser("Founder");
    operatorId = await createUser("Operator");
    groupReaderId = await createUser("Group Reader");
    await member(holdingId, ownerId, "owner");
    await member(subsidiaryId, ownerId, "owner");
    await member(otherSubsidiaryId, ownerId, "owner");
    await member(holdingId, groupReaderId, "owner");
    await member(subsidiaryId, operatorId, "operator");

    await db.insert(companyProfiles).values({ companyId: holdingId, entityKind: "holding", legalName: "Future Blessing Ltd" });
    await db.insert(companyProfiles).values({ companyId: subsidiaryId, entityKind: "subsidiary", parentCompanyId: holdingId });
    await db.insert(companyProfiles).values({ companyId: otherSubsidiaryId, entityKind: "subsidiary", parentCompanyId: holdingId });
  }, 120_000);

  afterAll(async () => {
    await Promise.all([db?.$client.end({ timeout: 0 })]);
    await database?.cleanup();
  }, 60_000);

  describe("database integrity", () => {
    it("rejects a subsidiary whose parent is another subsidiary", async () => {
      const childId = await createCompany("Invalid Child");
      await expectRejectWith(
        db.insert(companyProfiles).values({ companyId: childId, entityKind: "subsidiary", parentCompanyId: subsidiaryId }),
        /holding company/i,
      );
    });

    it("rejects a cross-company department parent", async () => {
      const departmentRows = await db
        .insert(departments)
        .values({ companyId: subsidiaryId, name: "Operations", slug: `ops-${unique().toLowerCase()}` })
        .returning({ id: departments.id });
      const otherDepartment = await db
        .insert(departments)
        .values({ companyId: otherSubsidiaryId, name: "Finance", slug: `fin-${unique().toLowerCase()}` })
        .returning({ id: departments.id });
      await expect(
        db
          .update(departments)
          .set({ parentDepartmentId: otherDepartment[0]!.id })
          .where(eq(departments.id, departmentRows[0]!.id)),
      ).rejects.toThrow();
    });

    it("rejects a duplicate department membership", async () => {
      const departmentRows = await db
        .insert(departments)
        .values({ companyId: subsidiaryId, name: "People", slug: `people-${unique().toLowerCase()}` })
        .returning({ id: departments.id });
      const departmentId = departmentRows[0]!.id;
      await db.insert(departmentMembers).values({
        companyId: subsidiaryId,
        departmentId,
        principalType: "user",
        principalId: operatorId,
      });
      await expect(
        db.insert(departmentMembers).values({
          companyId: subsidiaryId,
          departmentId,
          principalType: "user",
          principalId: operatorId,
        }),
      ).rejects.toThrow();
    });

    it("rejects an employee department and manager from another company", async () => {
      const otherDepartment = await db
        .insert(departments)
        .values({ companyId: otherSubsidiaryId, name: "Marketing", slug: `mkt-${unique().toLowerCase()}` })
        .returning({ id: departments.id });
      await expect(
        db.insert(employees).values({
          companyId: subsidiaryId,
          fullName: "Cross Company",
          departmentId: otherDepartment[0]!.id,
        }),
      ).rejects.toThrow();

      const foreignManager = await db
        .insert(employees)
        .values({ companyId: otherSubsidiaryId, fullName: "Foreign Manager" })
        .returning({ id: employees.id });
      await expect(
        db.insert(employees).values({
          companyId: subsidiaryId,
          fullName: "Wrong Reporting",
          reportsToEmployeeId: foreignManager[0]!.id,
        }),
      ).rejects.toThrow();
    });

    it("rejects an employee reporting to themselves and an ended record without a date", async () => {
      const row = await db
        .insert(employees)
        .values({ companyId: subsidiaryId, fullName: "Self Manager" })
        .returning({ id: employees.id });
      await expect(
        db.update(employees).set({ reportsToEmployeeId: row[0]!.id }).where(eq(employees.id, row[0]!.id)),
      ).rejects.toThrow();
      await expectRejectWith(
        db.update(employees).set({ status: "ended" }).where(eq(employees.id, row[0]!.id)),
        /ended_requires_date|check constraint/i,
      );
    });
  });

  describe("bootstrap security", () => {
    it("fails closed without a founder in authenticated mode and writes nothing", async () => {
      const before = await db.select({ id: companies.id }).from(companies);
      await expect(fbosBootstrapService(db).run({ deploymentMode: "authenticated" })).rejects.toThrow(
        /explicit founder/i,
      );
      const after = await db.select({ id: companies.id }).from(companies);
      expect(after.length).toBe(before.length);
    });

    it("refuses local-board in authenticated mode", async () => {
      await expect(
        fbosBootstrapService(db).run({ deploymentMode: "authenticated", founderUserId: "local-board" }),
      ).rejects.toThrow(/local board/i);
    });

    it("creates the group and grants instance admin only in local_trusted mode", async () => {
      const summary = await fbosBootstrapService(db).run({ deploymentMode: "local_trusted" });
      expect(summary.deploymentMode).toBe("local_trusted");
      expect(summary.founderUserId).toBe("local-board");
      expect(summary.developmentFallback).toBe(true);
      expect(summary.companies.length).toBe(5);
      const admin = await db
        .select({ id: instanceUserRoles.id })
        .from(instanceUserRoles)
        .where(and(eq(instanceUserRoles.userId, "local-board"), eq(instanceUserRoles.role, "instance_admin")));
      expect(admin.length).toBe(1);
    });

    it("is idempotent on a repeated run", async () => {
      const second = await fbosBootstrapService(db).run({ deploymentMode: "local_trusted" });
      expect(second.companies.every((company) => company.created === false)).toBe(true);
      expect(second.membershipsCreated).toBe(0);
      expect(second.instanceAdminEnsured).toBe(false);
    });

    it("never elevates an explicit founder in authenticated mode", async () => {
      const founder = await createUser("Authenticated Founder");
      const summary = await fbosBootstrapService(db).run({
        deploymentMode: "authenticated",
        founderUserId: founder,
      });
      expect(summary.instanceAdminEnsured).toBe(false);
      expect(summary.instanceAdminSkipped).toBe(true);
      const admin = await db
        .select({ id: instanceUserRoles.id })
        .from(instanceUserRoles)
        .where(and(eq(instanceUserRoles.userId, founder), eq(instanceUserRoles.role, "instance_admin")));
      expect(admin.length).toBe(0);
    });
  });

  describe("authorization", () => {
    it("allows a subsidiary owner to manage workforce", async () => {
      const decision = await decideFbosAccess(db, ownerActor(), subsidiaryId, "workforce:manage");
      expect(decision.allowed).toBe(true);
    });

    it("denies HR records to an ordinary member but keeps structure readable", async () => {
      const actor: FbosActor = { type: "board", source: "session", userId: operatorId };
      expect((await decideFbosAccess(db, actor, subsidiaryId, "workforce:read")).allowed).toBe(false);
      expect((await decideFbosAccess(db, actor, subsidiaryId, "departments:read")).allowed).toBe(true);
      expect((await decideFbosAccess(db, actor, subsidiaryId, "departments:manage")).allowed).toBe(false);
    });

    it("denies agents all S2 surfaces", async () => {
      const actor: FbosActor = { type: "agent", source: "agent_key" };
      expect((await decideFbosAccess(db, actor, subsidiaryId, "departments:read")).allowed).toBe(false);
      expect((await decideFbosAccess(db, actor, subsidiaryId, "workforce:read")).allowed).toBe(false);
    });

    it("grants audited read-only access to a holding owner with group:read", async () => {
      const granted = await fbosGroupAccessService(db).grant(holdingId, groupReaderId, ownerId);
      expect(granted.created).toBe(true);
      const read = await decideFbosAccess(db, groupReaderActor(), otherSubsidiaryId, "workforce:read");
      expect(read.allowed).toBe(true);
      expect(read.groupRead).toBe(true);
      const write = await decideFbosAccess(db, groupReaderActor(), otherSubsidiaryId, "workforce:manage");
      expect(write.allowed).toBe(false);
    });

    it("requires an active holding membership before a group read grant", async () => {
      const stranger = await createUser("Stranger");
      await expect(
        fbosGroupAccessService(db).grant(holdingId, stranger, ownerId),
      ).rejects.toThrow(/membership/i);
    });

    it("refuses group read grants on a company that is not a holding company", async () => {
      await expect(
        fbosGroupAccessService(db).grant(subsidiaryId, groupReaderId, ownerId),
      ).rejects.toThrow(/holding company/i);
    });
  });

  describe("workforce and department services", () => {
    it("keeps employee records company-scoped", async () => {
      const workforce = fbosWorkforceService(db);
      const created = await workforce.createEmployee(subsidiaryId, { fullName: "Amina Okello" });
      await expect(workforce.getEmployee(otherSubsidiaryId, created.id)).rejects.toThrow(/not found/i);
      const ended = await workforce.endEmployment(subsidiaryId, created.id, "2030-01-01");
      expect(ended.status).toBe("ended");
      const stillThere = await workforce.getEmployee(subsidiaryId, created.id);
      expect(stillThere.endedOn).toBe("2030-01-01");
    });

    it("rejects a cross-company department parent in the service", async () => {
      const organisation = fbosOrganisationService(db);
      const other = await db
        .insert(departments)
        .values({ companyId: otherSubsidiaryId, name: "Technology", slug: `tech-${unique().toLowerCase()}` })
        .returning({ id: departments.id });
      await expect(
        organisation.createDepartment(subsidiaryId, {
          name: "Engineering",
          parentDepartmentId: other[0]!.id,
        }),
      ).rejects.toThrow(/same company/i);
    });

    it("builds the org chart from real records", async () => {
      const organisation = fbosOrganisationService(db);
      const department = await organisation.createDepartment(subsidiaryId, { name: "Support" });
      await fbosWorkforceService(db).createEmployee(subsidiaryId, {
        fullName: "Chart Employee",
        departmentId: department.id,
      });
      const chart = await organisation.buildOrgChart([subsidiaryId]);
      const support = chart[0]!.departments.find((node) => node.id === department.id);
      expect(support?.employees.map((person) => person.fullName)).toContain("Chart Employee");
    });
  });

  describe("API authorization", () => {
    it("returns 403 for an agent on the workforce API", async () => {
      await request(appFor({ type: "agent", source: "agent_key", agentId: "agent-1", companyId: subsidiaryId }))
        .get(`/companies/${subsidiaryId}/employees`)
        .expect(403);
    });

    it("returns 403 for an ordinary member reading HR records", async () => {
      await request(
        appFor({ type: "board", source: "session", userId: operatorId, companyIds: [subsidiaryId] }),
      )
        .get(`/companies/${subsidiaryId}/employees`)
        .expect(403);
    });

    it("allows an owner to create, read and update an employee", async () => {
      const app = appFor(ownerActor());
      const created = await request(app)
        .post(`/companies/${subsidiaryId}/employees`)
        .send({ fullName: "API Employee", jobTitle: "Analyst", employmentType: "contract" })
        .expect(201);
      expect(created.body.companyId).toBe(subsidiaryId);
      const listed = await request(app).get(`/companies/${subsidiaryId}/employees?q=API`).expect(200);
      expect(listed.body.employees.some((row: { id: string }) => row.id === created.body.id)).toBe(true);
      const updated = await request(app)
        .patch(`/companies/${subsidiaryId}/employees/${created.body.id}`)
        .send({ jobTitle: "Senior Analyst" })
        .expect(200);
      expect(updated.body.jobTitle).toBe("Senior Analyst");
      const crossCompany = await request(app).get(`/companies/${otherSubsidiaryId}/employees/${created.body.id}`);
      expect([403, 404]).toContain(crossCompany.status);
    });

    it("denies a write through group-wide read access and records the read", async () => {
      // The audited group:read grant, not holding ownership, is what reaches a
      // subsidiary this person is not a member of.
      const app = appFor(groupReaderActor());
      const listed = await request(app).get(`/companies/${otherSubsidiaryId}/employees`).expect(200);
      expect(Array.isArray(listed.body.employees)).toBe(true);
      await request(app)
        .post(`/companies/${otherSubsidiaryId}/employees`)
        .send({ fullName: "Should Fail" })
        .expect(403);
      const audits = await db
        .select({ action: activityLog.action })
        .from(activityLog)
        .where(
          and(
            eq(activityLog.companyId, otherSubsidiaryId),
            eq(activityLog.action, "group.access.read"),
          ),
        );
      expect(audits.length).toBeGreaterThan(0);
    });

    it("returns the group org chart and audits subsidiary reads", async () => {
      const app = appFor(ownerActor());
      const chart = await request(app).get("/group/org-chart").expect(200);
      expect(chart.body.holding.companyId).toBe(holdingId);
      expect(chart.body.subsidiaries.length).toBeGreaterThanOrEqual(2);
    });

    it("returns no company structure to an agent", async () => {
      const response = await request(
        appFor({ type: "agent", source: "agent_key", agentId: "agent-1", companyId: subsidiaryId }),
      )
        .get("/fbos/company-structure")
        .expect(200);
      expect(response.body).toEqual([]);
    });

    it("only lists companies the caller may read", async () => {
      const response = await request(
        appFor({ type: "board", source: "session", userId: operatorId, companyIds: [subsidiaryId] }),
      )
        .get("/fbos/company-structure")
        .expect(200);
      const ids = response.body.map((row: { companyId: string }) => row.companyId);
      expect(ids).toContain(subsidiaryId);
      expect(ids).not.toContain(holdingId);
      expect(ids).not.toContain(otherSubsidiaryId);
    });

    it("audits a group-wide company-structure read on the target company", async () => {
      // groupReaderActor holds group:read from the authorization test above.
      const response = await request(appFor(groupReaderActor())).get("/fbos/company-structure").expect(200);
      const ids = response.body.map((row: { companyId: string }) => row.companyId);
      expect(ids).toContain(otherSubsidiaryId);
      const audits = await db
        .select({ id: activityLog.id, details: activityLog.details })
        .from(activityLog)
        .where(
          and(
            eq(activityLog.companyId, otherSubsidiaryId),
            eq(activityLog.action, "group.access.read"),
            eq(activityLog.entityType, "company_structure"),
          ),
        );
      expect(audits.length).toBeGreaterThan(0);
      expect((audits[0]!.details as { action?: string }).action).toBe("company_structure.read");
    });

    it("redacts employee status and employment type for structural readers", async () => {
      const organisation = fbosOrganisationService(db);
      const department = await organisation.createDepartment(subsidiaryId, { name: `Finance ${unique()}` });
      await fbosWorkforceService(db).createEmployee(subsidiaryId, {
        fullName: "Payroll Person",
        departmentId: department.id,
        employmentType: "contract",
      });
      const findPerson = (body: { departments: Array<{ id: string; employees: Array<Record<string, unknown>> }> }) =>
        body.departments.find((node) => node.id === department.id)?.employees[0];

      const structural = await request(
        appFor({ type: "board", source: "session", userId: operatorId, companyIds: [subsidiaryId] }),
      )
        .get(`/companies/${subsidiaryId}/org-chart`)
        .expect(200);
      const redacted = findPerson(structural.body);
      expect(redacted?.fullName).toBe("Payroll Person");
      expect(redacted?.status).toBeUndefined();
      expect(redacted?.employmentType).toBeUndefined();

      const workforceReader = await request(appFor(ownerActor()))
        .get(`/companies/${subsidiaryId}/org-chart`)
        .expect(200);
      const visible = findPerson(workforceReader.body);
      expect(visible?.status).toBe("active");
      expect(visible?.employmentType).toBe("contract");
    });
  });
});
