import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Plus, Search, Users } from "lucide-react";
import type { Agent } from "@paperclipai/shared";
import { useCompany } from "@/context/CompanyContext";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { useToast } from "@/context/ToastContext";
import { queryKeys } from "@/lib/queryKeys";
import { useSearchParams } from "@/lib/router";
import { agentsApi } from "@/api/agents";
import { fbosOrganisationApi, type FbosDepartment } from "@/api/fbosOrganisation";
import { fbosWorkforceApi } from "@/api/fbosWorkforce";
import { PageSkeleton } from "@/components/PageSkeleton";
import { QueryErrorState } from "@/components/QueryView";
import { FbosPageHeader } from "@/components/fbos/FbosPageHeader";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DEPARTMENT_KIND_LABELS,
  DepartmentStatusBadge,
  FbosAccessDenied,
  FbosEmpty,
  hasCapability,
  useFbosCapabilities,
} from "./shared";

interface DepartmentFormState {
  name: string;
  kind: string;
  description: string;
  parentDepartmentId: string;
  managerEmployeeId: string;
  leadAgentId: string;
  status: string;
}

const EMPTY_FORM: DepartmentFormState = {
  name: "",
  kind: "operating",
  description: "",
  parentDepartmentId: "",
  managerEmployeeId: "",
  leadAgentId: "",
  status: "active",
};

function toForm(department: FbosDepartment): DepartmentFormState {
  return {
    name: department.name,
    kind: department.kind,
    description: department.description ?? "",
    parentDepartmentId: department.parentDepartmentId ?? "",
    managerEmployeeId: department.manager?.employeeId ?? "",
    leadAgentId: department.leadAgent?.agentId ?? "",
    status: department.status,
  };
}

export function Departments() {
  const { selectedCompanyId, selectedCompany, loading } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [editing, setEditing] = useState<FbosDepartment | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<DepartmentFormState>(EMPTY_FORM);
  const [membersFor, setMembersFor] = useState<FbosDepartment | null>(null);

  const capabilities = useFbosCapabilities(selectedCompanyId);
  const canRead = hasCapability(capabilities.data, "departments", "read");
  const canManage = hasCapability(capabilities.data, "departments", "manage");
  const canReadWorkforce = hasCapability(capabilities.data, "workforce", "read");

  useEffect(() => {
    setBreadcrumbs([{ label: "Corporate Organisation" }, { label: "Departments" }]);
  }, [setBreadcrumbs]);

  const filters = {
    status: (statusFilter || undefined) as "active" | "archived" | undefined,
    q: query.trim() || undefined,
  };
  const departmentsQuery = useQuery({
    queryKey: queryKeys.fbos.departments(selectedCompanyId ?? "none", filters),
    queryFn: () => fbosOrganisationApi.listDepartments(selectedCompanyId!, filters),
    enabled: !!selectedCompanyId && canRead,
  });
  const agentsQuery = useQuery({
    queryKey: queryKeys.agents.list(selectedCompanyId ?? "none"),
    queryFn: () => agentsApi.list(selectedCompanyId!),
    enabled: !!selectedCompanyId && canManage,
  });
  const employeesQuery = useQuery({
    queryKey: queryKeys.fbos.employees(selectedCompanyId ?? "none", { limit: 500 }),
    queryFn: () => fbosWorkforceApi.list(selectedCompanyId!, { limit: 500 }),
    enabled: !!selectedCompanyId && canReadWorkforce,
  });

  const departments = departmentsQuery.data ?? [];
  const agents = (agentsQuery.data ?? []) as Agent[];
  const employees = employeesQuery.data?.employees ?? [];

  const departmentParam = searchParams.get("department");
  useEffect(() => {
    if (!departmentParam || departments.length === 0) return;
    const match = departments.find((row) => row.id === departmentParam);
    if (match) setMembersFor(match);
  }, [departmentParam, departments]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["fbos"] });
    void queryClient.invalidateQueries({ queryKey: queryKeys.fbos.orgChart(selectedCompanyId ?? "none") });
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: form.name.trim(),
        kind: form.kind as "executive" | "operating" | "support",
        description: form.description.trim() || null,
        parentDepartmentId: form.parentDepartmentId || null,
        managerEmployeeId: form.managerEmployeeId || null,
        leadAgentId: form.leadAgentId || null,
        status: form.status as "active" | "archived",
      };
      if (editing) {
        return fbosOrganisationApi.updateDepartment(selectedCompanyId!, editing.id, payload);
      }
      return fbosOrganisationApi.createDepartment(selectedCompanyId!, payload);
    },
    onSuccess: (department) => {
      invalidate();
      pushToast({
        title: editing ? "Department updated" : "Department created",
        body: `${department.name} was saved.`,
        tone: "success",
      });
      setFormOpen(false);
      setEditing(null);
      setForm(EMPTY_FORM);
    },
    onError: (error) => {
      pushToast({
        title: "Could not save the department",
        body: error instanceof Error ? error.message : "The department could not be saved.",
        tone: "error",
      });
    },
  });

  const archiveMutation = useMutation({
    mutationFn: (department: FbosDepartment) =>
      fbosOrganisationApi.archiveDepartment(selectedCompanyId!, department.id),
    onSuccess: (department) => {
      invalidate();
      pushToast({ title: "Department archived", body: `${department.name} was archived.`, tone: "success" });
    },
    onError: (error) => {
      pushToast({
        title: "Could not archive the department",
        body: error instanceof Error ? error.message : "The department could not be archived.",
        tone: "error",
      });
    },
  });

  const totals = useMemo(
    () => ({
      count: departments.length,
      active: departments.filter((row) => row.status === "active").length,
      headcount: departments.reduce((sum, row) => sum + row.employeeCount, 0),
      agents: departments.reduce((sum, row) => sum + row.agentCount, 0),
    }),
    [departments],
  );

  if (loading || capabilities.isLoading) return <PageSkeleton variant="dashboard" />;
  if (capabilities.error) {
    return (
      <QueryErrorState
        error={capabilities.error}
        size="page"
        action="load departments"
        onRetry={() => void capabilities.refetch()}
      />
    );
  }
  if (!selectedCompanyId) {
    return <FbosEmpty title="No company selected" description="Choose a company to manage its departments." />;
  }
  if (!canRead) {
    return (
      <div className="space-y-6">
        <FbosPageHeader eyebrow="Corporate Organisation" title="Departments" />
        <FbosAccessDenied message="You do not have access to this company's departments." />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <FbosPageHeader
        eyebrow={`Corporate Organisation · ${selectedCompany?.name ?? ""}`}
        title="Departments"
        description="Company-scoped departments with managers, reporting lines and members. A department is never visible from another subsidiary, even when it shares a name."
        actions={
          canManage ? (
            <Button
              size="sm"
              onClick={() => {
                setEditing(null);
                setForm(EMPTY_FORM);
                setFormOpen(true);
              }}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              New department
            </Button>
          ) : null
        }
      />

      <section aria-label="Department overview" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Departments", value: totals.count },
          { label: "Active", value: totals.active },
          { label: "Human headcount", value: totals.headcount },
          { label: "AI agents", value: totals.agents },
        ].map((stat) => (
          <Card key={stat.label} className="px-4 py-3">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">{stat.label}</p>
            <p className="mt-1 text-xl font-semibold text-foreground">{stat.value}</p>
          </Card>
        ))}
      </section>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search departments"
            placeholder="Search departments"
            className="pl-8"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <NativeSelect
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
          className="sm:w-40"
        >
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="archived">Archived</option>
        </NativeSelect>
      </div>

      {departmentsQuery.error ? (
        <QueryErrorState
          error={departmentsQuery.error}
          size="page"
          action="load departments"
          onRetry={() => void departmentsQuery.refetch()}
        />
      ) : departmentsQuery.isLoading ? (
        <PageSkeleton variant="dashboard" />
      ) : departments.length === 0 ? (
        <FbosEmpty
          title={query || statusFilter ? "No departments match" : "No departments yet"}
          description={
            query || statusFilter
              ? "Try a different search or status filter."
              : "Create the first department to start organising this company."
          }
        >
          {canManage && !query && !statusFilter ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setEditing(null);
                setForm(EMPTY_FORM);
                setFormOpen(true);
              }}
            >
              New department
            </Button>
          ) : null}
        </FbosEmpty>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {departments.map((department) => (
            <Card key={department.id} className="flex flex-col p-4">
              <div className="flex items-start gap-2">
                <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-fbos-accent" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate text-sm font-semibold text-foreground">{department.name}</h3>
                    <Badge variant="outline">{DEPARTMENT_KIND_LABELS[department.kind] ?? department.kind}</Badge>
                    <DepartmentStatusBadge status={department.status} />
                  </div>
                  <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                    {department.description || "No description recorded."}
                  </p>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Manager: {department.manager?.fullName ?? "Unassigned"}
                    {department.leadAgent ? ` · AI lead: ${department.leadAgent.name}` : ""}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <Users className="h-3.5 w-3.5" aria-hidden />
                  {department.employeeCount} employees
                </span>
                <span>{department.agentCount} agents</span>
                <span>{department.memberCount} members</span>
                <div className="ml-auto flex gap-1.5">
                  <Button size="sm" variant="ghost" onClick={() => setMembersFor(department)}>
                    Members
                  </Button>
                  {canManage ? (
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setEditing(department);
                          setForm(toForm(department));
                          setFormOpen(true);
                        }}
                      >
                        Edit
                      </Button>
                      {department.status === "active" ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={archiveMutation.isPending}
                          onClick={() => archiveMutation.mutate(department)}
                        >
                          Archive
                        </Button>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit department" : "New department"}</DialogTitle>
            <DialogDescription>
              Departments belong to {selectedCompany?.name ?? "this company"} only. Parent departments and managers must
              belong to the same company.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!form.name.trim()) return;
              saveMutation.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="department-name">Name</Label>
              <Input
                id="department-name"
                required
                maxLength={120}
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="department-kind">Type</Label>
                <NativeSelect
                  id="department-kind"
                  value={form.kind}
                  onChange={(event) => setForm({ ...form, kind: event.target.value })}
                >
                  <option value="operating">Operating</option>
                  <option value="executive">Executive</option>
                  <option value="support">Support</option>
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="department-status">Status</Label>
                <NativeSelect
                  id="department-status"
                  value={form.status}
                  onChange={(event) => setForm({ ...form, status: event.target.value })}
                >
                  <option value="active">Active</option>
                  <option value="archived">Archived</option>
                </NativeSelect>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="department-parent">Parent department</Label>
              <NativeSelect
                id="department-parent"
                value={form.parentDepartmentId}
                onChange={(event) => setForm({ ...form, parentDepartmentId: event.target.value })}
              >
                <option value="">None (top level)</option>
                {departments
                  .filter((row) => row.id !== editing?.id)
                  .map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
              </NativeSelect>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="department-manager">Manager</Label>
                <NativeSelect
                  id="department-manager"
                  value={form.managerEmployeeId}
                  onChange={(event) => setForm({ ...form, managerEmployeeId: event.target.value })}
                  disabled={!canReadWorkforce}
                >
                  <option value="">Unassigned</option>
                  {employees.map((employee) => (
                    <option key={employee.id} value={employee.id}>
                      {employee.fullName}
                    </option>
                  ))}
                </NativeSelect>
                {!canReadWorkforce ? (
                  <p className="text-xs text-muted-foreground">Workforce records are needed to assign a manager.</p>
                ) : null}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="department-lead">AI lead</Label>
                <NativeSelect
                  id="department-lead"
                  value={form.leadAgentId}
                  onChange={(event) => setForm({ ...form, leadAgentId: event.target.value })}
                >
                  <option value="">No AI lead</option>
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="department-description">Description</Label>
              <Textarea
                id="department-description"
                rows={3}
                maxLength={2000}
                value={form.description}
                onChange={(event) => setForm({ ...form, description: event.target.value })}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saveMutation.isPending || !form.name.trim()}>
                {saveMutation.isPending ? "Saving…" : editing ? "Save changes" : "Create department"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {membersFor ? (
        <DepartmentMembersDialog
          companyId={selectedCompanyId}
          department={membersFor}
          canManage={canManage}
          employees={employees}
          agents={agents}
          onClose={() => setMembersFor(null)}
        />
      ) : null}
    </div>
  );
}

function DepartmentMembersDialog({
  companyId,
  department,
  canManage,
  employees,
  agents,
  onClose,
}: {
  companyId: string;
  department: FbosDepartment;
  canManage: boolean;
  employees: Array<{ id: string; fullName: string }>;
  agents: Agent[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [principalType, setPrincipalType] = useState("employee");
  const [principalId, setPrincipalId] = useState("");

  const membersQuery = useQuery({
    queryKey: queryKeys.fbos.departmentMembers(companyId, department.id),
    queryFn: () => fbosOrganisationApi.listMembers(companyId, department.id),
  });

  const invalidate = () =>
    void queryClient.invalidateQueries({
      queryKey: queryKeys.fbos.departmentMembers(companyId, department.id),
    });

  const addMutation = useMutation({
    mutationFn: () =>
      fbosOrganisationApi.addMember(companyId, department.id, {
        principalType: principalType as "employee" | "agent" | "user",
        principalId: principalId.trim(),
      }),
    onSuccess: () => {
      invalidate();
      setPrincipalId("");
      pushToast({ title: "Member added", body: `Added to ${department.name}.`, tone: "success" });
    },
    onError: (error) => {
      pushToast({
        title: "Could not add the member",
        body: error instanceof Error ? error.message : "The member could not be added.",
        tone: "error",
      });
    },
  });

  const removeMutation = useMutation({
    mutationFn: (memberId: string) => fbosOrganisationApi.removeMember(companyId, department.id, memberId),
    onSuccess: () => {
      invalidate();
      pushToast({ title: "Member removed", tone: "success" });
    },
    onError: (error) => {
      pushToast({
        title: "Could not remove the member",
        body: error instanceof Error ? error.message : "The member could not be removed.",
        tone: "error",
      });
    },
  });

  const options =
    principalType === "employee"
      ? employees.map((employee) => ({ id: employee.id, label: employee.fullName }))
      : principalType === "agent"
        ? agents.map((agent) => ({ id: agent.id, label: agent.name }))
        : [];

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{department.name} members</DialogTitle>
          <DialogDescription>
            Members are recorded inside this company only. Removing a member never deletes the underlying record.
          </DialogDescription>
        </DialogHeader>
        {membersQuery.error ? (
          <QueryErrorState
            error={membersQuery.error}
            size="inline"
            action="load members"
            onRetry={() => void membersQuery.refetch()}
          />
        ) : membersQuery.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading members…</p>
        ) : (membersQuery.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No members recorded yet.</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {(membersQuery.data ?? []).map((member) => (
              <li key={member.id} className="flex items-center gap-2 px-3 py-2">
                <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                  {member.displayName ?? member.principalId}
                </span>
                <Badge variant="outline">{member.principalType}</Badge>
                <Badge variant="secondary">{member.memberRole}</Badge>
                {canManage ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={removeMutation.isPending}
                    onClick={() => removeMutation.mutate(member.id)}
                  >
                    Remove
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {canManage ? (
          <form
            className="space-y-3 border-t border-border pt-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!principalId.trim()) return;
              addMutation.mutate();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="member-type">Member type</Label>
                <NativeSelect
                  id="member-type"
                  value={principalType}
                  onChange={(event) => {
                    setPrincipalType(event.target.value);
                    setPrincipalId("");
                  }}
                >
                  <option value="employee">Employee</option>
                  <option value="agent">AI agent</option>
                  <option value="user">System user</option>
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="member-principal">
                  {principalType === "user" ? "User ID" : "Person"}
                </Label>
                {principalType === "user" ? (
                  <Input
                    id="member-principal"
                    value={principalId}
                    onChange={(event) => setPrincipalId(event.target.value)}
                    placeholder="user id"
                  />
                ) : (
                  <NativeSelect
                    id="member-principal"
                    value={principalId}
                    onChange={(event) => setPrincipalId(event.target.value)}
                  >
                    <option value="">Select…</option>
                    {options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Close
              </Button>
              <Button type="submit" disabled={addMutation.isPending || !principalId.trim()}>
                {addMutation.isPending ? "Adding…" : "Add member"}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Close
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
