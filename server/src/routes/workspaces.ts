import { Router } from "express";
import type { Db } from "@paperclipai/db";
import { createWorkspaceSchema } from "@paperclipai/shared";
import { forbidden, tooManyRequests, unauthorized } from "../errors.js";
import { validate } from "../middleware/validate.js";
import { createInviteRateLimiter } from "../services/invite-rate-limit.js";
import { isCloudManagedInstance } from "../services/cloud-instance.js";
import { workspacesService } from "../services/workspaces.js";

/**
 * Self-serve workspace creation (`POST /api/workspaces`).
 *
 * This is the public sign-up path. It is not `POST /companies`: that route stays
 * instance-admin only, while this one lets any signed-in person create a
 * workspace they own. It is bounded per person (a workspace limit and a rate
 * limit) and it is unavailable on a Cloud-managed instance, where company
 * creation belongs to Cloud.
 */

/** A person may create a handful of workspaces a minute; the total is capped separately. */
export const WORKSPACE_RATE_LIMIT_WINDOW_MS = 60_000;
export const WORKSPACE_RATE_LIMIT_MAX_REQUESTS = 5;

export function workspacesRoutes(db: Db) {
  const svc = workspacesService(db);
  const router = Router();
  const limiter = createInviteRateLimiter({
    windowMs: WORKSPACE_RATE_LIMIT_WINDOW_MS,
    maxRequests: WORKSPACE_RATE_LIMIT_MAX_REQUESTS,
  });

  router.post("/", validate(createWorkspaceSchema), async (req, res) => {
    if (req.actor.type !== "board") {
      throw unauthorized("Sign in to create a workspace.");
    }
    if (isCloudManagedInstance()) {
      throw forbidden("Workspace creation is managed by Paperclip Cloud", { code: "cloud_managed" });
    }
    const ownerUserId = req.actor.userId?.trim();
    if (!ownerUserId) {
      throw unauthorized("Sign in to create a workspace.");
    }

    // Keyed by person rather than IP: the endpoint is authenticated, and one
    // person signing up several businesses is the case worth bounding.
    const limit = limiter.consume(ownerUserId);
    if (!limit.allowed) {
      res.setHeader("Retry-After", String(limit.retryAfterSeconds));
      throw tooManyRequests("Too many workspaces created. Wait a minute and try again.", {
        retryAfterSeconds: limit.retryAfterSeconds,
      });
    }

    const workspace = await svc.create({ ownerUserId, workspace: req.body });
    await svc.provision(workspace.companyId);
    res.status(201).json(workspace);
  });

  return router;
}
