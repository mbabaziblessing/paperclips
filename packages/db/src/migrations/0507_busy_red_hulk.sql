-- paperclip:migration-compat requires_staging: multi-tenancy removes the one-holding-company rule and adds a cross-tenant owner guard; the previous release can still write rows the new constraints reject (a second holding company, a name-matched profile), so this must ship in a maintenance deploy with a verified backup, not alongside the old release.
ALTER TABLE "company_profiles" DROP CONSTRAINT "company_profiles_kind_check";--> statement-breakpoint
DROP INDEX "company_profiles_one_holding_uq";--> statement-breakpoint
ALTER TABLE "company_profiles" ALTER COLUMN "entity_kind" SET DEFAULT 'standalone';--> statement-breakpoint
ALTER TABLE "company_profiles" ADD COLUMN "business_type" text;--> statement-breakpoint
ALTER TABLE "company_profiles" ADD COLUMN "bootstrap_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX "company_profiles_bootstrap_key_uq" ON "company_profiles" USING btree ("bootstrap_key");--> statement-breakpoint
ALTER TABLE "company_profiles" ADD CONSTRAINT "company_profiles_business_type_check" CHECK ("company_profiles"."business_type" is null or "company_profiles"."business_type" in ('landlord','shop','school','motor_dealer','other'));--> statement-breakpoint
ALTER TABLE "company_profiles" ADD CONSTRAINT "company_profiles_kind_check" CHECK ("company_profiles"."entity_kind" in ('holding','subsidiary','standalone'));--> statement-breakpoint
-- Multi-tenancy: a profile that names no parent is a standalone business, not a
-- group member. Profiles created before this migration defaulted to
-- 'subsidiary' with no parent, which the hierarchy rules below reject.
UPDATE "company_profiles" SET "entity_kind" = 'standalone', "updated_at" = now() WHERE "entity_kind" = 'subsidiary' AND "parent_company_id" IS NULL;--> statement-breakpoint
-- One holding company per database is gone: every tenant group may have its
-- own holding. What replaces it is a cross-tenant guard — a parent link is only
-- accepted between companies that share an active owner, so one customer can
-- never attach a company to another customer's group.
CREATE OR REPLACE FUNCTION fbos_company_profile_parent_guard() RETURNS trigger AS $$
DECLARE parent_kind text;
BEGIN
  IF NEW.entity_kind NOT IN ('holding','subsidiary','standalone') THEN
    RAISE EXCEPTION 'unknown company type %', NEW.entity_kind;
  END IF;
  IF NEW.entity_kind IN ('holding','standalone') AND NEW.parent_company_id IS NOT NULL THEN
    RAISE EXCEPTION 'only a subsidiary may have a parent company';
  END IF;
  IF NEW.entity_kind = 'subsidiary' AND NEW.parent_company_id IS NULL THEN
    RAISE EXCEPTION 'a subsidiary must belong to a parent company';
  END IF;
  IF NEW.parent_company_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.parent_company_id = NEW.company_id THEN
    RAISE EXCEPTION 'a company cannot be its own parent';
  END IF;
  SELECT entity_kind INTO parent_kind FROM company_profiles WHERE company_id = NEW.parent_company_id;
  IF parent_kind IS NULL THEN
    RAISE EXCEPTION 'parent company profile % does not exist', NEW.parent_company_id;
  END IF;
  IF parent_kind <> 'holding' THEN
    RAISE EXCEPTION 'a subsidiary parent must be the group holding company';
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM company_memberships child
      JOIN company_memberships parent
        ON parent.principal_type = 'user'
       AND parent.principal_id = child.principal_id
       AND parent.company_id = NEW.parent_company_id
       AND parent.membership_role = 'owner'
       AND parent.status = 'active'
     WHERE child.company_id = NEW.company_id
       AND child.principal_type = 'user'
       AND child.membership_role = 'owner'
       AND child.status = 'active'
  ) THEN
    RAISE EXCEPTION 'a parent link requires the same active owner on both companies';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
-- Mark the FBOS group the bootstrap created before markers existed. The match is
-- the exact seeded name *and* issue prefix, exactly one candidate, and only when
-- no company already holds that marker. This runs once; the function stays so a
-- staging database restored from an older dump can be marked the same way.
CREATE OR REPLACE FUNCTION fbos_backfill_bootstrap_keys() RETURNS integer AS $$
DECLARE
  seed RECORD;
  candidates integer;
  marked integer := 0;
BEGIN
  FOR seed IN
    SELECT * FROM (VALUES
      ('holding', 'Future Blessing Ltd', 'FUT'),
      ('bless-fashion-house', 'Bless Fashion House', 'BFH'),
      ('pearlmart-uganda', 'PearlMart Uganda', 'PMU'),
      ('blesspay', 'BlessPay', 'BPY'),
      ('future-blessing-cloud', 'Future Blessing Cloud', 'FBC')
    ) AS s(key, name, prefix)
  LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM company_profiles WHERE bootstrap_key = seed.key);
    SELECT count(*) INTO candidates
      FROM companies c
      JOIN company_profiles p ON p.company_id = c.id
     WHERE c.name = seed.name
       AND c.issue_prefix = seed.prefix
       AND p.bootstrap_key IS NULL;
    IF candidates = 1 THEN
      UPDATE company_profiles p
         SET bootstrap_key = seed.key, updated_at = now()
        FROM companies c
       WHERE p.company_id = c.id
         AND c.name = seed.name
         AND c.issue_prefix = seed.prefix
         AND p.bootstrap_key IS NULL;
      marked := marked + 1;
    END IF;
  END LOOP;
  RETURN marked;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
SELECT fbos_backfill_bootstrap_keys();
