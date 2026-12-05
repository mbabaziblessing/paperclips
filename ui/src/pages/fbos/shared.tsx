import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";
import { queryKeys } from "@/lib/queryKeys";
import { fbosOrganisationApi, type FbosCapabilities } from "@/api/fbosOrganisation";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export function useFbosCapabilities(companyId: string | null | undefined) {
  return useQuery({
    queryKey: queryKeys.fbos.capabilities(companyId ?? "none"),
    queryFn: () => fbosOrganisationApi.getCapabilities(companyId!),
    enabled: !!companyId,
  });
}

export function hasCapability(
  capabilities: FbosCapabilities | undefined,
  area: "companyProfile" | "departments" | "workforce",
  action: "read" | "manage",
): boolean {
  return capabilities?.[area][action] === true;
}

export function FbosAccessDenied({ message }: { message: string }) {
  return (
    <Card className="flex items-start gap-3 border-dashed px-5 py-6">
      <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
      <div>
        <p className="text-sm font-medium text-foreground">Restricted area</p>
        <p className="mt-1 text-sm text-muted-foreground">{message}</p>
      </div>
    </Card>
  );
}

export function FbosEmpty({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <Card className="border-dashed px-6 py-10 text-center">
      <p className="text-sm font-medium text-foreground">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{description}</p>
      {children ? <div className="mt-4 flex justify-center gap-2">{children}</div> : null}
    </Card>
  );
}

export const EMPLOYMENT_TYPE_LABELS: Record<string, string> = {
  full_time: "Full-time",
  part_time: "Part-time",
  contract: "Contract",
  intern: "Intern",
};

export const EMPLOYMENT_STATUS_LABELS: Record<string, string> = {
  active: "Active",
  on_leave: "On leave",
  ended: "Ended",
};

export const DEPARTMENT_KIND_LABELS: Record<string, string> = {
  executive: "Executive",
  operating: "Operating",
  support: "Support",
};

export function employmentStatusVariant(status: string): "default" | "secondary" | "outline" {
  if (status === "active") return "default";
  if (status === "on_leave") return "secondary";
  return "outline";
}

export function DepartmentStatusBadge({ status }: { status: string }) {
  return (
    <Badge variant={status === "active" ? "secondary" : "outline"}>
      {status === "active" ? "Active" : "Archived"}
    </Badge>
  );
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}
