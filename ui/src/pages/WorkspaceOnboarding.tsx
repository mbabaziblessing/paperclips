import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { COMPANY_BUSINESS_TYPES, type CompanyBusinessType } from "@paperclipai/shared";
import { useNavigate } from "@/lib/router";
import { authApi } from "../api/auth";
import { describeError } from "../api/errors";
import { healthApi } from "../api/health";
import { workspacesApi } from "../api/workspaces";
import { queryKeys } from "../lib/queryKeys";
import { PaperclipLoading } from "@/components/AnimatedPaperclipIcon";
import { Button } from "@/components/ui/button";
import { FbosLogo } from "../components/FbosLogo";

const BUSINESS_TYPE_LABELS: Record<CompanyBusinessType, string> = {
  landlord: "Landlord / property",
  shop: "Shop / retail",
  school: "School",
  motor_dealer: "Motor dealer",
  other: "Other",
};

const fieldClass =
  "w-full rounded-md border border-border bg-transparent px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring placeholder:text-muted-foreground/50";
const labelClass = "text-xs text-muted-foreground mb-1 block";

/**
 * Self-serve workspace onboarding.
 *
 * Shown after sign-up and reachable from the empty home screen, so the flow is
 * resumable: leaving with "Skip for now" loses nothing, and the home screen's
 * "Create your workspace" button brings the person back here.
 */
export function WorkspaceOnboarding() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [businessType, setBusinessType] = useState<CompanyBusinessType>("shop");
  const [country, setCountry] = useState("UG");
  const [baseCurrency, setBaseCurrency] = useState("UGX");
  const [timezone, setTimezone] = useState("Africa/Kampala");
  const [error, setError] = useState<string | null>(null);

  const healthQuery = useQuery({ queryKey: queryKeys.health, queryFn: () => healthApi.get() });
  const sessionQuery = useQuery({
    queryKey: queryKeys.auth.session,
    queryFn: () => authApi.getSession(),
  });

  const mutation = useMutation({
    mutationFn: () =>
      workspacesApi.create({
        name: name.trim(),
        businessType,
        country: country.trim().toUpperCase(),
        baseCurrency: baseCurrency.trim().toUpperCase(),
        timezone: timezone.trim(),
      }),
    onSuccess: async (workspace) => {
      setError(null);
      await queryClient.resetQueries({ queryKey: queryKeys.companies.all });
      navigate(`/${workspace.issuePrefix}/dashboard`, { replace: true });
    },
    onError: (err) => setError(describeError(err).body),
  });

  const authenticated = healthQuery.data?.deploymentMode === "authenticated";
  // In an authenticated deployment a brand-new account has no session until it
  // confirms its address, so this page doubles as the "check your email" stop.
  const awaitingVerification = authenticated && sessionQuery.isSuccess && !sessionQuery.data;

  if (healthQuery.isLoading || (authenticated && sessionQuery.isLoading)) {
    return <PaperclipLoading className="min-h-0" />;
  }

  return (
    <div className="mx-auto max-w-xl px-4 py-10">
      <div className="mb-6">
        <FbosLogo />
      </div>
      <div className="rounded-lg border border-border bg-card p-6">
        {awaitingVerification ? (
          <>
            <h1 className="text-xl font-semibold">Confirm your email to continue</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              We could not start your workspace because this account is not signed in yet. Open the
              confirmation link we sent you, then come back and create your workspace.
            </p>
            <div className="mt-4 flex items-center gap-3">
              <Button onClick={() => navigate("/auth", { replace: true })}>Go to sign in</Button>
              <Button variant="ghost" onClick={() => void sessionQuery.refetch()}>
                I have confirmed
              </Button>
            </div>
          </>
        ) : (
          <>
            <h1 className="text-xl font-semibold">Create your workspace</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              A workspace is your business: its own tasks, agents and records, kept separate from
              every other business on FBOS.
            </p>

            <form
              className="mt-6 space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (mutation.isPending) return;
                if (name.trim().length < 2) {
                  setError("Give your workspace a name of at least two characters.");
                  return;
                }
                mutation.mutate();
              }}
            >
              <div>
                <label htmlFor="workspace-name" className={labelClass}>
                  Business name
                </label>
                <input
                  id="workspace-name"
                  className={fieldClass}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="e.g. Nakato Hardware"
                  autoComplete="organization"
                  required
                  autoFocus
                />
              </div>

              <div>
                <label htmlFor="workspace-type" className={labelClass}>
                  What kind of business is it?
                </label>
                <select
                  id="workspace-type"
                  className={fieldClass}
                  value={businessType}
                  onChange={(event) => setBusinessType(event.target.value as CompanyBusinessType)}
                >
                  {COMPANY_BUSINESS_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {BUSINESS_TYPE_LABELS[type]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label htmlFor="workspace-country" className={labelClass}>
                    Country
                  </label>
                  <input
                    id="workspace-country"
                    className={fieldClass}
                    value={country}
                    onChange={(event) => setCountry(event.target.value.toUpperCase())}
                    maxLength={2}
                    autoComplete="country"
                  />
                </div>
                <div>
                  <label htmlFor="workspace-currency" className={labelClass}>
                    Currency
                  </label>
                  <input
                    id="workspace-currency"
                    className={fieldClass}
                    value={baseCurrency}
                    onChange={(event) => setBaseCurrency(event.target.value.toUpperCase())}
                    maxLength={3}
                  />
                </div>
                <div>
                  <label htmlFor="workspace-timezone" className={labelClass}>
                    Timezone
                  </label>
                  <input
                    id="workspace-timezone"
                    className={fieldClass}
                    value={timezone}
                    onChange={(event) => setTimezone(event.target.value)}
                  />
                </div>
              </div>

              {error ? (
                <p className="text-sm text-destructive" role="alert">
                  {error}
                </p>
              ) : null}

              <div className="flex items-center justify-between gap-3 pt-2">
                <Button type="button" variant="ghost" onClick={() => navigate("/", { replace: true })}>
                  Skip for now
                </Button>
                <Button type="submit" disabled={mutation.isPending || name.trim().length < 2}>
                  {mutation.isPending ? "Creating…" : "Create workspace"}
                </Button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
