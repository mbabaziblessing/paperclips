-- paperclip:migration-compat requires_staging: S2 adds unique indexes, validated foreign keys and hierarchy triggers to the S1 organisation tables. FBOS is pre-release with a single running release, so the migration is applied in one maintenance window rather than split into expand/contract.
ALTER TABLE "departments" ADD COLUMN "manager_employee_id" uuid;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "employee_number" text;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "department_id" uuid;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "work_email" text;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "phone" text;--> statement-breakpoint
CREATE UNIQUE INDEX "departments_id_company_uq" ON "departments" USING btree ("id","company_id");--> statement-breakpoint
CREATE INDEX "departments_company_manager_idx" ON "departments" USING btree ("company_id","manager_employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "employees_id_company_uq" ON "employees" USING btree ("id","company_id");--> statement-breakpoint
CREATE INDEX "employees_company_department_idx" ON "employees" USING btree ("company_id","department_id");--> statement-breakpoint
CREATE INDEX "employees_company_manager_idx" ON "employees" USING btree ("company_id","reports_to_employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "employees_company_number_uq" ON "employees" USING btree ("company_id","employee_number") WHERE "employees"."employee_number" is not null;--> statement-breakpoint
-- S2 database integrity. Children may only reference structure inside their
-- own company, and hierarchy/cycle rules are enforced even for direct SQL.
ALTER TABLE "departments" ADD CONSTRAINT "departments_parent_company_fk" FOREIGN KEY ("parent_department_id","company_id") REFERENCES "public"."departments"("id","company_id") ON DELETE set null ("parent_department_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "departments" ADD CONSTRAINT "departments_manager_company_fk" FOREIGN KEY ("manager_employee_id","company_id") REFERENCES "public"."employees"("id","company_id") ON DELETE set null ("manager_employee_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_members" ADD CONSTRAINT "department_members_department_company_fk" FOREIGN KEY ("department_id","company_id") REFERENCES "public"."departments"("id","company_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_department_company_fk" FOREIGN KEY ("department_id","company_id") REFERENCES "public"."departments"("id","company_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_manager_company_fk" FOREIGN KEY ("reports_to_employee_id","company_id") REFERENCES "public"."employees"("id","company_id") ON DELETE set null ("reports_to_employee_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_ended_requires_date" CHECK ("employees"."status" <> 'ended' or "employees"."ended_on" is not null);--> statement-breakpoint
CREATE OR REPLACE FUNCTION fbos_company_profile_parent_guard() RETURNS trigger AS $$
DECLARE parent_kind text;
BEGIN
  IF NEW.parent_company_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.entity_kind <> 'subsidiary' THEN
    RAISE EXCEPTION 'only a subsidiary may have a parent company';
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
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER "company_profiles_parent_guard" BEFORE INSERT OR UPDATE OF "parent_company_id","entity_kind" ON "company_profiles" FOR EACH ROW EXECUTE FUNCTION fbos_company_profile_parent_guard();--> statement-breakpoint
CREATE OR REPLACE FUNCTION fbos_department_parent_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.parent_department_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.parent_department_id = NEW.id THEN
    RAISE EXCEPTION 'a department cannot be its own parent';
  END IF;
  IF EXISTS (
    WITH RECURSIVE ancestors AS (
      SELECT id, parent_department_id FROM departments WHERE id = NEW.parent_department_id
      UNION ALL
      SELECT d.id, d.parent_department_id FROM departments d JOIN ancestors a ON d.id = a.parent_department_id
    )
    SELECT 1 FROM ancestors WHERE id = NEW.id
  ) THEN
    RAISE EXCEPTION 'department hierarchy cycle detected';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER "departments_parent_guard" BEFORE INSERT OR UPDATE OF "parent_department_id" ON "departments" FOR EACH ROW EXECUTE FUNCTION fbos_department_parent_guard();--> statement-breakpoint
CREATE OR REPLACE FUNCTION fbos_employee_manager_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.reports_to_employee_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.reports_to_employee_id = NEW.id THEN
    RAISE EXCEPTION 'an employee cannot report to themselves';
  END IF;
  IF EXISTS (
    WITH RECURSIVE reports AS (
      SELECT id, reports_to_employee_id FROM employees WHERE id = NEW.reports_to_employee_id
      UNION ALL
      SELECT e.id, e.reports_to_employee_id FROM employees e JOIN reports r ON e.id = r.reports_to_employee_id
    )
    SELECT 1 FROM reports WHERE id = NEW.id
  ) THEN
    RAISE EXCEPTION 'employee reporting cycle detected';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER "employees_manager_guard" BEFORE INSERT OR UPDATE OF "reports_to_employee_id" ON "employees" FOR EACH ROW EXECUTE FUNCTION fbos_employee_manager_guard();
