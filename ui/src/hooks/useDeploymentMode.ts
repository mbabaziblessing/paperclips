import { useQuery } from "@tanstack/react-query";
import { healthApi } from "../api/health";
import { queryKeys } from "../lib/queryKeys";

/**
 * The instance's deployment mode, from the cached health payload.
 *
 * Authenticated deployments get the public, self-serve sign-up path; a
 * local_trusted preview keeps the implicit local board and its own onboarding.
 */
export function useDeploymentMode(): "local_trusted" | "authenticated" | undefined {
  const { data } = useQuery({ queryKey: queryKeys.health, queryFn: () => healthApi.get() });
  return data?.deploymentMode;
}
