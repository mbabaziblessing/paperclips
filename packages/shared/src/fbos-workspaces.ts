import { z } from "zod";
import { COMPANY_BUSINESS_TYPES, type CompanyBusinessType } from "./fbos-corporate.js";

/**
 * Self-serve workspace creation.
 *
 * A workspace is an ordinary company the caller owns: the company row stays the
 * tenancy boundary, and the profile records what kind of business it runs. This
 * contract is deliberately narrow — it is the public sign-up path, so it takes
 * nothing that would let a caller choose a parent company, a permission grant,
 * or an entity kind beyond "my own standalone business".
 */

/** How many workspaces one person may create for themselves. */
export const MAX_WORKSPACES_PER_USER = 5;

const trimmedText = (min: number, max: number) => z.string().trim().min(min).max(max);

export const createWorkspaceSchema = z.object({
  name: trimmedText(2, 120),
  businessType: z.enum(COMPANY_BUSINESS_TYPES).optional(),
  legalName: z
    .string()
    .trim()
    .max(200)
    .transform((value) => (value === "" ? null : value))
    .nullable()
    .optional(),
  country: z.string().trim().length(2).toUpperCase().optional(),
  baseCurrency: z.string().trim().length(3).toUpperCase().optional(),
  timezone: trimmedText(1, 80).optional(),
});
export type CreateWorkspace = z.infer<typeof createWorkspaceSchema>;

export interface WorkspaceSummary {
  companyId: string;
  name: string;
  issuePrefix: string;
  businessType: CompanyBusinessType | null;
  entityKind: string;
}
