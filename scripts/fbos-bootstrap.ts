/**
 * Idempotent FBOS group bootstrap.
 *
 * Ensures the holding company, its subsidiaries, the executive seats and the
 * founder's access. Safe to run repeatedly: every step matches an existing row
 * before inserting, so a second run creates nothing.
 *
 * Usage:
 *   pnpm fbos:bootstrap                          # apply
 *   pnpm fbos:bootstrap --dry-run                # print the plan only
 *   pnpm fbos:bootstrap --founder <userId>
 *   pnpm fbos:bootstrap --founder <id> --grant-instance-admin
 *
 * The bootstrap recognises the companies it created by the marker stored in
 * `company_profiles.bootstrap_key`, never by name, so a customer company that
 * shares a seeded name is left alone. Instance administration is granted only in
 * local_trusted mode or with the explicit `--grant-instance-admin` flag.
 */
import { createDb } from "../packages/db/src/index.js";
import { loadConfig } from "../server/src/config.js";
import { fbosBootstrapService } from "../server/src/services/fbos-bootstrap.js";

function parseFlag(name: string): string | null {
  const index = process.argv.indexOf(name);
  if (index < 0) return null;
  const value = process.argv[index + 1];
  return value && !value.startsWith("--") ? value : null;
}

async function main() {
  const config = loadConfig();
  const dbUrl =
    process.env.DATABASE_URL?.trim()
    || config.databaseUrl
    || `postgres://paperclip:paperclip@127.0.0.1:${config.embeddedPostgresPort}/paperclip`;

  const db = createDb(dbUrl);
  const summary = await fbosBootstrapService(db).run({
    founderUserId: parseFlag("--founder") ?? undefined,
    deploymentMode: config.deploymentMode,
    dryRun: process.argv.includes("--dry-run"),
    grantInstanceAdmin: process.argv.includes("--grant-instance-admin"),
  });

  console.log(summary.dryRun ? "FBOS bootstrap plan (dry run):" : "FBOS bootstrap complete:");
  for (const company of summary.companies) {
    const state = company.created ? "create" : "exists";
    console.log(
      `- ${company.issuePrefix} ${company.name} [${state}] ` +
        `departments +${company.departmentsCreated} ` +
        `executive seats +${company.executiveSeatsCreated}`,
    );
  }
  console.log(
    `deployment=${summary.deploymentMode} founder=${summary.founderUserId}` +
      `${summary.developmentFallback ? " (development fallback)" : ""} ` +
      `memberships +${summary.membershipsCreated} ` +
      `instance_admin=${
        summary.instanceAdminSkipped
          ? "skipped (authenticated deployment; pass --grant-instance-admin to grant it)"
          : summary.instanceAdminEnsured
            ? "granted"
            : "already granted"
      }`,
  );
  await db.$client.end({ timeout: 1 });
}

void main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`FBOS bootstrap failed: ${message}`);
  process.exitCode = 1;
});
