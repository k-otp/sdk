/** Starts the handler on a random port with the mock API and runs the flow. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createOtpServerClient } from "@k-otp/sdk/server";
import { createHandler } from "./app.ts";
import { mockFetch } from "./mock-fetch.ts";
import { readWallet } from "./wallet.ts";

// Records the idempotency key of every issue request; `failNextIssue` makes
// the next one fail like a dropped connection (an ambiguous outcome).
const issueKeys: string[] = [];
let failNextIssue = false;
let loseVerifyResponse = false;
let rejectConsumed = false;
let statusFailure = false;
let statusIssueOverride: string | undefined;
let verifyCalls = 0;
const statusIds: string[] = [];
const apiFetch: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  if (new URL(request.url).pathname.endsWith("/issue")) {
    const body = (await request.clone().json()) as { idempotencyKey: string };
    issueKeys.push(body.idempotencyKey);
    if (failNextIssue) {
      failNextIssue = false;
      throw new TypeError("fetch failed");
    }
  }
  const url = new URL(request.url);
  if (url.pathname.endsWith("/verify")) {
    verifyCalls++;
    if (rejectConsumed) {
      const { issueId } = (await request.json()) as { issueId: string };
      return Response.json({
        issueId,
        verified: false,
        reasonCode: "ALREADY_VERIFIED",
        expiresAt: new Date().toISOString(),
        attemptsRemaining: 4,
      });
    }
    const response = await mockFetch(request);
    if (loseVerifyResponse) {
      loseVerifyResponse = false;
      throw new TypeError("response lost after verification");
    }
    return response;
  }
  if (url.pathname.endsWith("/status")) {
    statusIds.push(url.searchParams.get("issueId") ?? "");
    if (statusFailure) throw new TypeError("status unavailable");
    if (statusIssueOverride)
      return Response.json({
        issueId: statusIssueOverride,
        purpose: "signup",
        verificationStatus: "verified",
      });
  }
  return mockFetch(request);
};

const server = createServer(
  createHandler(createOtpServerClient({ apiKey: "sk_mock", fetch: apiFetch })),
);
await new Promise<void>((resolve) => server.listen(0, resolve));
const base = `http://localhost:${(server.address() as AddressInfo).port}`;
let cookie = "";
const post = async (path: string, body: unknown) => {
  const res = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
  };
};

try {
  assert.equal((await post("/api/otp/send", "{not json")).status, 400);
  // An oversize body gets the 400 (drained), not a connection reset.
  const huge = await post("/api/otp/send", `"${"x".repeat(50_000)}"`);
  assert.deepEqual(huge, { status: 400, body: { error: "INVALID_BODY" } });
  assert.equal(
    (await post("/api/otp/send", { phoneNumber: "abc" })).status,
    400,
  );
  // Past the drain cap the server gives up and drops the connection without
  // writing to the destroyed socket.
  await assert.rejects(post("/api/otp/send", "x".repeat(2_000_000)));

  // An ambiguous failure keeps the key; the retry of the same send reuses it.
  failNextIssue = true;
  assert.equal(
    (await post("/api/otp/send", { phoneNumber: "010-1234-5678" })).status,
    503,
  );
  assert.equal(
    (await post("/api/otp/send", { phoneNumber: "010-1234-5678" })).status,
    200,
  );
  assert.equal(issueKeys.length, 2);
  assert.equal(issueKeys[1], issueKeys[0]);

  const wrong = await post("/api/otp/verify", { code: "000000" });
  assert.deepEqual(wrong.body, {
    verified: false,
    reasonCode: "MISMATCH",
    attemptsRemaining: 4,
  });
  const right = await post("/api/otp/verify", { code: "123456" });
  assert.equal(right.body.verified, true);
  // A double submit stays verified (the API would say ALREADY_VERIFIED).
  const again = await post("/api/otp/verify", { code: "123456" });
  assert.equal(again.body.verified, true);

  // A new send after success is a new attempt with a new key.
  assert.equal(
    (await post("/api/otp/send", { phoneNumber: "010-1234-5678" })).status,
    200,
  );
  assert.notEqual(issueKeys.at(-1), issueKeys[0]);
  const ownerCookie = cookie;
  const ownerIssue = `mock-${issueKeys.at(-1)}`;
  rejectConsumed = true;
  const consumed = await post("/api/otp/verify", { code: "123456" });
  assert.equal(consumed.body.verified, false);
  assert.equal(consumed.body.reasonCode, "ALREADY_VERIFIED");
  rejectConsumed = false;
  loseVerifyResponse = true;
  assert.equal((await post("/api/otp/verify", { code: "123456" })).status, 503);
  const callsAfterLoss = verifyCalls;
  cookie = "";
  assert.equal(
    (await post("/api/otp/verify", { issueId: ownerIssue, code: "123456" }))
      .status,
    409,
  );
  assert.equal(statusIds.length, 0);
  cookie = ownerCookie;
  statusFailure = true;
  assert.equal((await post("/api/otp/verify", {})).status, 503);
  statusFailure = false;
  statusIssueOverride = "another-issue";
  assert.equal((await post("/api/otp/verify", {})).status, 409);
  statusIssueOverride = undefined;
  assert.equal(
    (await post("/api/otp/verify", { issueId: "ignored" })).body.verified,
    true,
  );
  assert.equal((await post("/api/otp/verify", {})).body.verified, true);
  assert.deepEqual(statusIds, [ownerIssue, ownerIssue, ownerIssue]);
  assert.equal(verifyCalls, callsAfterLoss);

  // A lost response to an incorrect code must leave the challenge pending.
  await post("/api/otp/send", { phoneNumber: "010-1234-5678" });
  loseVerifyResponse = true;
  assert.equal((await post("/api/otp/verify", { code: "000000" })).status, 503);
  assert.deepEqual(await post("/api/otp/verify", { issueId: ownerIssue }), {
    status: 409,
    body: { error: "VERIFICATION_PENDING" },
  });
  assert.equal(verifyCalls, callsAfterLoss + 1);
  console.log(
    "ok - node-server session-bound send/verify and lost response recovery",
  );

  // The organization wallet (API 1.4.0): shared balance + this app's debits.
  const wallet = await readWallet(
    createOtpServerClient({ apiKey: "sk_mock", fetch: apiFetch }),
  );
  assert.deepEqual(wallet, {
    balance: 999,
    scope: "organization",
    walletId: "org:org_mock",
    recentAppDebits: 1,
  });
  console.log("ok - node-server organization wallet (mock)");
} finally {
  server.close();
  // Keep-alive sockets of fetch would otherwise hold the process open.
  server.closeAllConnections();
}
