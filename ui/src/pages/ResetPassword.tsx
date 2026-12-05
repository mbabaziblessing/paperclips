import { useState } from "react";
import { useNavigate, useSearchParams } from "@/lib/router";
import { authApi } from "../api/auth";
import { describeError } from "../api/errors";
import { Button } from "@/components/ui/button";
import { FbosLogo } from "../components/FbosLogo";

const fieldClass =
  "w-full rounded-md border border-border bg-transparent px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring placeholder:text-muted-foreground/50";

/**
 * Password-reset landing page.
 *
 * The reset link carries a single-use token that Better Auth validates and
 * expires. Nothing on this page reveals whether an address exists: a bad or
 * expired token fails the same way for every visitor.
 */
export function ResetPasswordPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token")?.trim() ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const canSubmit = token.length > 0 && password.length >= 8 && password === confirm;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit || pending) return;
    setPending(true);
    setError(null);
    try {
      await authApi.resetPassword({ token, newPassword: password });
      navigate("/auth", { replace: true });
    } catch (err) {
      setError(describeError(err).body);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="fixed inset-0 flex items-center justify-center bg-background px-4">
      <div className="w-full max-w-md">
        <div className="mb-8">
          <FbosLogo />
        </div>
        <div className="rounded-lg border border-border bg-card p-6">
          <h1 className="text-xl font-semibold">Choose a new password</h1>
          {token.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">
              This reset link is missing its token. Request a new link from the sign-in page.
            </p>
          ) : (
            <form className="mt-6 space-y-4" onSubmit={submit}>
              <div>
                <label htmlFor="new-password" className="text-xs text-muted-foreground mb-1 block">
                  New password
                </label>
                <input
                  id="new-password"
                  className={fieldClass}
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="new-password"
                  minLength={8}
                  required
                  autoFocus
                />
              </div>
              <div>
                <label htmlFor="confirm-password" className="text-xs text-muted-foreground mb-1 block">
                  Confirm new password
                </label>
                <input
                  id="confirm-password"
                  className={fieldClass}
                  type="password"
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  autoComplete="new-password"
                  minLength={8}
                  required
                />
              </div>
              {password.length > 0 && password.length < 8 ? (
                <p className="text-xs text-muted-foreground">Use at least 8 characters.</p>
              ) : null}
              {confirm.length > 0 && password !== confirm ? (
                <p className="text-xs text-destructive">The passwords do not match.</p>
              ) : null}
              {error ? (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              ) : null}
              <Button type="submit" className="w-full" disabled={!canSubmit || pending}>
                {pending ? "Saving…" : "Set new password"}
              </Button>
            </form>
          )}
          <div className="mt-5 text-sm text-muted-foreground">
            <button
              type="button"
              className="font-medium text-foreground underline underline-offset-2"
              onClick={() => navigate("/auth", { replace: true })}
            >
              Back to sign in
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
