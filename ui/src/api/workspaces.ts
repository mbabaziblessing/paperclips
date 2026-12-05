import type { CreateWorkspace, WorkspaceSummary } from "@paperclipai/shared";
import { api } from "./client";

/**
 * Self-serve workspace creation. Distinct from `companiesApi.create`, which is
 * the instance-admin route and refuses an ordinary signed-in user.
 */
export const workspacesApi = {
  create: (input: CreateWorkspace) => api.post<WorkspaceSummary>("/workspaces", input),
};
