CREATE TABLE "company_profiles" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"entity_kind" text DEFAULT 'subsidiary' NOT NULL,
	"parent_company_id" uuid,
	"legal_name" text,
	"registration_number" text,
	"country" text DEFAULT 'UG' NOT NULL,
	"base_currency" text DEFAULT 'UGX' NOT NULL,
	"timezone" text DEFAULT 'Africa/Kampala' NOT NULL,
	"fiscal_year_start_month" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_profiles_kind_check" CHECK ("company_profiles"."entity_kind" in ('holding','subsidiary')),
	CONSTRAINT "company_profiles_not_self_parent" CHECK ("company_profiles"."parent_company_id" is null or "company_profiles"."parent_company_id" <> "company_profiles"."company_id"),
	CONSTRAINT "company_profiles_fiscal_month_check" CHECK ("company_profiles"."fiscal_year_start_month" between 1 and 12)
);
--> statement-breakpoint
CREATE TABLE "department_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"department_id" uuid NOT NULL,
	"principal_type" text NOT NULL,
	"principal_id" text NOT NULL,
	"member_role" text DEFAULT 'member' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "department_members_principal_check" CHECK ("department_members"."principal_type" in ('agent','user','employee')),
	CONSTRAINT "department_members_role_check" CHECK ("department_members"."member_role" in ('member','manager'))
);
--> statement-breakpoint
CREATE TABLE "departments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"parent_department_id" uuid,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"kind" text DEFAULT 'operating' NOT NULL,
	"description" text,
	"status" text DEFAULT 'active' NOT NULL,
	"lead_agent_id" uuid,
	"lead_user_id" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "departments_kind_check" CHECK ("departments"."kind" in ('executive','operating','support')),
	CONSTRAINT "departments_status_check" CHECK ("departments"."status" in ('active','archived')),
	CONSTRAINT "departments_single_lead" CHECK ("departments"."lead_agent_id" is null or "departments"."lead_user_id" is null)
);
--> statement-breakpoint
CREATE TABLE "employees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" text,
	"full_name" text NOT NULL,
	"job_title" text,
	"employment_type" text DEFAULT 'full_time' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"reports_to_employee_id" uuid,
	"started_on" date,
	"ended_on" date,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employees_employment_type_check" CHECK ("employees"."employment_type" in ('full_time','part_time','contract','intern')),
	CONSTRAINT "employees_status_check" CHECK ("employees"."status" in ('active','on_leave','ended')),
	CONSTRAINT "employees_dates_check" CHECK ("employees"."ended_on" is null or "employees"."started_on" is null or "employees"."ended_on" >= "employees"."started_on"),
	CONSTRAINT "employees_not_self_manager" CHECK ("employees"."reports_to_employee_id" is null or "employees"."reports_to_employee_id" <> "employees"."id")
);
--> statement-breakpoint
ALTER TABLE "company_profiles" ADD CONSTRAINT "company_profiles_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_profiles" ADD CONSTRAINT "company_profiles_parent_company_id_companies_id_fk" FOREIGN KEY ("parent_company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_members" ADD CONSTRAINT "department_members_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_members" ADD CONSTRAINT "department_members_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "departments" ADD CONSTRAINT "departments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "departments" ADD CONSTRAINT "departments_parent_department_id_departments_id_fk" FOREIGN KEY ("parent_department_id") REFERENCES "public"."departments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "departments" ADD CONSTRAINT "departments_lead_agent_id_agents_id_fk" FOREIGN KEY ("lead_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_reports_to_employee_id_employees_id_fk" FOREIGN KEY ("reports_to_employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "company_profiles_parent_idx" ON "company_profiles" USING btree ("parent_company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "company_profiles_one_holding_uq" ON "company_profiles" USING btree ("entity_kind") WHERE "company_profiles"."entity_kind" = 'holding';--> statement-breakpoint
CREATE UNIQUE INDEX "department_members_uq" ON "department_members" USING btree ("department_id","principal_type","principal_id");--> statement-breakpoint
CREATE INDEX "department_members_company_principal_idx" ON "department_members" USING btree ("company_id","principal_type","principal_id");--> statement-breakpoint
CREATE UNIQUE INDEX "departments_company_slug_uq" ON "departments" USING btree ("company_id","slug");--> statement-breakpoint
CREATE INDEX "departments_company_status_idx" ON "departments" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "departments_parent_idx" ON "departments" USING btree ("parent_department_id");--> statement-breakpoint
CREATE INDEX "employees_company_status_idx" ON "employees" USING btree ("company_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "employees_company_user_uq" ON "employees" USING btree ("company_id","user_id") WHERE "employees"."user_id" is not null;