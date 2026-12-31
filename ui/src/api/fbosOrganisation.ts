import type {
  AddDepartmentMember,
  CompanyBusinessType,
  CompanyEntityKind,
  CompanyProfileUpdate,
  CreateDepartment,
  GroupOrgChart,
  ListDepartmentsQuery,
  OrgChartCompany,
  UpdateDepartment,
} from "@paperclipai/shared";
import { api } from "./client";

export interface FbosCompanyProfile {
  companyId: string;
  name: string;
  issuePrefix: string;
  status: string;
  entityKind: CompanyEntityKind;
  parentCompanyId: string | null;
  businessType: CompanyBusinessType | null;
  legalName: string | null;
  registrationNumber: string | null;
  country: string;
  baseCurrency: string;
  timezone: string;
  fiscalYearStartMonth: number;
  updatedAt: string | null;
}

export interface FbosDepartment {
  id: string;
  companyId: string;
  name: string;
  slug: string;
  kind: string;
  description: string | null;
  status: string;
  parentDepartmentId: string | null;
  manager: { employeeId: string; fullName: string } | null;
  leadAgent: { agentId: string; name: string } | null;
  employeeCount: number;
  agentCount: number;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface FbosDepartmentMember {
  id: string;
  departmentId: string;
  principalType: string;
  principalId: string;
  memberRole: string;
  displayName: string | null;
  createdAt: string;
}

export interface FbosCapabilities {
  companyId: string;
  isHolding: boolean;
  groupRead: boolean;
  companyProfile: { read: boolean; manage: boolean };
  departments: { read: boolean; manage: boolean };
  workforce: { read: boolean; manage: boolean };
}

export interface FbosGroupReadGrant {
  id: string;
  userId: string;
  userName: string | null;
  userEmail: string | null;
  companyId: string;
  grantedByUserId: string | null;
  createdAt: string;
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

export const fbosOrganisationApi = {
  getProfile: (companyId: string) => api.get<FbosCompanyProfile>(`/companies/${companyId}/profile`),
  updateProfile: (companyId: string, input: CompanyProfileUpdate) =>
    api.put<FbosCompanyProfile>(`/companies/${companyId}/profile`, input),
  getCompanyStructure: () => api.get<FbosCompanyProfile[]>(`/fbos/company-structure`),
  getCapabilities: (companyId: string) =>
    api.get<FbosCapabilities>(`/companies/${companyId}/fbos-capabilities`),

  listDepartments: (companyId: string, filters: ListDepartmentsQuery = {}) =>
    api.get<FbosDepartment[]>(`/companies/${companyId}/departments${queryString(filters)}`),
  createDepartment: (companyId: string, input: CreateDepartment) =>
    api.post<FbosDepartment>(`/companies/${companyId}/departments`, input),
  updateDepartment: (companyId: string, departmentId: string, input: UpdateDepartment) =>
    api.patch<FbosDepartment>(`/companies/${companyId}/departments/${departmentId}`, input),
  archiveDepartment: (companyId: string, departmentId: string) =>
    api.post<FbosDepartment>(`/companies/${companyId}/departments/${departmentId}/archive`, {}),

  listMembers: (companyId: string, departmentId: string) =>
    api.get<FbosDepartmentMember[]>(`/companies/${companyId}/departments/${departmentId}/members`),
  addMember: (companyId: string, departmentId: string, input: AddDepartmentMember) =>
    api.post<FbosDepartmentMember>(`/companies/${companyId}/departments/${departmentId}/members`, input),
  removeMember: (companyId: string, departmentId: string, memberId: string) =>
    api.delete<void>(`/companies/${companyId}/departments/${departmentId}/members/${memberId}`),

  getOrgChart: (companyId: string) =>
    api.get<OrgChartCompany | null>(`/companies/${companyId}/org-chart`),
  // The group is resolved from a company: every tenant group has its own
  // holding company, so the server must be told which company to look from.
  getGroupOrgChart: (companyId?: string) =>
    api.get<GroupOrgChart>(
      companyId ? `/group/org-chart?companyId=${encodeURIComponent(companyId)}` : "/group/org-chart",
    ),

  listGroupReadGrants: (holdingCompanyId: string) =>
    api.get<FbosGroupReadGrant[]>(`/companies/${holdingCompanyId}/group-read-grants`),
  grantGroupRead: (holdingCompanyId: string, userId: string) =>
    api.post<{ id: string; userId: string; created: boolean }>(
      `/companies/${holdingCompanyId}/group-read-grants`,
      { userId },
    ),
  revokeGroupRead: (holdingCompanyId: string, userId: string) =>
    api.delete<void>(`/companies/${holdingCompanyId}/group-read-grants/${userId}`),
};
