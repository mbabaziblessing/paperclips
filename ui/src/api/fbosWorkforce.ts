import type { CreateEmployee, ListEmployeesQuery, UpdateEmployee } from "@paperclipai/shared";
import { api } from "./client";

export interface FbosEmployee {
  id: string;
  companyId: string;
  employeeNumber: string | null;
  fullName: string;
  jobTitle: string | null;
  departmentId: string | null;
  departmentName: string | null;
  employmentType: string;
  status: string;
  reportsToEmployeeId: string | null;
  reportsToName: string | null;
  startedOn: string | null;
  endedOn: string | null;
  userId: string | null;
  workEmail: string | null;
  phone: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FbosEmployeeList {
  employees: FbosEmployee[];
  total: number;
}

function queryString(filters: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === null || value === "") continue;
    params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

export const fbosWorkforceApi = {
  list: (companyId: string, filters: ListEmployeesQuery = {}) =>
    api.get<FbosEmployeeList>(`/companies/${companyId}/employees${queryString(filters)}`),
  get: (companyId: string, employeeId: string) =>
    api.get<FbosEmployee>(`/companies/${companyId}/employees/${employeeId}`),
  create: (companyId: string, input: CreateEmployee) =>
    api.post<FbosEmployee>(`/companies/${companyId}/employees`, input),
  update: (companyId: string, employeeId: string, input: UpdateEmployee) =>
    api.patch<FbosEmployee>(`/companies/${companyId}/employees/${employeeId}`, input),
  end: (companyId: string, employeeId: string, endedOn?: string) =>
    api.post<FbosEmployee>(`/companies/${companyId}/employees/${employeeId}/end`, endedOn ? { endedOn } : {}),
  async exportCsv(companyId: string): Promise<Blob> {
    const response = await fetch(`/api/companies/${companyId}/employees/export`, {
      credentials: "include",
    });
    if (!response.ok) {
      throw new Error("Could not export the workforce records.");
    }
    return response.blob();
  },
};
