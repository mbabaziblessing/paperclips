import { FbosLogo } from "../components/FbosLogo";

/**
 * PLACEHOLDER legal documents.
 *
 * LAUNCH REQUIREMENT: this text is a stub written for engineering, not legal
 * advice. A lawyer must review and replace both documents, and their versions
 * in `Auth.tsx` must be bumped so new sign-ups record the reviewed text.
 */

const DOCUMENTS = {
  terms: {
    title: "Terms of Service",
    version: "2026-12-draft",
    paragraphs: [
      "These terms are a placeholder and are not legal advice. They will be replaced before the public launch.",
      "FBOS provides a workspace for a business to organise its operations and to run AI agents on its behalf. You are responsible for the content you add and for the actions you ask your agents to take.",
      "You must keep your account credentials secure and tell us promptly if you believe they have been compromised.",
      "We may suspend a workspace that is used unlawfully or in a way that harms other customers or the service.",
    ],
  },
  privacy: {
    title: "Privacy Policy",
    version: "2026-12-draft",
    paragraphs: [
      "This policy is a placeholder and is not legal advice. It will be replaced before the public launch.",
      "We store the account details you provide, the business records you create in your workspace, and the usage needed to operate and secure the service.",
      "Your workspace data is isolated from other customers. We do not sell it.",
      "You can ask us to export or delete your workspace data, subject to legal retention requirements.",
    ],
  },
} as const;

export function LegalDocumentPage({ document }: { document: "terms" | "privacy" }) {
  const doc = DOCUMENTS[document];
  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <div className="mb-6">
        <FbosLogo />
      </div>
      <div className="rounded-lg border border-border bg-card p-6">
        <p className="mb-4 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          Placeholder text — pending legal review. Version {doc.version}.
        </p>
        <h1 className="text-2xl font-semibold">{doc.title}</h1>
        <div className="mt-4 space-y-3 text-sm text-muted-foreground">
          {doc.paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>
      </div>
    </div>
  );
}
