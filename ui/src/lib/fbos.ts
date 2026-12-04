import {
  FBOS_EXECUTIVE_COUNCIL,
  type Agent,
  type FbosExecutiveRole,
} from "@paperclipai/shared";

export { FBOS_EXECUTIVE_COUNCIL, type FbosExecutiveRole };

/**
 * FBOS corporate domain helpers.
 *
 * FBOS (Future Business Operating System) is the Future Blessing Ltd operating
 * platform built on the Paperclip control plane. The company model is the
 * subsidiary model: each company is a legal entity in the group, and the
 * executive council below is a *configuration* over existing agents, never a
 * parallel agent runtime. An executive role is only "configured" when a real
 * agent exists for it, so the UI can distinguish a staffed council from an
 * empty one without inventing activity.
 */

export const FBOS_PRODUCT_NAME = "FBOS";
export const FBOS_PRODUCT_FULL_NAME = "Future Business Operating System";
export const FBOS_PARENT_COMPANY = "Future Blessing Ltd";
export const FBOS_TAGLINE = "Intelligence. Automation. Enterprise Control.";
export const FBOS_DEFAULT_CURRENCY = "UGX";
export const FBOS_DEFAULT_TIMEZONE = "Africa/Kampala";

/**
 * The holding company that owns the central group executive office. Every
 * other company in the group is a subsidiary whose agents stay company-scoped.
 */
export function isGroupCompany(company: { name: string }): boolean {
  return company.name.trim().toLowerCase() === FBOS_PARENT_COMPANY.toLowerCase();
}

/** Split the accessible companies into the holding company and its subsidiaries. */
export function partitionGroupCompanies<T extends { name: string }>(
  companies: readonly T[],
): { group: T | null; subsidiaries: T[] } {
  const group = companies.find(isGroupCompany) ?? null;
  return { group, subsidiaries: companies.filter((company) => !isGroupCompany(company)) };
}

/** The seat an agent occupies, if any. Declared metadata wins over title matching. */
export function executiveRoleForAgent(agent: Agent): FbosExecutiveRole | null {
  const declared = agent.metadata?.fbosExecutiveRole;
  if (typeof declared === "string" && declared.trim().length > 0) {
    return FBOS_EXECUTIVE_COUNCIL.find((role) => role.key === declared.trim()) ?? null;
  }
  const haystack = `${agent.title ?? ""} ${agent.name}`.toLowerCase();
  return FBOS_EXECUTIVE_COUNCIL.find((role) => role.matchTerms.some((term) => haystack.includes(term))) ?? null;
}

/** The first agent filling a seat. A seat holds at most one lead in the UI. */
export function findAgentForExecutiveRole(
  agents: readonly Agent[] | undefined,
  role: FbosExecutiveRole,
): Agent | null {
  return (agents ?? []).find((agent) => executiveRoleForAgent(agent)?.key === role.key) ?? null;
}

export function executiveCouncilCoverage(agents: readonly Agent[] | undefined): {
  configured: number;
  total: number;
} {
  const filled = FBOS_EXECUTIVE_COUNCIL.filter((role) => findAgentForExecutiveRole(agents, role) !== null);
  return { configured: filled.length, total: FBOS_EXECUTIVE_COUNCIL.length };
}

/**
 * Honest runtime label for an agent. FBOS never claims an agent is working
 * unless the platform reports it as running; a configured adapter alone is
 * only a configuration, not an execution.
 */
export function agentRuntimeLabel(agent: Agent): string {
  if (agent.status === "running") return "Running";
  if (agent.status === "paused") return "Paused";
  if (agent.status === "error") return "Failed";
  if (agent.lastHeartbeatAt) return "Idle — has run before";
  return "Awaiting first run";
}
