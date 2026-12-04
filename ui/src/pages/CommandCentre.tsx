import { useEffect, useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import type { ActivityEvent, Approval, Company, DashboardSummary, Project } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Building2,
  CalendarClock,
  CircleCheckBig,
  FolderKanban,
  ListChecks,
  RefreshCw,
  ShieldCheck,
  Users,
  Wallet,
} from "lucide-react";
import { useCompany } from "../context/CompanyContext";
import { useBreadcrumbs } from "../context/BreadcrumbContext";
import { useDialogActions } from "../context/DialogContext";
import { dashboardApi } from "../api/dashboard";
import { projectsApi } from "../api/projects";
import { accessApi } from "../api/access";
import { approvalsApi } from "../api/approvals";
import { activityApi } from "../api/activity";
import { PageSkeleton } from "../components/PageSkeleton";
import { QueryErrorState } from "../components/QueryView";
import { EmptyState } from "../components/EmptyState";
import { MetricCard } from "../components/MetricCard";
import { ActivityList } from "../components/ActivityList";
import { ChartCard, RunActivityChart } from "../components/ActivityCharts";
import { FbosPageHeader } from "../components/fbos/FbosPageHeader";
import { approvalSubject, typeLabel } from "../components/ApprovalPayload";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn, formatCents } from "../lib/utils";
import { timeAgo } from "../lib/timeAgo";
import { FBOS_PARENT_COMPANY } from "../lib/fbos";
import {
  partialNote,
  sumAvailable,
  summarizeAvailability,
  type Availability,
  type MaybeNumber,
  type SourceState,
} from "../lib/data-availability";

const ACTIVE_PROJECT_STATUSES = new Set(["planned", "in_progress"]);

interface CompanyRollup {
  company: Company;
  summary: DashboardSummary | null;
  summaryError: boolean;
  projects: Project[];
  projectsError: boolean;
  memberCount: number | null;
  approvals: Approval[];
  approvalsError: boolean;
}

function mergeRunActivity(rollups: CompanyRollup[]): DashboardSummary["runActivity"] {
  const byDate = new Map<string, DashboardSummary["runActivity"][number]>();
  for (const rollup of rollups) {
    for (const day of rollup.summary?.runActivity ?? []) {
      const existing = byDate.get(day.date);
      if (!existing) {
        byDate.set(day.date, { ...day, failedByErrorCode: { ...day.failedByErrorCode } });
        continue;
      }
      existing.succeeded += day.succeeded;
      existing.failed += day.failed;
      existing.recovered += day.recovered;
      existing.other += day.other;
      existing.total += day.total;
      for (const [code, count] of Object.entries(day.failedByErrorCode)) {
        existing.failedByErrorCode[code] = (existing.failedByErrorCode[code] ?? 0) + count;
      }
    }
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

function mergeActivity(lists: Array<ActivityEvent[] | undefined>): ActivityEvent[] {
  const byId = new Map<string, ActivityEvent>();
  for (const list of lists) {
    for (const event of list ?? []) byId.set(event.id, event);
  }
  return Array.from(byId.values())
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 8);
}

function companyStatusTone(status: Company["status"]): "default" | "secondary" | "outline" {
  if (status === "active") return "default";
  if (status === "paused") return "secondary";
  return "outline";
}

/** A real figure, or an explicit placeholder — never a fabricated zero. */
function metricValue(value: MaybeNumber, availability: Availability): string | number {
  if (value !== null) return value;
  return availability === "loading" ? "…" : "—";
}

function availabilityDescription(
  availability: Availability,
  loaded: number,
  total: number,
  normal: string,
): string {
  if (availability === "loading") return "Loading…";
  if (availability === "unavailable") return "Unavailable — retry";
  return partialNote(availability, loaded, total) ?? normal;
}

export function CommandCentre() {
  const { companies, selectedCompany, loading, error, retryCompanies } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const { openNewIssue, openOnboarding } = useDialogActions();
  const companyIds = useMemo(() => companies.map((company) => company.id), [companies]);

  useEffect(() => {
    setBreadcrumbs([{ label: "Command Centre" }]);
  }, [setBreadcrumbs]);

  const summaryQueries = useQueries({
    queries: companyIds.map((companyId) => ({
      queryKey: ["fbos", "company-summary", companyId],
      queryFn: () => dashboardApi.summary(companyId),
      staleTime: 30_000,
      retry: 1,
    })),
  });
  const projectQueries = useQueries({
    queries: companyIds.map((companyId) => ({
      queryKey: ["fbos", "company-projects", companyId],
      queryFn: () => projectsApi.list(companyId),
      staleTime: 30_000,
      retry: 1,
    })),
  });
  const memberQueries = useQueries({
    queries: companyIds.map((companyId) => ({
      queryKey: ["fbos", "company-members", companyId],
      queryFn: () => accessApi.listMembers(companyId),
      staleTime: 60_000,
      retry: false,
    })),
  });
  const approvalQueries = useQueries({
    queries: companyIds.map((companyId) => ({
      queryKey: ["fbos", "company-pending-approvals", companyId],
      queryFn: () => approvalsApi.list(companyId, "pending"),
      staleTime: 30_000,
      retry: 1,
    })),
  });
  const activityQueries = useQueries({
    queries: companyIds.map((companyId) => ({
      queryKey: ["fbos", "company-activity", companyId],
      queryFn: () => activityApi.list(companyId, { limit: 5 }),
      staleTime: 30_000,
      retry: 1,
    })),
  });

  // Per-source availability. A source is "unavailable" only when no company
  // answered, and "partial" when some did — a distinction the UI must keep.
  const toStates = (queries: Array<{ isLoading: boolean; isError: boolean; data: unknown }>): SourceState[] =>
    queries.map((query) => ({
      isLoading: query.isLoading,
      isError: query.isError,
      hasData: query.data !== undefined,
    }));
  const summaryAvailability = summarizeAvailability(toStates(summaryQueries));
  const projectAvailability = summarizeAvailability(toStates(projectQueries));
  const memberAvailability = summarizeAvailability(toStates(memberQueries));
  const approvalAvailability = summarizeAvailability(toStates(approvalQueries));
  const activityAvailability = summarizeAvailability(toStates(activityQueries));

  const rollups: CompanyRollup[] = companies.map((company, index) => ({
    company,
    summary: summaryQueries[index]?.data ?? null,
    summaryError: summaryQueries[index]?.isError ?? false,
    projects: projectQueries[index]?.data ?? [],
    projectsError: projectQueries[index]?.isError ?? false,
    memberCount: memberQueries[index]?.data
      ? memberQueries[index]!.data!.members.filter((member) => member.status === "active").length
      : null,
    approvals: approvalQueries[index]?.data ?? [],
    approvalsError: approvalQueries[index]?.isError ?? false,
  }));

  const loadedSummaries = rollups.flatMap((rollup) => (rollup.summary ? [rollup.summary] : []));
  const loadedProjectRollups = rollups.filter((_, index) => projectQueries[index]?.data !== undefined);
  const loadedMemberCounts = rollups.flatMap((rollup) => (rollup.memberCount !== null ? [rollup.memberCount] : []));

  const totals = (() => {
    const projects = loadedProjectRollups.flatMap((rollup) => rollup.projects);
    const activeProjects = projectAvailability === "ready" || projectAvailability === "partial"
      ? projects.filter((project) => ACTIVE_PROJECT_STATUSES.has(project.status)).length
      : null;
    const spendCents = sumAvailable(loadedSummaries, (summary) => summary.costs.monthSpendCents);
    const budgetCents = sumAvailable(loadedSummaries, (summary) => summary.costs.monthBudgetCents);
    return {
      companies: companies.length,
      activeProjects,
      openTasks: sumAvailable(loadedSummaries, (summary) => summary.tasks.open),
      completedTasks: sumAvailable(loadedSummaries, (summary) => summary.tasks.done),
      activeAgents: sumAvailable(loadedSummaries, (summary) => summary.agents.active + summary.agents.running),
      people: sumAvailable(loadedMemberCounts, (count) => count),
      pendingApprovals: sumAvailable(loadedSummaries, (summary) => summary.pendingApprovals),
      spendCents,
      budgetCents,
      utilisation: spendCents !== null && budgetCents !== null && budgetCents > 0
        ? Math.round((spendCents / budgetCents) * 100)
        : null,
      blockedTasks: sumAvailable(loadedSummaries, (summary) => summary.tasks.blocked),
      failedAgents: sumAvailable(loadedSummaries, (summary) => summary.agents.error),
      activeIncidents: sumAvailable(loadedSummaries, (summary) => summary.budgets.activeIncidents),
    };
  })();

  const taskSegments = (() => {
    const open = totals.openTasks;
    const inProgress = sumAvailable(loadedSummaries, (summary) => summary.tasks.inProgress);
    const blocked = totals.blockedTasks;
    const done = totals.completedTasks;
    const all = (open ?? 0) + (inProgress ?? 0) + (blocked ?? 0) + (done ?? 0);
    return [
      { key: "open", label: "Open", value: open, className: "bg-chart-1" },
      { key: "inProgress", label: "In progress", value: inProgress, className: "bg-chart-2" },
      { key: "blocked", label: "Blocked", value: blocked, className: "bg-chart-4" },
      { key: "done", label: "Completed", value: done, className: "bg-chart-3" },
    ].map((segment) => ({ ...segment, percent: all > 0 && segment.value !== null ? (segment.value / all) * 100 : 0 }));
  })();

  const pendingApprovals = rollups
    .flatMap((rollup) => rollup.approvals.map((approval) => ({ approval, company: rollup.company })))
    .sort((a, b) => new Date(a.approval.createdAt).getTime() - new Date(b.approval.createdAt).getTime())
    .slice(0, 5);

  const activity = mergeActivity(activityQueries.map((query) => query.data));
  const runActivity = mergeRunActivity(rollups);
  const summaryLoading = summaryAvailability === "loading";
  const summaryUnavailable = summaryAvailability === "unavailable";

  const degradedSources = [
    { label: "company summaries", availability: summaryAvailability },
    { label: "projects", availability: projectAvailability },
    { label: "members", availability: memberAvailability },
    { label: "approvals", availability: approvalAvailability },
    { label: "activity", availability: activityAvailability },
  ].filter((source) => source.availability === "partial" || source.availability === "unavailable");

  const retryFailed = () => {
    for (const query of [
      ...summaryQueries,
      ...projectQueries,
      ...memberQueries,
      ...approvalQueries,
      ...activityQueries,
    ]) {
      if (query.isError) void query.refetch();
    }
  };

  if (loading) return <PageSkeleton variant="dashboard" />;
  if (error) {
    return <QueryErrorState error={error} size="page" action="load your companies" onRetry={retryCompanies} />;
  }
  if (companies.length === 0) {
    return (
      <div className="space-y-6">
        <FbosPageHeader
          eyebrow="Future Blessing Ltd"
          title="Command Centre"
          description="The group has no companies yet. Create the first subsidiary to open the executive overview."
        />
        <EmptyState
          icon={Building2}
          title="No companies in the group"
          message="FBOS coordinates the group through companies. Create one to begin."
          action="Create company"
          onAction={() => openOnboarding()}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <FbosPageHeader
        eyebrow={`${FBOS_PARENT_COMPANY} · Group Command Centre`}
        title={selectedCompany ? `Executive overview — ${selectedCompany.name}` : "Executive overview"}
        description="Live group position across every company you can access. Figures come from the platform database; nothing on this page is simulated. Spend figures cover AI platform and agent usage only — they are not corporate accounting."
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link to="/approvals/pending">
                <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />
                Approvals
              </Link>
            </Button>
            <Button size="sm" onClick={() => openNewIssue()}>
              <ListChecks className="mr-1.5 h-3.5 w-3.5" />
              New task
            </Button>
          </>
        }
      />

      {degradedSources.length > 0 ? (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-foreground sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              Some figures are incomplete:{" "}
              {degradedSources
                .map((source) => `${source.label} ${source.availability === "unavailable" ? "unavailable" : "partly unavailable"}`)
                .join(", ")}
              . Values marked “—” are unknown, not zero.
            </span>
          </p>
          <Button variant="outline" size="sm" onClick={retryFailed} className="shrink-0">
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            Retry failed
          </Button>
        </div>
      ) : null}

      <section aria-label="Group key figures" className="grid grid-cols-2 gap-2 xl:grid-cols-4">
        <MetricCard appearance="card" icon={Building2} value={totals.companies} label="Companies" description="Subsidiaries you can access" to="/companies" />
        <MetricCard
          appearance="card"
          icon={FolderKanban}
          value={metricValue(totals.activeProjects, projectAvailability)}
          label="Active projects"
          description={availabilityDescription(projectAvailability, loadedProjectRollups.length, companies.length, "Planned or in progress")}
          to="/projects"
        />
        <MetricCard
          appearance="card"
          icon={ListChecks}
          value={metricValue(totals.openTasks, summaryAvailability)}
          label="Open tasks"
          description={availabilityDescription(summaryAvailability, loadedSummaries.length, companies.length, "Not yet completed")}
          to="/issues"
        />
        <MetricCard
          appearance="card"
          icon={CircleCheckBig}
          value={metricValue(totals.completedTasks, summaryAvailability)}
          label="Completed tasks"
          description={availabilityDescription(summaryAvailability, loadedSummaries.length, companies.length, "All time")}
          to="/issues"
        />
        <MetricCard
          appearance="card"
          icon={Bot}
          value={metricValue(totals.activeAgents, summaryAvailability)}
          label="Active AI agents"
          description={availabilityDescription(summaryAvailability, loadedSummaries.length, companies.length, "Active or running")}
          to="/agents/all"
        />
        <MetricCard
          appearance="card"
          icon={Users}
          value={metricValue(totals.people, memberAvailability)}
          label="People"
          description={
            memberAvailability === "unavailable"
              ? "Not readable for your role"
              : availabilityDescription(memberAvailability, loadedMemberCounts.length, companies.length, "Active human members")
          }
          to="/company/settings/members"
        />
        <MetricCard
          appearance="card"
          icon={ShieldCheck}
          value={metricValue(totals.pendingApprovals, summaryAvailability)}
          label="Pending approvals"
          description={availabilityDescription(summaryAvailability, loadedSummaries.length, companies.length, "Awaiting a decision")}
          to="/approvals/pending"
        />
        <MetricCard
          appearance="card"
          icon={Wallet}
          value={totals.spendCents !== null ? formatCents(totals.spendCents) : metricValue(null, summaryAvailability)}
          label="AI platform spend (month)"
          description={
            totals.budgetCents !== null && totals.budgetCents > 0
              ? `of ${formatCents(totals.budgetCents)} AI platform budget${totals.utilisation !== null ? ` · ${totals.utilisation}%` : ""}`
              : availabilityDescription(summaryAvailability, loadedSummaries.length, companies.length, "No monthly AI budget set")
          }
          to="/costs"
        />
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="min-w-0 lg:col-span-2">
          <div className="flex items-center justify-between px-6">
            <div>
              <h2 className="text-sm font-semibold text-foreground">Subsidiary performance</h2>
              <p className="text-xs text-muted-foreground">Rollups per company in the group.</p>
            </div>
            <Link to="/companies" className="text-xs font-medium text-fbos-accent hover:underline">
              All companies
            </Link>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-y border-border text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <th className="px-6 py-2 font-medium">Company</th>
                  <th className="hidden px-3 py-2 font-medium sm:table-cell">Status</th>
                  <th className="hidden px-3 py-2 text-right font-medium md:table-cell">AI agents</th>
                  <th className="px-3 py-2 text-right font-medium">Open tasks</th>
                  <th className="hidden px-3 py-2 text-right font-medium lg:table-cell">Approvals</th>
                  <th className="px-3 py-2 text-right font-medium">AI spend / budget</th>
                  <th className="hidden px-6 py-2 sm:table-cell" />
                </tr>
              </thead>
              <tbody>
                {rollups.map(({ company, summary, projects, projectsError, approvals, approvalsError }) => {
                  const spend = summary?.costs.monthSpendCents ?? null;
                  const budget = summary?.costs.monthBudgetCents ?? null;
                  const utilisation = spend !== null && budget !== null && budget > 0
                    ? Math.min(100, Math.round((spend / budget) * 100))
                    : null;
                  return (
                    <tr key={company.id} className="border-b border-border/60 last:border-0">
                      <td className="px-6 py-3">
                        <Link
                          to={`/${company.issuePrefix}/command-centre`}
                          className="font-medium text-foreground hover:text-fbos-accent"
                        >
                          {company.name}
                        </Link>
                        <p className="text-xs text-muted-foreground">
                          {projectsError
                            ? "Projects unavailable"
                            : projects.length > 0
                              ? `${projects.length} project${projects.length === 1 ? "" : "s"}`
                              : "No projects yet"}
                        </p>
                      </td>
                      <td className="hidden px-3 py-3 sm:table-cell">
                        <Badge variant={companyStatusTone(company.status)}>{company.status}</Badge>
                      </td>
                      <td className="hidden px-3 py-3 text-right tabular-nums md:table-cell">{summary ? summary.agents.active + summary.agents.running : "—"}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{summary ? summary.tasks.open : "—"}</td>
                      <td className="hidden px-3 py-3 text-right tabular-nums lg:table-cell">{approvalsError ? "—" : approvals.length}</td>
                      <td className="px-3 py-3 text-right">
                        {spend !== null && budget !== null ? (
                          <>
                            <span className="tabular-nums text-foreground">{formatCents(spend)}</span>
                            <span className="text-xs text-muted-foreground"> / {budget > 0 ? formatCents(budget) : "no budget"}</span>
                            {utilisation !== null ? (
                              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                                <div
                                  className={utilisation >= 100 ? "h-full bg-destructive" : "h-full bg-fbos-accent"}
                                  style={{ width: `${utilisation}%` }}
                                />
                              </div>
                            ) : null}
                          </>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="hidden px-6 py-3 text-right sm:table-cell">
                        <Link
                          to={`/${company.issuePrefix}/command-centre`}
                          className="inline-flex items-center gap-1 text-xs font-medium text-fbos-accent hover:underline"
                        >
                          Open <ArrowRight className="h-3 w-3" />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        <Card className="min-w-0 px-6">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Decisions requiring you</h2>
            <Link to="/approvals/pending" className="text-xs font-medium text-fbos-accent hover:underline">
              Open centre
            </Link>
          </div>
          {approvalAvailability === "loading" ? (
            <p className="mt-4 text-sm text-muted-foreground">Loading approvals…</p>
          ) : approvalAvailability === "unavailable" ? (
            <p className="mt-4 text-sm text-muted-foreground">Pending approvals are unavailable right now.</p>
          ) : pendingApprovals.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">No pending approvals across the group.</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {pendingApprovals.map(({ approval, company }) => (
                <li key={approval.id} className="rounded-md border border-border p-3">
                  <p className="text-sm font-medium text-foreground">
                    {approvalSubject(approval.payload) ?? typeLabel[approval.type] ?? approval.type}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {company.name} · {typeLabel[approval.type] ?? approval.type} · {timeAgo(approval.createdAt)}
                  </p>
                  <Link
                    to={`/${company.issuePrefix}/approvals/${approval.id}`}
                    className="mt-2 inline-flex text-xs font-medium text-fbos-accent hover:underline"
                  >
                    Review request
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {approvalAvailability === "partial" ? (
            <p className="mt-2 text-xs text-muted-foreground">
              {partialNote(approvalAvailability, rollups.filter((rollup) => !rollup.approvalsError).length, rollups.length)}
            </p>
          ) : null}

          <div className="mt-5 border-t border-border pt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Attention</h3>
            <ul className="mt-2 space-y-2 text-sm">
              <AttentionRow icon={AlertTriangle} label="Blocked tasks" value={totals.blockedTasks} to="/issues" />
              <AttentionRow icon={Bot} label="Agents in error" value={totals.failedAgents} to="/agents/all" />
              <AttentionRow icon={CalendarClock} label="Budget incidents" value={totals.activeIncidents} to="/costs" />
            </ul>
          </div>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <ChartCard title="AI workforce activity" subtitle="Agent runs over the last 14 days">
          {summaryLoading ? (
            <p className="text-xs text-muted-foreground">Loading run activity…</p>
          ) : runActivity.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {summaryUnavailable ? "Run activity is unavailable right now." : "No agent runs in the last 14 days."}
            </p>
          ) : (
            <RunActivityChart activity={runActivity} />
          )}
        </ChartCard>

        <ChartCard title="Task distribution" subtitle="Across every company you can access">
          {summaryUnavailable ? (
            <p className="text-xs text-muted-foreground">Task figures are unavailable right now.</p>
          ) : (
            <>
              <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label="Task distribution by status">
                {taskSegments.map((segment) =>
                  segment.percent > 0 ? (
                    <div
                      key={segment.key}
                      className={segment.className}
                      style={{ width: `${segment.percent}%` }}
                      title={`${segment.label}: ${segment.value}`}
                    />
                  ) : null,
                )}
              </div>
              <ul className="mt-3 space-y-1.5">
                {taskSegments.map((segment) => (
                  <li key={segment.key} className="flex items-center justify-between text-sm">
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <span className={cn("size-2 rounded-full", segment.className)} />
                      {segment.label}
                    </span>
                    <span className="tabular-nums text-foreground">{segment.value ?? "—"}</span>
                  </li>
                ))}
              </ul>
              {summaryLoading ? (
                <p className="mt-3 text-xs text-muted-foreground">Loading task figures…</p>
              ) : (totals.openTasks ?? 0) + (totals.completedTasks ?? 0) === 0 ? (
                <p className="mt-3 text-xs text-muted-foreground">No tasks have been created in the group yet.</p>
              ) : null}
            </>
          )}
        </ChartCard>

        <ChartCard title="Budget versus spend" subtitle="Monthly AI platform budget by company">
          {summaryUnavailable ? (
            <p className="text-xs text-muted-foreground">AI platform spend is unavailable right now.</p>
          ) : (
            <ul className="space-y-3">
              {rollups.slice(0, 6).map(({ company, summary }) => {
                const spend = summary?.costs.monthSpendCents ?? null;
                const budget = summary?.costs.monthBudgetCents ?? null;
                const percent = spend !== null && budget !== null && budget > 0
                  ? Math.min(100, Math.round((spend / budget) * 100))
                  : 0;
                return (
                  <li key={company.id}>
                    <div className="flex items-center justify-between text-xs">
                      <span className="truncate font-medium text-foreground">{company.name}</span>
                      <span className="tabular-nums text-muted-foreground">
                        {spend !== null
                          ? `${formatCents(spend)}${budget !== null && budget > 0 ? ` / ${formatCents(budget)}` : ""}`
                          : "—"}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div className="h-full bg-fbos-cyan" style={{ width: `${percent}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </ChartCard>
      </div>

      <Card className="min-w-0 px-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Recent corporate activity</h2>
            <p className="text-xs text-muted-foreground">Recorded events across the group, newest first.</p>
          </div>
          <Link to="/activity" className="text-xs font-medium text-fbos-accent hover:underline">
            Full activity
          </Link>
        </div>
        <div className="mt-3">
          {activityAvailability === "loading" ? (
            <p className="py-4 text-sm text-muted-foreground">Loading activity…</p>
          ) : activityAvailability === "unavailable" ? (
            <p className="py-4 text-sm text-muted-foreground">
              Activity is unavailable right now.{" "}
              <button type="button" onClick={retryFailed} className="font-medium text-fbos-accent hover:underline">
                Retry
              </button>
            </p>
          ) : activity.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">
              {activityAvailability === "partial" ? "Activity is partly unavailable right now." : "No activity recorded yet."}
            </p>
          ) : (
            <ActivityList
              events={activity}
              density="compact"
              agentMap={new Map()}
              entityNameMap={new Map()}
            />
          )}
        </div>
      </Card>
    </div>
  );
}

function AttentionRow({
  icon: Icon,
  label,
  value,
  to,
}: {
  icon: typeof AlertTriangle;
  label: string;
  value: MaybeNumber;
  to: string;
}) {
  return (
    <li>
      <Link to={to} className="flex items-center justify-between rounded-md px-1 py-1 hover:bg-accent/50">
        <span className="flex items-center gap-2 text-muted-foreground">
          <Icon className="h-3.5 w-3.5" />
          {label}
        </span>
        <span className={value !== null && value > 0 ? "tabular-nums font-medium text-foreground" : "tabular-nums text-muted-foreground"}>
          {value ?? "—"}
        </span>
      </Link>
    </li>
  );
}
