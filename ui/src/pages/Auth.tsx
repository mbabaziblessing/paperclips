import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "@/lib/router";
import { authApi } from "../api/auth";
import { healthApi } from "../api/health";
import { describeError } from "../api/errors";
import { CloudSignIn } from "@/components/CloudSignIn";
import { clearCloudSignInAttempt } from "@/lib/cloud-sign-in";
import { tenantSignInReturnPath } from "@/lib/cloudLinks";
import { queryKeys } from "../lib/queryKeys";
import { getRememberedInvitePath } from "../lib/invite-memory";
import { WORKSPACE_ONBOARDING_PATH } from "../lib/onboarding-route";
import { Button } from "@/components/ui/button";
import { AsciiArtAnimation } from "@/components/AsciiArtAnimation";
import { PaperclipLoading } from "@/components/AnimatedPaperclipIcon";
import { ThemeToggle } from "@/components/ThemeToggle";
import { FbosLogo } from "../components/FbosLogo";
import { QueryErrorState, useQueryView } from "../components/QueryView";

type AuthMode = "sign_in" | "sign_up" | "forgot_password";

/**
 * Versions of the placeholder legal documents the sign-up form links to. Bump
 * both when the text changes; the server stores what the person accepted.
 *
 * LAUNCH REQUIREMENT: the documents are placeholders and need legal review.
 */
export const TERMS_VERSION = "2026-12-draft";
export const PRIVACY_VERSION = "2026-12-draft";

export function AuthPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [mode, setMode] = useState<AuthMode>("sign_in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = "auth-error";

  const nextPath = useMemo(
    () => tenantSignInReturnPath(searchParams.get("next") || getRememberedInvitePath() || "/"),
    [searchParams],
  );
  const healthQuery = useQuery({
    queryKey: queryKeys.health,
    queryFn: () => healthApi.get(),
  });
  const sessionQuery = useQuery({
    queryKey: queryKeys.auth.session,
    queryFn: () => authApi.getSession(),
  });
  const { data: session, isLoading: isSessionLoading, error: sessionError } = sessionQuery;
  // One boot-time answer for the sign-in page: an outage stays on the loading
  // screen,and a no-data failure gets readable copy with Retry instead of a
  // raw error line so a transient blip cannot be mistaken for self-hosted mode.

  const bootError = healthQuery.error ?? sessionError;

  // A new account on an authenticated instance continues into the self-serve
  // workspace form; signing in returns to wherever the person was headed.
  const postAuthPath =
    mode === "sign_up" && healthQuery.data?.deploymentMode === "authenticated"
      ? WORKSPACE_ONBOARDING_PATH
      : nextPath;

  const bootRefetching = healthQuery.isFetching || sessionQuery.isFetching;

  useEffect(() => {
    if (session) {
      clearCloudSignInAttempt();
      navigate(postAuthPath, { replace: true });
    }
  }, [session, navigate, postAuthPath]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (mode === "forgot_password") {
        await authApi.requestPasswordReset(email.trim());
        return;
      }
      if (mode === "sign_in") {
        await authApi.signInEmail({ email: email.trim(), password });
        return;
      }
      await authApi.signUpEmail({
        name: name.trim(),
        email: email.trim(),
        password,
        termsVersion: TERMS_VERSION,
        privacyVersion: PRIVACY_VERSION,
      });
    },
    onSuccess: async () => {
      setError(null);
      if (mode === "forgot_password") {
        setResetSent(true);
        return;
      }
      await queryClient.invalidateQueries({ queryKey: queryKeys.auth.session });
      await queryClient.invalidateQueries({ queryKey: queryKeys.health });
      // Reset rather than invalidate: the `["companies"]` entry is shared app-wide and
      // is not account-scoped, so invalidating leaves the previous account's list
      // readable (and any fetch for that session in flight) until the refetch lands.
      // Sign-in can change accounts, so drop the list outright.
      await queryClient.resetQueries({ queryKey: queryKeys.companies.all });
      navigate(postAuthPath, { replace: true });
    },
    onError: (err) => {
      const body = describeError(err).body;
      // Do not confirm whether an address is already registered: the server's
      // duplicate-account error is reported as a generic failure.
      if (mode === "sign_up" && /already exists|user_already_exists/i.test(body)) {
        setError("We couldn't create an account with those details. Try signing in or resetting your password.");
        return;
      }
      setError(body);
    },
  });

  const canSubmit =
    mode === "forgot_password"
      ? email.trim().length > 0
      : email.trim().length > 0 &&
        password.trim().length > 0 &&
        (mode === "sign_in" ||
          (name.trim().length > 0 && password.trim().length >= 8 && acceptedTerms));

  if (healthQuery.isLoading || isSessionLoading || session) {
    return (
      <div className="fixed inset-0 flex items-center justify-center">
        <PaperclipLoading className="min-h-0" />
      </div>
    );
  }
// A health/session failure must not be mistaken for a self-hosted instance.
  if (bootError) {
    return (
      <QueryErrorState
        size="panel"
        className="p-6"
        error={bootError}
        action="check sign-in"
        onRetry={() => {
          void healthQuery.refetch();
          void sessionQuery.refetch();
        }}
        retrying={bootRefetching}
      />
    );
  }

  if (healthQuery.data?.cloud) {
    return <CloudSignIn cloud={healthQuery.data.cloud} returnTo={nextPath} />;
  }

  return (
    <div className="fixed inset-0 flex bg-background">
      <div className="absolute top-4 right-4 z-10">
        <ThemeToggle />
      </div>
      {/* Left half — form */}
      <div className="w-full md:w-1/2 flex flex-col overflow-y-auto">
        <div className="w-full max-w-md mx-auto my-auto px-8 py-12">
          <div className="mb-8">
            <FbosLogo />
          </div>

          <h1 className="text-xl font-semibold">
            {mode === "sign_in"
              ? "Sign in to FBOS"
              : mode === "sign_up"
                ? "Create your FBOS account"
                : "Reset your password"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {mode === "sign_in"
              ? "Use your email and password to access this instance."
              : mode === "sign_up"
                ? "Create an account for this instance, then set up your business workspace."
                : "Enter your email address and we will send a reset link if an account exists."}
          </p>

          <form
            className="mt-6 space-y-4"
            method="post"
            action={mode === "sign_up" ? "/api/auth/sign-up/email" : "/api/auth/sign-in/email"}
            onSubmit={(event) => {
              event.preventDefault();
              if (mutation.isPending) return;
              if (!canSubmit) {
                setError("Please fill in all required fields.");
                return;
              }
              mutation.mutate();
            }}
          >
            {mode === "sign_up" && (
              <div>
                <label htmlFor="name" className="text-xs text-muted-foreground mb-1 block">Name</label>
                <input
                  id="name"
                  name="name"
                  className="w-full rounded-md border border-border bg-transparent px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring placeholder:text-muted-foreground/50"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  autoComplete="name"
                  required
                  aria-required="true"
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? errorId : undefined}
                  autoFocus
                />
              </div>
            )}
            <div>
              <label htmlFor="email" className="text-xs text-muted-foreground mb-1 block">Email</label>
              <input
                id="email"
                name="email"
                className="w-full rounded-md border border-border bg-transparent px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring placeholder:text-muted-foreground/50"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="username"
                required
                aria-required="true"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                autoFocus={mode === "sign_in"}
              />
            </div>
            {mode !== "forgot_password" && (
            <div>
              <label htmlFor="password" className="text-xs text-muted-foreground mb-1 block">Password</label>
              <input
                id="password"
                name="password"
                className="w-full rounded-md border border-border bg-transparent px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring placeholder:text-muted-foreground/50"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete={mode === "sign_in" ? "current-password" : "new-password"}
                required
                aria-required="true"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
              />
            </div>
            )}
            {mode === "sign_in" && (
              <div className="text-right">
                <button
                  type="button"
                  className="text-xs text-muted-foreground underline underline-offset-2"
                  onClick={() => {
                    setError(null);
                    setResetSent(false);
                    setMode("forgot_password");
                  }}
                >
                  Forgot password?
                </button>
              </div>
            )}
            {mode === "sign_up" && (
              <label className="flex items-start gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={acceptedTerms}
                  onChange={(event) => setAcceptedTerms(event.target.checked)}
                  required
                />
                <span>
                  I accept the{" "}
                  <a
                    className="text-foreground underline underline-offset-2"
                    href="/legal/terms"
                    target="_blank"
                    rel="noreferrer"
                  >
                    terms of service
                  </a>{" "}
                  and{" "}
                  <a
                    className="text-foreground underline underline-offset-2"
                    href="/legal/privacy"
                    target="_blank"
                    rel="noreferrer"
                  >
                    privacy policy
                  </a>
                  .
                </span>
              </label>
            )}
            {resetSent && (
              <p role="status" className="text-xs text-muted-foreground">
                If an account exists for that address, a reset link is on its way. Check your inbox.
              </p>
            )}
            {error && (
              <p id={errorId} role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
            <Button
              type="submit"
              disabled={mutation.isPending}
              aria-disabled={!canSubmit || mutation.isPending}
              className={`w-full ${!canSubmit && !mutation.isPending ? "opacity-50" : ""}`}
            >
              {mutation.isPending
                ? "Working…"
                : mode === "sign_in"
                  ? "Sign In"
                  : mode === "sign_up"
                    ? "Create Account"
                    : "Send reset link"}
            </Button>
          </form>

          <div className="mt-5 text-sm text-muted-foreground">
            {mode === "sign_in" ? "Need an account?" : "Already have an account?"}{" "}
            <button
              type="button"
              className="font-medium text-foreground underline underline-offset-2"
              onClick={() => {
                setError(null);
                setMode(mode === "sign_in" ? "sign_up" : "sign_in");
              }}
            >
              {mode === "sign_in" ? "Create one" : "Sign in"}
            </button>
          </div>
        </div>
      </div>

      {/* Right half — ASCII art animation (hidden on mobile) */}
      <div className="hidden md:block w-1/2 overflow-hidden">
        <AsciiArtAnimation />
      </div>
    </div>
  );
}
