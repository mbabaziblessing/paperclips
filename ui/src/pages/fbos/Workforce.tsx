import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Plus, Search, UserRound } from "lucide-react";
import { Link, useActiveCompanyPrefix } from "@/lib/router";
import { useCompany } from "@/context/CompanyContext";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { useToast } from "@/context/ToastContext";
import { queryKeys } from "@/lib/queryKeys";
import { fbosOrganisationApi } from "@/api/fbosOrganisation";
import { fbosWorkforceApi } from "@/api/fbosWorkforce";
import { PageSkeleton } from "@/components/PageSkeleton";
import { QueryErrorState } from "@/components/QueryView";
import { FbosPageHeader } from "@/components/fbos/FbosPageHeader";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  EMPLOYMENT_STATUS_LABELS,
  EMPLOYMENT_TYPE_LABELS,
  FbosAccessDenied,
  FbosEmpty,
  employmentStatusVariant,
  formatDate,
  hasCapability,
  useFbosCapabilities,
} from "./shared";

interface EmployeeFormState {
  fullName: string;
  employeeNumber: string;
  jobTitle: string;
  departmentId: string;
  employmentType: string;
  status: string;
  reportsToEmployeeId: string;
  startedOn: string;
  endedOn: string;
  workEmail: string;
  phone: string;
}

const EMPTY_FORM: EmployeeFormState = {
  fullName: "",
  employeeNumber: "",
  jobTitle: "",
  departmentId: "",
  employmentType: "full_time",
  status: "active",
  reportsToEmployeeId: "",
  startedOn: "",
  endedOn: "",
  workEmail: "",
  phone: "",
};

export function Workforce() {
  const { selectedCompanyId, selectedCompany, loading } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const prefix = useActiveCompanyPrefix();
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState<EmployeeFormState>(EMPTY_FORM);
  const [exporting, setExporting] = useState(false);

  const capabilities = useFbosCapabilities(selectedCompanyId);
  const canRead = hasCapability(capabilities.data, "workforce", "read");
  const canManage = hasCapability(capabilities.data, "workforce", "manage");
  const canReadDepartments = hasCapability(capabilities.data, "departments", "read");

  useEffect(() => {
    setBreadcrumbs([{ label: "Human Resources" }, { label: "Workforce" }]);
  }, [setBreadcrumbs]);

  const filters = {
    q: query.trim() || undefined,
    status: (statusFilter || undefined) as "active" | "on_leave" | "ended" | undefined,
    employmentType: (typeFilter || undefined) as "full_time" | "part_time" | "contract" | "intern" | undefined,
    departmentId: departmentFilter || undefined,
    limit: 200,
  };

  const employeesQuery = useQuery({
    queryKey: queryKeys.fbos.employees(selectedCompanyId ?? "none", filters),
    queryFn: () => fbosWorkforceApi.list(selectedCompanyId!, filters),
    enabled: !!selectedCompanyId && canRead,
  });
  const departmentsQuery = useQuery({
    queryKey: queryKeys.fbos.departments(selectedCompanyId ?? "none", {}),
    queryFn: () => fbosOrganisationApi.listDepartments(selectedCompanyId!, {}),
    enabled: !!selectedCompanyId && canReadDepartments,
  });

  const employees = employeesQuery.data?.employees ?? [];
  const total = employeesQuery.data?.total ?? 0;
  const departments = departmentsQuery.data ?? [];
  const managers = employees.filter((employee) => employee.status !== "ended");

  const createMutation = useMutation({
    mutationFn: () =>
      fbosWorkforceApi.create(selectedCompanyId!, {
        fullName: form.fullName.trim(),
        employeeNumber: form.employeeNumber.trim() || null,
        jobTitle: form.jobTitle.trim() || null,
        departmentId: form.departmentId || null,
        employmentType: form.employmentType as "full_time" | "part_time" | "contract" | "intern",
        status: form.status as "active" | "on_leave" | "ended",
        reportsToEmployeeId: form.reportsToEmployeeId || null,
        userId: null,
        startedOn: form.startedOn || null,
        endedOn: form.endedOn || null,
        workEmail: form.workEmail.trim() || null,
        phone: form.phone.trim() || null,
      }),
    onSuccess: (employee) => {
      void queryClient.invalidateQueries({ queryKey: ["fbos"] });
      pushToast({ title: "Employee registered", body: `${employee.fullName} was added to the workforce.`, tone: "success" });
      setCreateOpen(false);
      setForm(EMPTY_FORM);
    },
    onError: (error) => {
      pushToast({
        title: "Could not register the employee",
        body: error instanceof Error ? error.message : "The employee could not be created.",
        tone: "error",
      });
    },
  });

  async function exportWorkforce() {
    setExporting(true);
    try {
      const blob = await fbosWorkforceApi.exportCsv(selectedCompanyId!);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "workforce.csv";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      pushToast({
        title: "Export failed",
        body: error instanceof Error ? error.message : "The workforce could not be exported.",
        tone: "error",
      });
    } finally {
      setExporting(false);
    }
  }

  if (loading || capabilities.isLoading) return <PageSkeleton variant="dashboard" />;
  if (capabilities.error) {
    return (
      <QueryErrorState
        error={capabilities.error}
        size="page"
        action="load the workforce"
        onRetry={() => void capabilities.refetch()}
      />
    );
  }
  if (!selectedCompanyId) {
    return <FbosEmpty title="No company selected" description="Choose a company to manage its workforce." />;
  }
  if (!canRead) {
    return (
      <div className="space-y-6">
        <FbosPageHeader eyebrow="Human Resources" title="Workforce" />
        <FbosAccessDenied message="Workforce records are restricted to company owners, administrators and people with an explicit workforce grant." />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <FbosPageHeader
        eyebrow={`Human Resources · ${selectedCompany?.name ?? ""}`}
        title="Workforce"
        description="HR records for the people who work here. Employees are independent of login accounts: ending employment keeps the record and never changes system access."
        actions={
          <>
            <Button size="sm" variant="outline" onClick={() => void exportWorkforce()} disabled={exporting}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              {exporting ? "Exporting…" : "Export CSV"}
            </Button>
            {canManage ? (
              <Button
                size="sm"
                onClick={() => {
                  setForm(EMPTY_FORM);
                  setCreateOpen(true);
                }}
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                Register employee
              </Button>
            ) : null}
          </>
        }
      />

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search employees"
            placeholder="Search name, title or number"
            className="pl-8"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <NativeSelect
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
        >
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="on_leave">On leave</option>
          <option value="ended">Ended</option>
        </NativeSelect>
        <NativeSelect
          aria-label="Filter by employment type"
          value={typeFilter}
          onChange={(event) => setTypeFilter(event.target.value)}
        >
          <option value="">All employment types</option>
          <option value="full_time">Full-time</option>
          <option value="part_time">Part-time</option>
          <option value="contract">Contract</option>
          <option value="intern">Intern</option>
        </NativeSelect>
        <NativeSelect
          aria-label="Filter by department"
          value={departmentFilter}
          onChange={(event) => setDepartmentFilter(event.target.value)}
        >
          <option value="">All departments</option>
          {departments.map((department) => (
            <option key={department.id} value={department.id}>
              {department.name}
            </option>
          ))}
        </NativeSelect>
      </div>

      {employeesQuery.error ? (
        <QueryErrorState
          error={employeesQuery.error}
          size="page"
          action="load the workforce"
          onRetry={() => void employeesQuery.refetch()}
        />
      ) : employeesQuery.isLoading ? (
        <PageSkeleton variant="dashboard" />
      ) : employees.length === 0 ? (
        <FbosEmpty
          title={query || statusFilter || typeFilter || departmentFilter ? "No employees match" : "No employees recorded yet"}
          description={
            query || statusFilter || typeFilter || departmentFilter
              ? "Try a different search or filter."
              : "Register the first employee to start building the human workforce."
          }
        >
          {canManage && !query && !statusFilter && !typeFilter && !departmentFilter ? (
            <Button size="sm" variant="outline" onClick={() => setCreateOpen(true)}>
              Register employee
            </Button>
          ) : null}
        </FbosEmpty>
      ) : (
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-border px-4 py-2 text-xs text-muted-foreground">
            <span>
              {employees.length} of {total} employees
            </span>
            <span className="hidden sm:inline">Employee · Role · Department · Status</span>
          </div>
          <ul className="divide-y divide-border">
            {employees.map((employee) => (
              <li key={employee.id}>
                <Link
                  to={`/${prefix}/workforce/${employee.id}`}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <UserRound className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">{employee.fullName}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[employee.jobTitle, employee.departmentName].filter(Boolean).join(" · ") || "No role recorded"}
                    </span>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {EMPLOYMENT_TYPE_LABELS[employee.employmentType] ?? employee.employmentType}
                  </span>
                  <Badge variant={employmentStatusVariant(employee.status)}>
                    {EMPLOYMENT_STATUS_LABELS[employee.status] ?? employee.status}
                  </Badge>
                  <span className="hidden text-xs text-muted-foreground sm:inline">
                    {employee.employeeNumber ?? "—"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Register employee</DialogTitle>
            <DialogDescription>
              Create an HR record for {selectedCompany?.name ?? "this company"}. No login account is created.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!form.fullName.trim()) return;
              createMutation.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="employee-name">Full name</Label>
              <Input
                id="employee-name"
                required
                maxLength={160}
                value={form.fullName}
                onChange={(event) => setForm({ ...form, fullName: event.target.value })}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="employee-number">Employee ID</Label>
                <Input
                  id="employee-number"
                  maxLength={40}
                  value={form.employeeNumber}
                  onChange={(event) => setForm({ ...form, employeeNumber: event.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="employee-title">Job title</Label>
                <Input
                  id="employee-title"
                  maxLength={120}
                  value={form.jobTitle}
                  onChange={(event) => setForm({ ...form, jobTitle: event.target.value })}
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="employee-department">Department</Label>
                <NativeSelect
                  id="employee-department"
                  value={form.departmentId}
                  onChange={(event) => setForm({ ...form, departmentId: event.target.value })}
                >
                  <option value="">Unassigned</option>
                  {departments.map((department) => (
                    <option key={department.id} value={department.id}>
                      {department.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="employee-manager">Reports to</Label>
                <NativeSelect
                  id="employee-manager"
                  value={form.reportsToEmployeeId}
                  onChange={(event) => setForm({ ...form, reportsToEmployeeId: event.target.value })}
                >
                  <option value="">No manager</option>
                  {managers.map((manager) => (
                    <option key={manager.id} value={manager.id}>
                      {manager.fullName}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="employee-type">Employment type</Label>
                <NativeSelect
                  id="employee-type"
                  value={form.employmentType}
                  onChange={(event) => setForm({ ...form, employmentType: event.target.value })}
                >
                  <option value="full_time">Full-time</option>
                  <option value="part_time">Part-time</option>
                  <option value="contract">Contract</option>
                  <option value="intern">Intern</option>
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="employee-status">Status</Label>
                <NativeSelect
                  id="employee-status"
                  value={form.status}
                  onChange={(event) => setForm({ ...form, status: event.target.value })}
                >
                  <option value="active">Active</option>
                  <option value="on_leave">On leave</option>
                  <option value="ended">Ended</option>
                </NativeSelect>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="employee-start">Start date</Label>
                <Input
                  id="employee-start"
                  type="date"
                  value={form.startedOn}
                  onChange={(event) => setForm({ ...form, startedOn: event.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="employee-end">End date</Label>
                <Input
                  id="employee-end"
                  type="date"
                  value={form.endedOn}
                  onChange={(event) => setForm({ ...form, endedOn: event.target.value })}
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="employee-email">Work email</Label>
                <Input
                  id="employee-email"
                  type="email"
                  maxLength={200}
                  value={form.workEmail}
                  onChange={(event) => setForm({ ...form, workEmail: event.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="employee-phone">Phone</Label>
                <Input
                  id="employee-phone"
                  maxLength={40}
                  value={form.phone}
                  onChange={(event) => setForm({ ...form, phone: event.target.value })}
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createMutation.isPending || !form.fullName.trim()}>
                {createMutation.isPending ? "Saving…" : "Register employee"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
