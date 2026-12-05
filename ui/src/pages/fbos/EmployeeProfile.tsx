import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, UserRound } from "lucide-react";
import { Link, useActiveCompanyPrefix, useParams } from "@/lib/router";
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
  employmentStatusVariant,
  formatDate,
  hasCapability,
  useFbosCapabilities,
} from "./shared";

interface ProfileFormState {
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

export function EmployeeProfile() {
  const { employeeId } = useParams<{ employeeId: string }>();
  const { selectedCompanyId, selectedCompany, loading } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const prefix = useActiveCompanyPrefix();
  const [editOpen, setEditOpen] = useState(false);
  const [endOpen, setEndOpen] = useState(false);
  const [endDate, setEndDate] = useState(new Date().toISOString().slice(0, 10));
  const [form, setForm] = useState<ProfileFormState | null>(null);

  const capabilities = useFbosCapabilities(selectedCompanyId);
  const canRead = hasCapability(capabilities.data, "workforce", "read");
  const canManage = hasCapability(capabilities.data, "workforce", "manage");
  const canReadDepartments = hasCapability(capabilities.data, "departments", "read");

  const employeeQuery = useQuery({
    queryKey: queryKeys.fbos.employee(selectedCompanyId ?? "none", employeeId ?? "none"),
    queryFn: () => fbosWorkforceApi.get(selectedCompanyId!, employeeId!),
    enabled: !!selectedCompanyId && !!employeeId && canRead,
  });
  const departmentsQuery = useQuery({
    queryKey: queryKeys.fbos.departments(selectedCompanyId ?? "none", {}),
    queryFn: () => fbosOrganisationApi.listDepartments(selectedCompanyId!, {}),
    enabled: !!selectedCompanyId && canReadDepartments,
  });
  const colleaguesQuery = useQuery({
    queryKey: queryKeys.fbos.employees(selectedCompanyId ?? "none", { limit: 500 }),
    queryFn: () => fbosWorkforceApi.list(selectedCompanyId!, { limit: 500 }),
    enabled: !!selectedCompanyId && canManage,
  });

  const employee = employeeQuery.data;
  const departments = departmentsQuery.data ?? [];
  const colleagues = (colleaguesQuery.data?.employees ?? []).filter((row) => row.id !== employeeId);

  useEffect(() => {
    setBreadcrumbs([{ label: "Human Resources" }, { label: "Workforce" }, { label: employee?.fullName ?? "Employee" }]);
  }, [setBreadcrumbs, employee?.fullName]);

  useEffect(() => {
    if (!employee) return;
    setForm({
      fullName: employee.fullName,
      employeeNumber: employee.employeeNumber ?? "",
      jobTitle: employee.jobTitle ?? "",
      departmentId: employee.departmentId ?? "",
      employmentType: employee.employmentType,
      status: employee.status,
      reportsToEmployeeId: employee.reportsToEmployeeId ?? "",
      startedOn: employee.startedOn ?? "",
      endedOn: employee.endedOn ?? "",
      workEmail: employee.workEmail ?? "",
      phone: employee.phone ?? "",
    });
  }, [employee]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["fbos"] });
  };

  const saveMutation = useMutation({
    mutationFn: () =>
      fbosWorkforceApi.update(selectedCompanyId!, employeeId!, {
        fullName: form!.fullName.trim(),
        employeeNumber: form!.employeeNumber.trim() || null,
        jobTitle: form!.jobTitle.trim() || null,
        departmentId: form!.departmentId || null,
        employmentType: form!.employmentType as "full_time" | "part_time" | "contract" | "intern",
        status: form!.status as "active" | "on_leave" | "ended",
        reportsToEmployeeId: form!.reportsToEmployeeId || null,
        startedOn: form!.startedOn || null,
        endedOn: form!.endedOn || null,
        workEmail: form!.workEmail.trim() || null,
        phone: form!.phone.trim() || null,
      }),
    onSuccess: () => {
      invalidate();
      setEditOpen(false);
      pushToast({ title: "Employee updated", tone: "success" });
    },
    onError: (error) => {
      pushToast({
        title: "Could not update the employee",
        body: error instanceof Error ? error.message : "The employee could not be updated.",
        tone: "error",
      });
    },
  });

  const endMutation = useMutation({
    mutationFn: () => fbosWorkforceApi.end(selectedCompanyId!, employeeId!, endDate),
    onSuccess: () => {
      invalidate();
      setEndOpen(false);
      pushToast({
        title: "Employment ended",
        body: "The HR record is kept. System access was not changed.",
        tone: "success",
      });
    },
    onError: (error) => {
      pushToast({
        title: "Could not end employment",
        body: error instanceof Error ? error.message : "The change could not be saved.",
        tone: "error",
      });
    },
  });

  if (loading || capabilities.isLoading) return <PageSkeleton variant="dashboard" />;
  if (capabilities.error) {
    return (
      <QueryErrorState
        error={capabilities.error}
        size="page"
        action="load the employee"
        onRetry={() => void capabilities.refetch()}
      />
    );
  }
  if (!canRead) {
    return (
      <div className="space-y-6">
        <FbosPageHeader eyebrow="Human Resources" title="Employee" />
        <FbosAccessDenied message="Workforce records are restricted. Ask a company owner or administrator for access." />
      </div>
    );
  }
  if (employeeQuery.error) {
    return (
      <QueryErrorState
        error={employeeQuery.error}
        size="page"
        action="load the employee"
        onRetry={() => void employeeQuery.refetch()}
      />
    );
  }
  if (employeeQuery.isLoading || !employee) return <PageSkeleton variant="dashboard" />;

  const fields: Array<{ label: string; value: string }> = [
    { label: "Employee ID", value: employee.employeeNumber ?? "—" },
    { label: "Job title", value: employee.jobTitle ?? "—" },
    { label: "Department", value: employee.departmentName ?? "Unassigned" },
    { label: "Employment type", value: EMPLOYMENT_TYPE_LABELS[employee.employmentType] ?? employee.employmentType },
    { label: "Manager", value: employee.reportsToName ?? "—" },
    { label: "Start date", value: formatDate(employee.startedOn) },
    { label: "End date", value: formatDate(employee.endedOn) },
    { label: "Work email", value: employee.workEmail ?? "—" },
    { label: "Phone", value: employee.phone ?? "—" },
    { label: "Linked system account", value: employee.userId ?? "None" },
  ];

  return (
    <div className="space-y-6">
      <FbosPageHeader
        eyebrow={`Human Resources · ${selectedCompany?.name ?? ""}`}
        title={employee.fullName}
        description="An HR record. It is separate from any login account, and ending employment never deletes this history."
        actions={
          <>
            <Button size="sm" variant="ghost" asChild>
              <Link to={`/${prefix}/workforce`}>
                <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
                Workforce
              </Link>
            </Button>
            {canManage ? (
              <>
                <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}>
                  Edit details
                </Button>
                {employee.status !== "ended" ? (
                  <Button size="sm" variant="destructive" onClick={() => setEndOpen(true)}>
                    End employment
                  </Button>
                ) : null}
              </>
            ) : null}
          </>
        }
      />

      <Card className="p-5">
        <div className="flex flex-wrap items-center gap-2">
          <UserRound className="h-5 w-5 text-fbos-accent" aria-hidden />
          <Badge variant={employmentStatusVariant(employee.status)}>
            {EMPLOYMENT_STATUS_LABELS[employee.status] ?? employee.status}
          </Badge>
          <span className="text-sm text-muted-foreground">{employee.departmentName ?? "No department"}</span>
        </div>
        <dl className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          {fields.map((field) => (
            <div key={field.label} className="min-w-0">
              <dt className="text-xs uppercase tracking-wider text-muted-foreground">{field.label}</dt>
              <dd className="mt-0.5 truncate text-sm text-foreground">{field.value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit employee</DialogTitle>
            <DialogDescription>Department and manager must belong to {selectedCompany?.name ?? "this company"}.</DialogDescription>
          </DialogHeader>
          {form ? (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!form.fullName.trim()) return;
                saveMutation.mutate();
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="profile-name">Full name</Label>
                <Input
                  id="profile-name"
                  required
                  value={form.fullName}
                  onChange={(event) => setForm({ ...form, fullName: event.target.value })}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="profile-number">Employee ID</Label>
                  <Input
                    id="profile-number"
                    value={form.employeeNumber}
                    onChange={(event) => setForm({ ...form, employeeNumber: event.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="profile-title">Job title</Label>
                  <Input
                    id="profile-title"
                    value={form.jobTitle}
                    onChange={(event) => setForm({ ...form, jobTitle: event.target.value })}
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="profile-department">Department</Label>
                  <NativeSelect
                    id="profile-department"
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
                  <Label htmlFor="profile-manager">Reports to</Label>
                  <NativeSelect
                    id="profile-manager"
                    value={form.reportsToEmployeeId}
                    onChange={(event) => setForm({ ...form, reportsToEmployeeId: event.target.value })}
                  >
                    <option value="">No manager</option>
                    {colleagues.map((colleague) => (
                      <option key={colleague.id} value={colleague.id}>
                        {colleague.fullName}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="profile-type">Employment type</Label>
                  <NativeSelect
                    id="profile-type"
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
                  <Label htmlFor="profile-status">Status</Label>
                  <NativeSelect
                    id="profile-status"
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
                  <Label htmlFor="profile-start">Start date</Label>
                  <Input
                    id="profile-start"
                    type="date"
                    value={form.startedOn}
                    onChange={(event) => setForm({ ...form, startedOn: event.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="profile-end">End date</Label>
                  <Input
                    id="profile-end"
                    type="date"
                    value={form.endedOn}
                    onChange={(event) => setForm({ ...form, endedOn: event.target.value })}
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="profile-email">Work email</Label>
                  <Input
                    id="profile-email"
                    type="email"
                    value={form.workEmail}
                    onChange={(event) => setForm({ ...form, workEmail: event.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="profile-phone">Phone</Label>
                  <Input
                    id="profile-phone"
                    value={form.phone}
                    onChange={(event) => setForm({ ...form, phone: event.target.value })}
                  />
                </div>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={saveMutation.isPending || !form.fullName.trim()}>
                  {saveMutation.isPending ? "Saving…" : "Save changes"}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={endOpen} onOpenChange={setEndOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>End employment</DialogTitle>
            <DialogDescription>
              The employee stays in the HR history with status “Ended”. Their system access is not changed.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="end-date">End date</Label>
            <Input id="end-date" type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEndOpen(false)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" disabled={endMutation.isPending} onClick={() => endMutation.mutate()}>
              {endMutation.isPending ? "Saving…" : "End employment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
