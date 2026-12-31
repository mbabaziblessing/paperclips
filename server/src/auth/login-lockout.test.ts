import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import {
  LOGIN_LOCKOUT_MAX_FAILURES,
  loginLockoutMiddleware,
  resetLoginLockoutState,
} from "./login-lockout.js";

function appWithSignIn() {
  const app = express();
  app.use(express.json());
  app.use("/api/auth/sign-in/email", loginLockoutMiddleware());
  app.post("/api/auth/sign-in/email", (req, res) => {
    if (req.body?.password === "correct") {
      res.status(200).json({ ok: true });
      return;
    }
    res.status(401).json({ message: "Invalid email or password" });
  });
  return app;
}

describe("login lockout", () => {
  beforeEach(() => resetLoginLockoutState());

  it("locks an account after repeated failures and reports Retry-After", async () => {
    const app = appWithSignIn();
    for (let attempt = 0; attempt < LOGIN_LOCKOUT_MAX_FAILURES; attempt += 1) {
      await request(app)
        .post("/api/auth/sign-in/email")
        .send({ email: "owner@example.test", password: "wrong" })
        .expect(401);
    }

    const locked = await request(app)
      .post("/api/auth/sign-in/email")
      .send({ email: "owner@example.test", password: "wrong" })
      .expect(429);
    expect(locked.body.code).toBe("account_locked");
    expect(Number(locked.headers["retry-after"])).toBeGreaterThan(0);

    // The right password is refused too while the lock is active: the lock is
    // about the account, not about whether this guess happened to be correct.
    await request(app)
      .post("/api/auth/sign-in/email")
      .send({ email: "owner@example.test", password: "correct" })
      .expect(429);
  });

  it("does not lock a different address", async () => {
    const app = appWithSignIn();
    for (let attempt = 0; attempt < LOGIN_LOCKOUT_MAX_FAILURES; attempt += 1) {
      await request(app)
        .post("/api/auth/sign-in/email")
        .send({ email: "one@example.test", password: "wrong" })
        .expect(401);
    }
    await request(app)
      .post("/api/auth/sign-in/email")
      .send({ email: "two@example.test", password: "correct" })
      .expect(200);
  });

  it("clears the counter after a successful sign-in", async () => {
    const app = appWithSignIn();
    for (let attempt = 0; attempt < LOGIN_LOCKOUT_MAX_FAILURES - 1; attempt += 1) {
      await request(app)
        .post("/api/auth/sign-in/email")
        .send({ email: "reset@example.test", password: "wrong" })
        .expect(401);
    }
    await request(app)
      .post("/api/auth/sign-in/email")
      .send({ email: "reset@example.test", password: "correct" })
      .expect(200);

    for (let attempt = 0; attempt < LOGIN_LOCKOUT_MAX_FAILURES - 1; attempt += 1) {
      await request(app)
        .post("/api/auth/sign-in/email")
        .send({ email: "reset@example.test", password: "wrong" })
        .expect(401);
    }
    // The earlier failures were forgotten, so the account is not locked yet.
    await request(app)
      .post("/api/auth/sign-in/email")
      .send({ email: "reset@example.test", password: "correct" })
      .expect(200);
  });
});
