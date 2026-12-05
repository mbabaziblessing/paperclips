import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bot, Building2, ChevronDown, ChevronRight, Crown, Network, UserRound } from "lucide-react";
import type { OrgChartCompany, OrgChartDepartment, OrgChartPerson } from "@paperclipai/shared";
import { Link, useActiveCompanyPrefix } from "@/lib/router";
import { useCompany } from "@/context/CompanyContext";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { queryKeys } from "@/lib/queryKeys";
import { fbosOrganisationApi } from "@/api/fbosOrganisation";
import { PageSkeleton } from "@/components/PageSkeleton";
import { QueryErrorState } from "@/components/QueryView";
import { FbosPageHeader } from "@/components/fbos/FbosPageHeader";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FbosAccessDenied, FbosEmpty, hasCapability, useFbosCapabilities } from "./shared";

function personPath(company: OrgChartCompany, person: OrgChartPerson, prefix: string | null): string | null {
  const base = person.principalType === "employee" ? "workforce" : "agents";
  const companyPrefix = company.issuePrefix || prefix;
  return companyPrefix ? `/${companyPrefix}/${base}/${person.id}` : null;
}

function PersonRow({
  person,
  company,
  prefix,
}: {
  person: OrgChartPerson;
  company: OrgChartCompany;
  prefix: string | null;
}) {
  const href = personPath(company, person, prefix);
  const Icon = person.principalType === "employee" ? UserRound : Bot;
  const content = (
    <span className="flex min-w-0 items-center gap-2">
      <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="truncate text-sm text-foreground">{person.fullName}</span>
      {person.jobTitle ? (
        <span className="truncate text-xs text-muted-foreground">{person.jobTitle}</span>
      ) : null}
      <Badge variant={person.principalType === "employee" ? "secondary" : "outline"} className="ml-auto shrink-0">
        {person.principalType === "employee" ? "Human" : "AI agent"}
      </Badge>
      {person.status && person.status !== "active" && person.status !== "running" ? (
        <span className="shrink-0 text-xs text-muted-foreground">{person.status.replace(/_/g, " ")}</span>
      ) : null}
    </span>
  );
  return (
    <div className="rounded-md px-2 py-1.5 hover:bg-accent/50">
      {href ? (
        <Link to={href} className="block outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {content}
        </Link>
      ) : (
        content
      )}
    </div>
  );
}

function DepartmentNode({
  node,
  company,
  prefix,
  depth,
  expanded,
  toggle,
}: {
  node: OrgChartDepartment;
  company: OrgChartCompany;
  prefix: string | null;
  depth: number;
  expanded: ReadonlySet<string>;
  toggle: (id: string) => void;
}) {
  const isOpen = expanded.has(node.id);
  const hasChildren = node.children.length > 0 || node.employees.length > 0 || node.agents.length > 0;
  return (
    <li className="min-w-0">
      <div
        className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent/50"
        style={{ paddingLeft: `${depth * 16 + 8}px` }}
      >
        <button
          type="button"
          aria-expanded={isOpen}
          aria-label={`${isOpen ? "Collapse" : "Expand"} ${node.name}`}
          className="rounded p-0.5 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => toggle(node.id)}
          disabled={!hasChildren}
        >
          {hasChildren ? (
            isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />
          ) : (
            <span className="block h-4 w-4" />
          )}
        </button>
        <Building2 className="h-4 w-4 shrink-0 text-fbos-accent" aria-hidden />
        <Link
          to={`/${company.issuePrefix}/departments?department=${node.id}`}
          className="min-w-0 truncate text-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {node.name}
        </Link>
        {node.managerName ? (
          <span className="hidden truncate text-xs text-muted-foreground sm:inline">
            Manager: {node.managerName}
          </span>
        ) : null}
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
          {node.employees.length + node.agents.length} people
        </span>
      </div>
      {isOpen ? (
        <ul className="space-y-0.5">
          {node.employees.map((person) => (
            <li key={person.id} style={{ paddingLeft: `${(depth + 1) * 16 + 8}px` }}>
              <PersonRow person={person} company={company} prefix={prefix} />
            </li>
          ))}
          {node.agents.map((person) => (
            <li key={person.id} style={{ paddingLeft: `${(depth + 1) * 16 + 8}px` }}>
              <PersonRow person={person} company={company} prefix={prefix} />
            </li>
          ))}
          {node.children.map((child) => (
            <DepartmentNode
              key={child.id}
              node={child}
              company={company}
              prefix={prefix}
              depth={depth + 1}
              expanded={expanded}
              toggle={toggle}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function CompanyCard({
  company,
  prefix,
  expanded,
  toggle,
  accent,
}: {
  company: OrgChartCompany;
  prefix: string | null;
  expanded: ReadonlySet<string>;
  toggle: (id: string) => void;
  accent?: boolean;
}) {
  const peopleCount =
    company.unassigned.length +
    company.departments.reduce(function count(total: number, node: OrgChartDepartment): number {
      return total + node.employees.length + node.agents.length + node.children.reduce(count, 0);
    }, 0);
  return (
    <Card className={accent ? "border-fbos-gold-border bg-fbos-gold-soft/40 p-4" : "p-4"}>
      <div className="flex flex-wrap items-center gap-2">
        {accent ? <Crown className="h-4 w-4 text-fbos-gold-foreground" aria-hidden /> : <Building2 className="h-4 w-4 text-fbos-accent" aria-hidden />}
        <h3 className="text-sm font-semibold text-foreground">{company.name}</h3>
        <Badge variant="outline">{company.issuePrefix}</Badge>
        <Badge variant="secondary">
          {company.entityKind === "holding"
            ? "Holding company"
            : company.entityKind === "subsidiary"
              ? "Subsidiary"
              : "Standalone business"}
        </Badge>
        <span className="ml-auto text-xs text-muted-foreground">{peopleCount} people</span>
      </div>
      {company.departments.length === 0 && company.unassigned.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No departments or people recorded yet.</p>
      ) : (
        <ul className="mt-2 space-y-0.5">
          {company.departments.map((node) => (
            <DepartmentNode
              key={node.id}
              node={node}
              company={company}
              prefix={prefix}
              depth={0}
              expanded={expanded}
              toggle={toggle}
            />
          ))}
          {company.unassigned.map((person) => (
            <li key={person.id} style={{ paddingLeft: "8px" }}>
              <PersonRow person={person} company={company} prefix={prefix} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function OrganisationChart() {
  const { selectedCompany, selectedCompanyId, loading } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const prefix = useActiveCompanyPrefix();
  const [view, setView] = useState<"group" | "company">("company");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const capabilities = useFbosCapabilities(selectedCompanyId);
  const canRead = hasCapability(capabilities.data, "companyProfile", "read");

  useEffect(() => {
    setBreadcrumbs([{ label: "Corporate Organisation" }, { label: "Organisation Chart" }]);
  }, [setBreadcrumbs]);

  const companyChart = useQuery({
    queryKey: queryKeys.fbos.orgChart(selectedCompanyId ?? "none"),
    queryFn: () => fbosOrganisationApi.getOrgChart(selectedCompanyId!),
    enabled: !!selectedCompanyId && canRead,
  });
  const groupChart = useQuery({
    queryKey: queryKeys.fbos.groupOrgChart(selectedCompanyId ?? "none"),
    queryFn: () => fbosOrganisationApi.getGroupOrgChart(selectedCompanyId ?? undefined),
    enabled: canRead && view === "group",
  });

  const toggle = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const companies = useMemo<OrgChartCompany[]>(() => {
    if (view === "group") {
      const data = groupChart.data;
      return data ? [data.holding, ...data.subsidiaries].filter((row): row is OrgChartCompany => Boolean(row)) : [];
    }
    return companyChart.data ? [companyChart.data] : [];
  }, [view, groupChart.data, companyChart.data]);

  useEffect(() => {
    // Open the top-level departments of the first company by default.
    const first = companies[0];
    if (!first) return;
    setExpanded((current) => {
      if (current.size > 0) return current;
      return new Set(first.departments.map((node) => node.id));
    });
  }, [companies]);

  if (loading || capabilities.isLoading) return <PageSkeleton variant="dashboard" />;
  if (capabilities.error) {
    return (
      <QueryErrorState
        error={capabilities.error}
        size="page"
        action="load the organisation chart"
        onRetry={() => void capabilities.refetch()}
      />
    );
  }
  if (!selectedCompanyId) {
    return <FbosEmpty title="No company selected" description="Choose a company to see its organisation." />;
  }
  if (!canRead) {
    return (
      <div className="space-y-6">
        <FbosPageHeader eyebrow="Corporate Organisation" title="Organisation Chart" />
        <FbosAccessDenied message="You do not have access to the corporate structure. Ask a company owner or administrator for access." />
      </div>
    );
  }

  const activeQuery = view === "group" ? groupChart : companyChart;

  return (
    <div className="space-y-6">
      <FbosPageHeader
        eyebrow="Corporate Organisation"
        title="Organisation Chart"
        description="The group hierarchy built from live records: the holding company, its subsidiaries, departments, managers and the people and AI agents inside them."
        actions={
          <div className="flex gap-1 rounded-md border border-border p-0.5" role="group" aria-label="Chart scope">
            <Button
              size="sm"
              variant={view === "company" ? "secondary" : "ghost"}
              onClick={() => setView("company")}
            >
              This company
            </Button>
            <Button size="sm" variant={view === "group" ? "secondary" : "ghost"} onClick={() => setView("group")}>
              <Network className="mr-1.5 h-3.5 w-3.5" />
              Group
            </Button>
          </div>
        }
      />

      {activeQuery.error ? (
        <QueryErrorState
          error={activeQuery.error}
          size="page"
          action="load the organisation chart"
          onRetry={() => void activeQuery.refetch()}
        />
      ) : activeQuery.isLoading ? (
        <PageSkeleton variant="dashboard" />
      ) : companies.length === 0 ? (
        <FbosEmpty
          title="No organisation structure yet"
          description="Departments and people appear here as soon as they are recorded for a company."
          children={
            <Button asChild size="sm" variant="outline">
              <Link to={`/${selectedCompany?.issuePrefix ?? prefix}/departments`}>Open departments</Link>
            </Button>
          }
        />
      ) : (
        <div className="space-y-4">
          {companies.map((company) => (
            <CompanyCard
              key={company.companyId}
              company={company}
              prefix={prefix}
              expanded={expanded}
              toggle={toggle}
              accent={company.entityKind === "holding"}
            />
          ))}
        </div>
      )}
    </div>
  );
}
