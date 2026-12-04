import { describe, expect, it } from "vitest";
import type { Agent } from "@paperclipai/shared";
import {
  FBOS_EXECUTIVE_COUNCIL,
  FBOS_PARENT_COMPANY,
  agentRuntimeLabel,
  executiveCouncilCoverage,
  executiveRoleForAgent,
  findAgentForExecutiveRole,
  isGroupCompany,
  partitionGroupCompanies,
} from "./fbos";

function agent(overrides: Partial<Agent> & Pick<Agent, "name">): Agent {
  return {
    id: overrides.id ?? overrides.name.toLowerCase().replace(/\s+/g, "-"),
    companyId: "company-1",
    urlKey: overrides.name.toLowerCase().replace(/\s+/g, "-"),
    role: "engineer",
    title: null,
    icon: null,
    status: "idle",
    reportsTo: null,
    capabilities: null,
    adapterType: "claude_local",
    adapterConfig: {},
    runtimeConfig: {},
    budgetMonthlyCents: 0,
    spentMonthlyCents: 0,
    pauseReason: null,
    pausedAt: null,
    permissions: {},
    lastHeartbeatAt: null,
    metadata: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as Agent;
}

describe("FBOS executive council", () => {
  it("recognises a seat from the agent title", () => {
    const role = executiveRoleForAgent(agent({ name: "Ari", title: "AI Chief Financial Officer" }));
    expect(role?.key).toBe("chief-financial-officer");
  });

  it("prefers declared metadata over the title", () => {
    const role = executiveRoleForAgent(
      agent({ name: "Ari", title: "Analyst", metadata: { fbosExecutiveRole: "chief-marketing-officer" } }),
    );
    expect(role?.key).toBe("chief-marketing-officer");
  });

  it("does not invent a seat for an ordinary agent", () => {
    expect(executiveRoleForAgent(agent({ name: "Builder", title: "Software Engineer" }))).toBeNull();
  });

  it("counts only seats held by a real agent", () => {
    const agents = [
      agent({ name: "Ari", title: "AI Managing Director" }),
      agent({ name: "Builder", title: "Software Engineer" }),
    ];
    expect(executiveCouncilCoverage(agents)).toEqual({ configured: 1, total: FBOS_EXECUTIVE_COUNCIL.length });
    expect(findAgentForExecutiveRole(agents, FBOS_EXECUTIVE_COUNCIL[1]!)?.name).toBe("Ari");
  });

  it("separates the holding company from its subsidiaries", () => {
    const companies = [
      { name: "Future Blessing Ltd" },
      { name: "Future Logistics" },
      { name: "Future Agro" },
    ];
    expect(isGroupCompany({ name: `  ${FBOS_PARENT_COMPANY}  ` })).toBe(true);
    expect(isGroupCompany({ name: "Future Logistics" })).toBe(false);
    expect(partitionGroupCompanies(companies)).toEqual({
      group: { name: "Future Blessing Ltd" },
      subsidiaries: [{ name: "Future Logistics" }, { name: "Future Agro" }],
    });
    expect(partitionGroupCompanies([{ name: "Future Logistics" }])).toEqual({
      group: null,
      subsidiaries: [{ name: "Future Logistics" }],
    });
  });

  it("never claims an agent is working without evidence", () => {
    expect(agentRuntimeLabel(agent({ name: "Ari" }))).toBe("Awaiting first run");
    expect(agentRuntimeLabel(agent({ name: "Ari", lastHeartbeatAt: new Date() }))).toBe("Idle — has run before");
    expect(agentRuntimeLabel(agent({ name: "Ari", status: "running" }))).toBe("Running");
  });
});
