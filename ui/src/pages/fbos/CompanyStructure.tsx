import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Crown, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useCompany } from "@/context/CompanyContext";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { useToast } from "@/context/ToastContext";
import { queryKeys } from "@/lib/queryKeys";
import { fbosOrganisationApi, type FbosCompanyProfile } from "@/api/fbosOrganisation";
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
import { FbosAccessDenied, FbosEmpty, hasCapability, useFbosCapabilities } from "./shared";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

interface ProfileFormState {
  legalName: string;
  registrationNumber: string;
  country: string;
  baseCurrency: string;
  timezone: string;
  fiscalYearStartMonth: string;
}

function toForm(profile: FbosCompanyProfile): ProfileFormState {
  return {
    legalName: profile.legalName ?? "",
    registrationNumber: profile.registrationNumber ?? "",
    country: profile.country,
    baseCurrency: profile.baseCurrency,
    timezone: profile.timezone,
    fiscalYearStartMonth: String(profile.fiscalYearStartMonth),
  };
}

function ProfileCard({
  profile,
  holding,
  canEdit,
  onEdit,
}: {
  profile: FbosCompanyProfile;
  holding: FbosCompanyProfile | null;
  canEdit: boolean;
  onEdit: (profile: FbosCompanyProfile) => void;
}) {
  const isHolding = profile.entityKind === "holding";
  return (
    <Card className={isHolding ? "border-fbos-gold-border bg-fbos-gold-soft/40 p-4" : "p-4"}>
      <div className="flex flex-wrap items-center gap-2">
        {isHolding ? (
          <Crown className="h-4 w-4 text-fbos-gold-foreground" aria-hidden />
        ) : (
          <Building2 className="h-4 w-4 text-fbos-accent" aria-hidden />
        )}
        <h3 className="text-sm font-semibold text-foreground">{profile.name}</h3>
        <Badge variant="outline">{profile.issuePrefix}</Badge>
        <Badge variant="secondary">{isHolding ? "Holding company" : "Subsidiary"}</Badge>
        {profile.status !== "active" ? <Badge variant="outline">{profile.status}</Badge> : null}
        {canEdit ? (
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => onEdit(profile)}>
            Edit profile
          </Button>
        ) : null}
      </div>
      <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <dt className="text-xs uppercase tracking-wider text-muted-foreground">Legal name</dt>
          <dd className="truncate text-foreground">{profile.legalName ?? profile.name}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wider text-muted-foreground">Registration number</dt>
          <dd className="truncate text-foreground">{profile.registrationNumber ?? "Not recorded"}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wider text-muted-foreground">Parent company</dt>
          <dd className="truncate text-foreground">
            {isHolding
              ? "—"
              : profile.parentCompanyId === holding?.companyId
                ? holding?.name ?? "Group holding company"
                : "Unlinked"}
          </dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wider text-muted-foreground">Country</dt>
          <dd className="text-foreground">{profile.country}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wider text-muted-foreground">Base currency</dt>
          <dd className="text-foreground">{profile.baseCurrency}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wider text-muted-foreground">Time zone</dt>
          <dd className="text-foreground">{profile.timezone}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wider text-muted-foreground">Fiscal year starts</dt>
          <dd className="text-foreground">{MONTHS[profile.fiscalYearStartMonth - 1] ?? profile.fiscalYearStartMonth}</dd>
        </div>
      </dl>
    </Card>
  );
}

export function CompanyStructure() {
  const { selectedCompanyId, loading } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<FbosCompanyProfile | null>(null);
  const [form, setForm] = useState<ProfileFormState | null>(null);
  const [grantUserId, setGrantUserId] = useState("");

  const capabilities = useFbosCapabilities(selectedCompanyId);
  const canRead = hasCapability(capabilities.data, "companyProfile", "read");
  const canManage = hasCapability(capabilities.data, "companyProfile", "manage");
  const isHolding = capabilities.data?.isHolding === true;

  useEffect(() => {
    setBreadcrumbs([{ label: "Corporate Organisation" }, { label: "Company Structure" }]);
  }, [setBreadcrumbs]);

  const structureQuery = useQuery({
    queryKey: queryKeys.fbos.structure,
    queryFn: () => fbosOrganisationApi.getCompanyStructure(),
    enabled: canRead,
  });
  const grantsQuery = useQuery({
    queryKey: queryKeys.fbos.groupReadGrants(selectedCompanyId ?? "none"),
    queryFn: () => fbosOrganisationApi.listGroupReadGrants(selectedCompanyId!),
    enabled: !!selectedCompanyId && isHolding && canManage,
  });

  const profiles = structureQuery.data ?? [];
  const holding = useMemo(() => profiles.find((row) => row.entityKind === "holding") ?? null, [profiles]);
  const subsidiaries = useMemo(
    () => profiles.filter((row) => row.entityKind !== "holding"),
    [profiles],
  );
  const unlinked = useMemo(
    () => subsidiaries.filter((row) => !holding || row.parentCompanyId !== holding.companyId),
    [subsidiaries, holding],
  );

  const saveMutation = useMutation({
    mutationFn: () =>
      fbosOrganisationApi.updateProfile(editing!.companyId, {
        legalName: form!.legalName.trim() || null,
        registrationNumber: form!.registrationNumber.trim() || null,
        country: form!.country.trim().toUpperCase(),
        baseCurrency: form!.baseCurrency.trim().toUpperCase(),
        timezone: form!.timezone.trim(),
        fiscalYearStartMonth: Number(form!.fiscalYearStartMonth),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["fbos"] });
      setEditing(null);
      pushToast({ title: "Company profile saved", tone: "success" });
    },
    onError: (error) => {
      pushToast({
        title: "Could not save the company profile",
        body: error instanceof Error ? error.message : "The profile could not be saved.",
        tone: "error",
      });
    },
  });

  const grantMutation = useMutation({
    mutationFn: () => fbosOrganisationApi.grantGroupRead(selectedCompanyId!, grantUserId.trim()),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.fbos.groupReadGrants(selectedCompanyId!) });
      setGrantUserId("");
      pushToast({ title: "Group read access granted", body: "Every cross-company read is now audited.", tone: "success" });
    },
    onError: (error) => {
      pushToast({
        title: "Could not grant group read access",
        body: error instanceof Error ? error.message : "The grant could not be created.",
        tone: "error",
      });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (userId: string) => fbosOrganisationApi.revokeGroupRead(selectedCompanyId!, userId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.fbos.groupReadGrants(selectedCompanyId!) });
      pushToast({ title: "Group read access revoked", tone: "success" });
    },
    onError: (error) => {
      pushToast({
        title: "Could not revoke access",
        body: error instanceof Error ? error.message : "The grant could not be revoked.",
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
        action="load the company structure"
        onRetry={() => void capabilities.refetch()}
      />
    );
  }
  if (!canRead) {
    return (
      <div className="space-y-6">
        <FbosPageHeader eyebrow="Corporate Organisation" title="Company Structure" />
        <FbosAccessDenied message="You do not have access to the corporate structure." />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <FbosPageHeader
        eyebrow="Corporate Organisation"
        title="Company Structure"
        description="The legal and fiscal identity of each company in the group. A subsidiary's parent is always the holding company; the relationship is recorded, never inferred from a name."
      />

      {structureQuery.error ? (
        <QueryErrorState
          error={structureQuery.error}
          size="page"
          action="load the company structure"
          onRetry={() => void structureQuery.refetch()}
        />
      ) : structureQuery.isLoading ? (
        <PageSkeleton variant="dashboard" />
      ) : profiles.length === 0 ? (
        <FbosEmpty
          title="No company profiles yet"
          description="Run the group bootstrap or record a company profile to see the corporate structure."
        />
      ) : (
        <div className="space-y-4">
          {holding ? (
            <ProfileCard
              profile={holding}
              holding={holding}
              canEdit={canManage && holding.companyId === selectedCompanyId}
              onEdit={(profile) => {
                setEditing(profile);
                setForm(toForm(profile));
              }}
            />
          ) : null}
          {subsidiaries.length > 0 ? (
            <div className="grid gap-3 lg:grid-cols-2">
              {subsidiaries.map((profile) => (
                <ProfileCard
                  key={profile.companyId}
                  profile={profile}
                  holding={holding}
                  canEdit={canManage && profile.companyId === selectedCompanyId}
                  onEdit={(row) => {
                    setEditing(row);
                    setForm(toForm(row));
                  }}
                />
              ))}
            </div>
          ) : null}
          {unlinked.length > 0 ? (
            <Card className="border-dashed p-4">
              <p className="text-sm font-medium text-foreground">Companies without a valid parent</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {unlinked.map((row) => row.name).join(", ")} — assign the holding company as parent before relying on
                group reporting.
              </p>
            </Card>
          ) : null}
        </div>
      )}

      {isHolding && canManage ? (
        <Card className="p-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-fbos-accent" aria-hidden />
            <h2 className="text-sm font-semibold text-foreground">Audited group-wide read access</h2>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            A holding-company owner or administrator may read authorised information across subsidiaries. The grant is
            read-only: it never allows creating, editing or deleting subsidiary records, and every cross-company read is
            recorded in the audit log.
          </p>
          {grantsQuery.error ? (
            <QueryErrorState
              error={grantsQuery.error}
              size="inline"
              action="load group read grants"
              onRetry={() => void grantsQuery.refetch()}
            />
          ) : grantsQuery.isLoading ? (
            <p className="mt-3 text-sm text-muted-foreground">Loading grants…</p>
          ) : (grantsQuery.data ?? []).length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">No group-wide read grants yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-border rounded-md border border-border">
              {(grantsQuery.data ?? []).map((grant) => (
                <li key={grant.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                    {grant.userName ?? grant.userId}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">{grant.userEmail ?? ""}</span>
                  <Badge variant="outline">read-only</Badge>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Revoke group read access for ${grant.userName ?? grant.userId}`}
                    disabled={revokeMutation.isPending}
                    onClick={() => revokeMutation.mutate(grant.userId)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end"
            onSubmit={(event) => {
              event.preventDefault();
              if (!grantUserId.trim()) return;
              grantMutation.mutate();
            }}
          >
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="group-read-user">User ID</Label>
              <Input
                id="group-read-user"
                placeholder="User id of a holding-company owner or administrator"
                value={grantUserId}
                onChange={(event) => setGrantUserId(event.target.value)}
              />
            </div>
            <Button type="submit" disabled={grantMutation.isPending || !grantUserId.trim()}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              Grant read access
            </Button>
          </form>
        </Card>
      ) : null}

      <Dialog open={!!editing} onOpenChange={(open) => (!open ? setEditing(null) : undefined)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit company profile</DialogTitle>
            <DialogDescription>{editing?.name}</DialogDescription>
          </DialogHeader>
          {form ? (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                saveMutation.mutate();
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="profile-legal-name">Legal name</Label>
                <Input
                  id="profile-legal-name"
                  value={form.legalName}
                  onChange={(event) => setForm({ ...form, legalName: event.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="profile-registration">Registration number</Label>
                <Input
                  id="profile-registration"
                  value={form.registrationNumber}
                  onChange={(event) => setForm({ ...form, registrationNumber: event.target.value })}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="profile-country">Country (ISO)</Label>
                  <Input
                    id="profile-country"
                    maxLength={2}
                    value={form.country}
                    onChange={(event) => setForm({ ...form, country: event.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="profile-currency">Base currency</Label>
                  <Input
                    id="profile-currency"
                    maxLength={3}
                    value={form.baseCurrency}
                    onChange={(event) => setForm({ ...form, baseCurrency: event.target.value })}
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="profile-timezone">Time zone</Label>
                  <Input
                    id="profile-timezone"
                    value={form.timezone}
                    onChange={(event) => setForm({ ...form, timezone: event.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="profile-fiscal">Fiscal year starts</Label>
                  <NativeSelect
                    id="profile-fiscal"
                    value={form.fiscalYearStartMonth}
                    onChange={(event) => setForm({ ...form, fiscalYearStartMonth: event.target.value })}
                  >
                    {MONTHS.map((month, index) => (
                      <option key={month} value={String(index + 1)}>
                        {month}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={saveMutation.isPending}>
                  {saveMutation.isPending ? "Saving…" : "Save profile"}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
