import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  applyPendingMigrations,
  assets,
  authUsers,
  companies,
  companyMemberships,
  companyProfiles,
  createDb,
  instanceUserRoles,
  type Db,
} from "@paperclipai/db";
import { and, eq, sql } from "drizzle-orm";
import { MAX_WORKSPACES_PER_USER } from "@paperclipai/shared";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "../__tests__/helpers/embedded-postgres.js";
import { errorHandler } from "../middleware/error-handler.js";
import { workspacesRoutes } from "../routes/workspaces.js";
import { canActorReadAssetContent } from "./asset-content-access.js";
import { decideFbosAccess, type FbosActor } from "./fbos-access.js";
import { fbosBootstrapService } from "./fbos-bootstrap.js";
import { fbosGroupAccessService } from "./fbos-group-access.js";
import { fbosOrganisationService } from "./fbos-organisation.js";
import { workspacesService } from "./workspaces.js";

/**
 * Stage 1 tenancy: many tenants in one database.
 *
 * The rules under test are the ones that keep one customer's companies out of
 * another customer's reach: a parent link needs a shared owner, a group read
 * grant only reaches its own group, issue prefixes stay globally unique, and the
 * bootstrap only ever touches companies it marked as its own.
 */

const externalDatabaseUrl = process.env.FBOS_TEST_DATABASE_URL;
const support = externalDatabaseUrl ? { supported: true } : await getEmbeddedPostgresTestSupport();

(support.supported ? describe : describe.skip)("FBOS multi-tenant workspaces", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;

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

  async function createCompany(name: string, issuePrefix = `T${unique()}`) {
    const rows = await db
      .insert(companies)
      .values({ name, issuePrefix })
      .returning({ id: companies.id, issuePrefix: companies.issuePrefix });
    return rows[0]!;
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
    app.use("/workspaces", workspacesRoutes(db));
    app.use(errorHandler);
    return app;
  }

  // The pre-0507 seeded group, as the old bootstrap left it: five companies with
  // the seeded names and prefixes, profiles, and one founder who owns them all.
  const legacySeed = [
    { key: "holding", name: "Future Blessing Ltd", prefix: "FUT", kind: "holding" },
    { key: "bless-fashion-house", name: "Bless Fashion House", prefix: "BFH", kind: "subsidiary" },
    { key: "pearlmart-uganda", name: "PearlMart Uganda", prefix: "PMU", kind: "subsidiary" },
    { key: "blesspay", name: "BlessPay", prefix: "BPY", kind: "subsidiary" },
    { key: "future-blessing-cloud", name: "Future Blessing Cloud", prefix: "FBC", kind: "subsidiary" },
  ] as const;

  let legacyFounderId: string;
  let legacyCompanyIds: Record<string, string>;
  let customerLookalikeId: string;

  beforeAll(async () => {
    database = externalDatabaseUrl
      ? { connectionString: externalDatabaseUrl, cleanup: async () => {} }
      : await startEmbeddedPostgresTestDatabase("fbos-tenancy-");
    if (externalDatabaseUrl) await applyPendingMigrations(externalDatabaseUrl);
    db = createDb(database.connectionString);

    legacyFounderId = await createUser("Legacy Founder");

    legacyCompanyIds = {};
    for (const seed of legacySeed) {
      const company = await createCompany(seed.name, seed.prefix);
      legacyCompanyIds[seed.key] = company.id;
      // Memberships first: the parent guard needs a shared owner.
      await member(company.id, legacyFounderId, "owner");
    }
    for (const seed of legacySeed) {
      await db.insert(companyProfiles).values({
        companyId: legacyCompanyIds[seed.key]!,
        entityKind: seed.kind,
        parentCompanyId: seed.kind === "holding" ? null : legacyCompanyIds.holding!,
        legalName: seed.name,
      });
    }

    // A customer business that happens to carry the seeded name. It is not the
    // bootstrap's, and nothing may adopt it.
    const lookalike = await createCompany("Future Blessing Ltd", `FB${unique()}`);
    customerLookalikeId = lookalike.id;
    await member(customerLookalikeId, legacyFounderId, "owner");
    await db.insert(companyProfiles).values({
      companyId: customerLookalikeId,
      entityKind: "standalone",
      legalName: "Future Blessing Ltd",
    });
  }, 120_000);

  afterAll(async () => {
    await Promise.all([db?.$client.end({ timeout: 0 })]);
    await database?.cleanup();
  }, 60_000);

  describe("migration 0507: groups are per tenant", () => {
    it("allows a holding company in each of two tenant groups", async () => {
      const first = await createCompany("Alpha Holdings");
      const second = await createCompany("Beta Holdings");
      await db.insert(companyProfiles).values({ companyId: first.id, entityKind: "holding" });
      await db.insert(companyProfiles).values({ companyId: second.id, entityKind: "holding" });

      const holdings = await db
        .select({ companyId: companyProfiles.companyId })
        .from(companyProfiles)
        .where(and(eq(companyProfiles.entityKind, "holding"), eq(companyProfiles.companyId, second.id)));
      expect(holdings).toHaveLength(1);
    });

    it("keeps issue prefixes globally unique across tenants", async () => {
      const first = await createCompany("Shop One", "SHOPX");
      expect(first.issuePrefix).toBe("SHOPX");
      await expectRejectWith(createCompany("Shop Two", "SHOPX"), /duplicate key|unique/i);
    });

    it("refuses a parent link between companies that share no owner", async () => {
      const ownerA = await createUser("Owner A");
      const ownerB = await createUser("Owner B");
      const holdingA = await createCompany("Tenant A Holding");
      const companyB = await createCompany("Tenant B Business");
      await member(holdingA.id, ownerA, "owner");
      await member(companyB.id, ownerB, "owner");
      await db.insert(companyProfiles).values({ companyId: holdingA.id, entityKind: "holding" });
      await db.insert(companyProfiles).values({ companyId: companyB.id, entityKind: "standalone" });

      await expectRejectWith(
        db
          .update(companyProfiles)
          .set({ entityKind: "subsidiary", parentCompanyId: holdingA.id })
          .where(eq(companyProfiles.companyId, companyB.id)),
        /same active owner/i,
      );
    });

    it("accepts a parent link between companies that share an owner", async () => {
      const owner = await createUser("Shared Owner");
      const holding = await createCompany("Shared Holding");
      const child = await createCompany("Shared Child");
      await member(holding.id, owner, "owner");
      await member(child.id, owner, "owner");
      await db.insert(companyProfiles).values({ companyId: holding.id, entityKind: "holding" });
      await db.insert(companyProfiles).values({ companyId: child.id, entityKind: "standalone" });

      await db
        .update(companyProfiles)
        .set({ entityKind: "subsidiary", parentCompanyId: holding.id })
        .where(eq(companyProfiles.companyId, child.id));

      const row = await db
        .select({ parentCompanyId: companyProfiles.parentCompanyId })
        .from(companyProfiles)
        .where(eq(companyProfiles.companyId, child.id))
        .then((rows) => rows[0]);
      expect(row?.parentCompanyId).toBe(holding.id);
    });

    it("rejects a standalone business carrying a parent", async () => {
      const holding = await createCompany("Standalone Guard Holding");
      await db.insert(companyProfiles).values({ companyId: holding.id, entityKind: "holding" });
      const child = await createCompany("Standalone Guard Child");
      await expectRejectWith(
        db.insert(companyProfiles).values({
          companyId: child.id,
          entityKind: "standalone",
          parentCompanyId: holding.id,
        }),
        /only a subsidiary may have a parent/i,
      );
    });

    it("marks the seeded group once and leaves a lookalike customer company alone", async () => {
      const firstRun = await db.execute(sql`select fbos_backfill_bootstrap_keys() as marked`);
      expect(Number((firstRun[0] as { marked: number }).marked)).toBe(5);
      const secondRun = await db.execute(sql`select fbos_backfill_bootstrap_keys() as marked`);
      expect(Number((secondRun[0] as { marked: number }).marked)).toBe(0);

      const marked = await db
        .select({ companyId: companyProfiles.companyId, bootstrapKey: companyProfiles.bootstrapKey })
        .from(companyProfiles)
        .where(sql`${companyProfiles.bootstrapKey} is not null`);
      expect(marked).toHaveLength(5);
      expect(marked.map((row) => row.bootstrapKey).sort()).toEqual(
        legacySeed.map((seed) => seed.key).sort(),
      );

      const lookalike = await db
        .select({ bootstrapKey: companyProfiles.bootstrapKey })
        .from(companyProfiles)
        .where(eq(companyProfiles.companyId, customerLookalikeId))
        .then((rows) => rows[0]);
      expect(lookalike?.bootstrapKey).toBeNull();
    });
  });

  describe("group reads never cross tenants", () => {
    it("keeps a group:read grant inside the group that granted it", async () => {
      // The parent link needs the same active owner on both companies, so a
      // separate setup owner forms the groups. The reader then owns only the
      // holding company: its access to the child comes from the group grant.
      const setupOwner = await createUser("Group Setup Owner");
      const reader = await createUser("Tenant A Reader");
      const holdingA = await createCompany("Read A Holding");
      const childA = await createCompany("Read A Child");
      const holdingB = await createCompany("Read B Holding");
      const childB = await createCompany("Read B Child");
      for (const company of [holdingA, childA, holdingB, childB]) {
        await member(company.id, setupOwner, "owner");
      }
      await member(holdingA.id, reader, "owner");
      await db.insert(companyProfiles).values({ companyId: holdingA.id, entityKind: "holding" });
      await db.insert(companyProfiles).values({ companyId: childA.id, entityKind: "subsidiary", parentCompanyId: holdingA.id });
      await db.insert(companyProfiles).values({ companyId: holdingB.id, entityKind: "holding" });
      await db.insert(companyProfiles).values({ companyId: childB.id, entityKind: "subsidiary", parentCompanyId: holdingB.id });

      const granted = await fbosGroupAccessService(db).grant(holdingA.id, reader, null);
      expect(granted.created).toBe(true);

      const actor: FbosActor = { type: "board", source: "session", userId: reader };
      // Inside tenant A the grant applies…
      expect((await decideFbosAccess(db, actor, childA.id, "workforce:read")).groupRead).toBe(true);
      // …and tenant B is untouched: the reader is only an ordinary member there.
      const crossTenant = await decideFbosAccess(db, actor, childB.id, "workforce:read");
      expect(crossTenant.groupRead).toBe(false);
      expect(crossTenant.allowed).toBe(false);
    });

    it("refuses to attach a company to another tenant's holding through the service", async () => {
      const ownerA = await createUser("Attach Owner A");
      const ownerB = await createUser("Attach Owner B");
      const holdingA = await createCompany("Attach A Holding");
      const companyB = await createCompany("Attach B Business");
      await member(holdingA.id, ownerA, "owner");
      await member(companyB.id, ownerB, "owner");
      await db.insert(companyProfiles).values({ companyId: holdingA.id, entityKind: "holding" });
      await db.insert(companyProfiles).values({ companyId: companyB.id, entityKind: "standalone" });

      await expect(
        fbosOrganisationService(db).updateCompanyProfile(companyB.id, {
          entityKind: "subsidiary",
          parentCompanyId: holdingA.id,
        }),
      ).rejects.toThrow(/same owner|also own/i);
    });
  });

  describe("self-serve workspaces", () => {
    it("creates a standalone workspace, its profile and an owner membership", async () => {
      const owner = await createUser("Workspace Owner");
      const summary = await workspacesService(db).create({
        ownerUserId: owner,
        workspace: { name: "Nakato Hardware", businessType: "shop" },
      });

      expect(summary.name).toBe("Nakato Hardware");
      expect(summary.issuePrefix).toBe("NAK");

      const profile = await db
        .select({ entityKind: companyProfiles.entityKind, businessType: companyProfiles.businessType })
        .from(companyProfiles)
        .where(eq(companyProfiles.companyId, summary.companyId))
        .then((rows) => rows[0]);
      expect(profile).toEqual({ entityKind: "standalone", businessType: "shop" });

      const membership = await db
        .select({ role: companyMemberships.membershipRole, status: companyMemberships.status })
        .from(companyMemberships)
        .where(
          and(
            eq(companyMemberships.companyId, summary.companyId),
            eq(companyMemberships.principalId, owner),
          ),
        )
        .then((rows) => rows[0]);
      expect(membership).toEqual({ role: "owner", status: "active" });

      const audit = await db
        .select({ id: activityLog.id })
        .from(activityLog)
        .where(
          and(
            eq(activityLog.companyId, summary.companyId),
            eq(activityLog.action, "company.created"),
          ),
        );
      expect(audit.length).toBeGreaterThan(0);
    });

    it("resolves issue prefix collisions instead of failing", async () => {
      const owner = await createUser("Collision Owner");
      const first = await workspacesService(db).create({
        ownerUserId: owner,
        workspace: { name: "Shop" },
      });
      const second = await workspacesService(db).create({
        ownerUserId: owner,
        workspace: { name: "Shop" },
      });
      expect(first.issuePrefix).toBe("SHO");
      expect(second.issuePrefix).toBe("SHO2");
    });

    it("limits how many workspaces one person may create", async () => {
      const owner = await createUser("Busy Owner");
      for (let index = 0; index < MAX_WORKSPACES_PER_USER; index += 1) {
        await workspacesService(db).create({
          ownerUserId: owner,
          workspace: { name: `Limited ${index} ${unique()}` },
        });
      }
      await expect(
        workspacesService(db).create({
          ownerUserId: owner,
          workspace: { name: `One Too Many ${unique()}` },
        }),
      ).rejects.toThrow(/at most/i);
    });

    it("serves the self-serve endpoint to a signed-in person without instance admin", async () => {
      const user = await createUser("Signup Person");
      const response = await request(appFor({ type: "board", source: "session", userId: user }))
        .post("/workspaces")
        .send({ name: "Kampala Kiosk", businessType: "shop", country: "ug", baseCurrency: "ugx" })
        .expect(201);
      expect(response.body.name).toBe("Kampala Kiosk");
      expect(response.body.entityKind).toBe("standalone");
      expect(response.body.businessType).toBe("shop");

      const admin = await db
        .select({ id: instanceUserRoles.id })
        .from(instanceUserRoles)
        .where(eq(instanceUserRoles.userId, user));
      expect(admin).toHaveLength(0);
    });

    it("refuses an anonymous caller", async () => {
      await request(appFor({ type: "none" }))
        .post("/workspaces")
        .send({ name: "Anonymous Shop" })
        .expect(401);
    });

    it("rate limits a burst of workspace creation", async () => {
      const user = await createUser("Burst Person");
      const app = appFor({ type: "board", source: "session", userId: user });
      const statuses: number[] = [];
      for (let index = 0; index < 6; index += 1) {
        const response = await request(app)
          .post("/workspaces")
          .send({ name: `Burst ${index} ${unique()}` });
        statuses.push(response.status);
      }
      expect(statuses.slice(0, 5).every((status) => status === 201)).toBe(true);
      expect(statuses[5]).toBe(429);
    });
  });

  describe("bootstrap keeps the seeded group working", () => {
    it("recognises the marked group, creates nothing and stays idempotent", async () => {
      const before = await db.select({ id: companies.id }).from(companies);

      const first = await fbosBootstrapService(db).run({ deploymentMode: "local_trusted" });
      expect(first.companies.every((company) => company.created === false)).toBe(true);
      expect(first.companies.map((company) => company.companyId).sort()).toEqual(
        legacySeed.map((seed) => legacyCompanyIds[seed.key]!).sort(),
      );

      const second = await fbosBootstrapService(db).run({ deploymentMode: "local_trusted" });
      expect(second.companies.every((company) => company.created === false)).toBe(true);
      expect(second.membershipsCreated).toBe(0);

      const after = await db.select({ id: companies.id }).from(companies);
      expect(after.length).toBe(before.length);
    });

    it("never adopts or renames a customer company that shares a seeded name", async () => {
      const lookalike = await db
        .select({ id: companies.id, name: companies.name, issuePrefix: companies.issuePrefix })
        .from(companies)
        .where(eq(companies.id, customerLookalikeId))
        .then((rows) => rows[0]);
      expect(lookalike?.name).toBe("Future Blessing Ltd");
      expect(lookalike?.issuePrefix.startsWith("FB")).toBe(true);
      expect(lookalike?.issuePrefix).not.toBe("FUT");
    });

    it("still builds the group org chart for the seeded holding company", async () => {
      const chart = await fbosOrganisationService(db).buildGroupOrgChart({
        companyId: legacyCompanyIds.holding!,
      });
      expect(chart.holding?.companyId).toBe(legacyCompanyIds.holding);
      expect(chart.subsidiaries.map((company) => company.companyId).sort()).toEqual(
        legacySeed
          .filter((seed) => seed.kind === "subsidiary")
          .map((seed) => legacyCompanyIds[seed.key]!)
          .sort(),
      );
    });
  });

  describe("files stay inside their tenant", () => {
    it("serves an asset only to a member of the company that owns it", async () => {
      const ownerA = await createUser("File Owner A");
      const ownerB = await createUser("File Owner B");
      const companyA = await createCompany("File Tenant A");
      const companyB = await createCompany("File Tenant B");
      await member(companyA.id, ownerA, "owner");
      await member(companyB.id, ownerB, "owner");

      const asset = await db
        .insert(assets)
        .values({
          companyId: companyA.id,
          provider: "local",
          objectKey: `${companyA.id}/branding/logo.png`,
          contentType: "image/png",
          byteSize: 128,
          sha256: "0".repeat(64),
          createdByUserId: ownerA,
        })
        .returning()
        .then((rows) => rows[0]!);

      // A member of another tenant, even with their own company in scope, is
      // refused: the asset's company is not one they belong to.
      const crossTenant = await canActorReadAssetContent(
        db,
        { type: "board", userId: ownerB, companyIds: [companyB.id], source: "session" },
        asset,
      );
      expect(crossTenant).toBe(false);

      // The owning tenant can read it.
      const sameTenant = await canActorReadAssetContent(
        db,
        { type: "board", userId: ownerA, companyIds: [companyA.id], source: "session" },
        asset,
      );
      expect(sameTenant).toBe(true);
    });
  });
});
