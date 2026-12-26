import { describe, expect, test } from "bun:test";
import { OtpApiError, otpErrorFromResponse } from "../src/core/errors";
import { createOtpServerClient, getOtpErrorReason } from "../src/server";
import { json, mockFetch } from "./helpers";

const onceId = `onc_${"a".repeat(32)}`;
const textId = `txt_${"b".repeat(32)}`;
const entryId = `ent_${"c".repeat(32)}`;
const issued = (issueId: string) => ({
  issueId,
  receiveExpiresAt: "2026-12-20T00:00:00.000Z",
  action: { type: "simulate" },
});

describe("text verification and Once on a server", () => {
  test("retains the server marker and decimal delay without copying arbitrary headers", () => {
    const limited = otpErrorFromResponse(
      429,
      { defined: true, data: { retryAfterMs: 1201 } },
      { "retry-after": "2", authorization: "hidden" },
    );
    expect(limited.defined).toBe(true);
    expect(limited.retryAfterSeconds).toBe("2");
    expect(limited.retryAfterMs).toBe(1201);
    expect(JSON.stringify(limited)).not.toContain("hidden");
    expect(otpErrorFromResponse(409, { defined: false }).defined).toBe(false);
    const invalid = otpErrorFromResponse(
      502,
      { defined: "false" },
      { "retry-after": "x" },
    );
    expect(invalid.defined).toBeUndefined();
    expect(invalid.retryAfterSeconds).toBeUndefined();
  });

  test("server JSON requests keep the shared credential and error guards", async () => {
    const { fetch, calls } = mockFetch(
      () =>
        new Response("please wait", {
          status: 429,
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "retry-after": "2",
            "x-request-id": "id-1",
          },
        }),
    );
    const api = createOtpServerClient({
      apiKey: "sk_live_1",
      fetch,
      headers: {
        Authorization: "wrong",
        "Idempotency-Key": "wrong",
        "Content-Disposition": "attachment",
        "Content-Type": "text/plain",
      },
    });
    const error = await api.once
      .issue({ idempotencyKey: "attempt" })
      .catch((value: unknown) => value);
    expect(error).toMatchObject({
      status: 429,
      requestId: "id-1",
      retryAfterMs: 2000,
      data: "please wait",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer sk_live_1");
    expect(calls[0]?.headers.get("idempotency-key")).toBe("attempt");
    expect(calls[0]?.headers.get("content-type")).toBe("application/json");
    expect(calls[0]?.headers.has("content-disposition")).toBe(false);
  });

  test("rejects redirects, non-JSON and malformed success without a second request", async () => {
    for (const response of [
      new Response(null, {
        status: 307,
        headers: { location: "https://example.invalid" },
      }),
      new Response('{"verified":true}', {
        headers: { "content-type": "text/html" },
      }),
      new Response("{", { headers: { "content-type": "application/json" } }),
      new Response(null, { status: 204 }),
    ]) {
      const { fetch, calls } = mockFetch(() => response);
      const api = createOtpServerClient({ apiKey: "sk_live_1", fetch });
      const error = await api.text
        .verify({ issueId: textId })
        .catch((value: unknown) => value);
      expect(error).toMatchObject({ code: "UNKNOWN", status: response.status });
      expect(calls).toHaveLength(1);
    }
  });

  test("an interrupted stream remains a network error", async () => {
    const { fetch } = mockFetch(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new TypeError("interrupted"));
            },
          }),
          {
            headers: {
              "content-type": "application/json",
              "x-request-id": "id-2",
            },
          },
        ),
    );
    const api = createOtpServerClient({ apiKey: "sk_live_1", fetch });
    const error = await api.text
      .verify({ issueId: textId })
      .catch((value: unknown) => value);
    expect(error).toMatchObject({
      code: "NETWORK_ERROR",
      status: 0,
      requestId: "id-2",
    });
  });

  test("routes all four calls, mirroring only issuance keys", async () => {
    const { fetch, calls } = mockFetch(({ url }) => {
      switch (url.pathname) {
        case "/v1/text/issue":
          return json(200, issued(textId));
        case "/v1/once/issue":
          return json(200, issued(onceId));
        case "/v1/text/verify":
          return json(200, { verified: true });
        case "/v1/once/confirm":
          return json(200, { status: "accepted", entryId });
        default:
          throw new Error("unexpected path");
      }
    });
    const client = createOtpServerClient({
      apiKey: "sk_live_1",
      baseUrl: "https://api.example.test/v1",
      fetch,
    });
    const text = await client.text.issue({
      phoneNumber: "01000000001",
      purpose: "signup",
      idempotencyKey: " signup ",
    });
    expect(await client.text.verify({ issueId: text.issueId })).toEqual({
      verified: true,
    });
    const once = await client.once.issue({ idempotencyKey: "first" });
    expect(await client.once.confirm({ issueId: once.issueId })).toEqual({
      status: "accepted",
      entryId,
    });
    await client.once.issue({
      campaignId: "default",
      idempotencyKey: "second",
    });
    expect(calls.map((c) => c.headers.get("idempotency-key"))).toEqual([
      "signup",
      null,
      "first",
      null,
      "second",
    ]);
    expect(calls.map((c) => c.body)).toEqual([
      {
        idempotencyKey: "signup",
        phoneNumber: "01000000001",
        purpose: "signup",
      },
      { issueId: textId },
      { idempotencyKey: "first" },
      { issueId: onceId },
      { idempotencyKey: "second", campaignId: "default" },
    ]);
  });

  test("preserves a campaign deadline and validates the UTC date before transport", async () => {
    const { fetch, calls } = mockFetch(() => json(200, issued(onceId)));
    const client = createOtpServerClient({
      apiKey: "sk_live_1",
      baseUrl: "https://api.example.test/v1",
      fetch,
    });
    const input = {
      campaignId: "event",
      endsAt: "2027-03-01T00:00:00Z",
      idempotencyKey: "event-1",
    };
    await client.once.issue(input);
    expect(calls[0]?.body).toEqual(input);
    for (const endsAt of ["2027-02-29T00:00:00Z", "2027-02-28T12:00:00", ""]) {
      expect(
        await client.once
          .issue({ ...input, endsAt })
          .catch((error: unknown) => error),
      ).toBeInstanceOf(OtpApiError);
    }
    expect(calls).toHaveLength(1);
  });

  test("rejects malformed campaign IDs, crossed IDs and unknown results", async () => {
    const { fetch, calls } = mockFetch(() =>
      json(200, { status: "accepted", entryId: textId }),
    );
    const client = createOtpServerClient({
      apiKey: "sk_live_1",
      baseUrl: "https://api.example.test/v1",
      fetch,
    });
    for (const invalid of [
      () => client.once.issue({ campaignId: " ", idempotencyKey: "key" }),
      () => client.once.confirm({ issueId: textId }),
      () => client.text.verify({ issueId: onceId }),
    ]) {
      expect(await invalid().catch((error: unknown) => error)).toMatchObject({
        code: "BAD_REQUEST",
        status: 400,
      });
    }
    expect(calls).toHaveLength(0);
    expect(
      await client.once
        .confirm({ issueId: onceId })
        .catch((error: unknown) => error),
    ).toMatchObject({ code: "UNKNOWN", status: 200 });
    expect(calls).toHaveLength(1);
  });
});

test("verify refuses Text and Once IDs but still takes a spread issue result", async () => {
  const { fetch, calls } = mockFetch(() =>
    json(200, { issueId: "iss_1", verified: true }),
  );
  const client = createOtpServerClient({ apiKey: "sk_live_1", fetch });
  for (const issueId of [textId, onceId])
    expect(
      await client
        .verify({ issueId, code: "123456" })
        .catch((error: unknown) => error),
    ).toMatchObject({ code: "BAD_REQUEST", status: 400 });
  expect(calls).toHaveLength(0);
  // `issue` results carry `mode`; callers may spread them into `verify`.
  const issue = { issueId: "iss_1", mode: "live" };
  expect(await client.verify({ ...issue, code: "123456" })).toMatchObject({
    verified: true,
  });
  expect(calls).toHaveLength(1);
});

test("insufficient balance never triggers automatic reissue or an extra request", async () => {
  let funded = false;
  const { fetch, calls } = mockFetch(({ url }) =>
    funded
      ? json(
          200,
          url.pathname.endsWith("/verify")
            ? { verified: true }
            : { status: "accepted", entryId },
        )
      : json(409, {
          defined: true,
          code: "CONFLICT",
          status: 409,
          message: "The request cannot be completed.",
          data: { reason: "insufficient_balance" },
        }),
  );
  const client = createOtpServerClient({
    apiKey: "sk_live_1",
    baseUrl: "https://api.example.test/v1",
    fetch,
  });
  const verify = () => client.text.verify({ issueId: textId });
  const confirm = () => client.once.confirm({ issueId: onceId });
  for (const operation of [verify, confirm]) {
    const failure: unknown = await operation().catch((error: unknown) => error);
    expect(failure).toMatchObject({ status: 409 });
    expect(getOtpErrorReason(failure)).toBe("insufficient_balance");
  }
  expect(calls).toHaveLength(2);
  funded = true;
  expect(await verify()).toEqual({ verified: true });
  expect(await confirm()).toEqual({ status: "accepted", entryId });
  expect(calls.map((call) => call.body)).toEqual([
    { issueId: textId },
    { issueId: onceId },
    { issueId: textId },
    { issueId: onceId },
  ]);
});

test("a repeated key whose request is gone rejects with NOT_FOUND", async () => {
  const { fetch, calls } = mockFetch(() =>
    json(404, {
      defined: true,
      code: "NOT_FOUND",
      status: 404,
      message: "Request not found.",
    }),
  );
  const client = createOtpServerClient({ apiKey: "sk_live_1", fetch });
  for (const issue of [
    () =>
      client.text.issue({
        phoneNumber: "01012345678",
        purpose: "signup",
        idempotencyKey: "signup-1",
      }),
    () => client.once.issue({ idempotencyKey: "entry-1" }),
  ]) {
    const failure = await issue().catch((error: unknown) => error);
    expect(failure).toMatchObject({
      code: "NOT_FOUND",
      status: 404,
      defined: true,
    });
    expect(getOtpErrorReason(failure)).toBeUndefined();
  }
  expect(calls).toHaveLength(2);
});

test("a pause names its reason and wait, and later fields do not break a result", async () => {
  const paused = otpErrorFromResponse(
    503,
    {
      defined: true,
      code: "SERVICE_UNAVAILABLE",
      status: 503,
      message: "Service temporarily unavailable.",
      data: { reason: "service_paused" },
    },
    { "retry-after": "60" },
  );
  expect(getOtpErrorReason(paused)).toBe("service_paused");
  expect(paused.retryAfterMs).toBe(60_000);
  expect(
    getOtpErrorReason(otpErrorFromResponse(503, { defined: true })),
  ).toBeUndefined();
  expect(
    getOtpErrorReason(
      otpErrorFromResponse(403, { data: { reason: "test_key_unsupported" } }),
    ),
  ).toBe("test_key_unsupported");

  const { fetch } = mockFetch(({ url }) => {
    const path = url.pathname;
    if (path.endsWith("/text/issue"))
      return json(200, { ...issued(textId), region: "kr" });
    if (path.endsWith("/text/verify"))
      return json(200, {
        verified: true,
        matchedAt: "2026-12-20T00:00:00.000Z",
      });
    return json(200, { status: "accepted", entryId, group: "winter" });
  });
  const client = createOtpServerClient({ apiKey: "sk_live_1", fetch });
  expect(
    await client.text.issue({
      phoneNumber: "01000000001",
      purpose: "signup",
      idempotencyKey: "attempt",
    }),
  ).toMatchObject({ issueId: textId });
  expect(await client.text.verify({ issueId: textId })).toMatchObject({
    verified: true,
  });
  expect(await client.once.confirm({ issueId: onceId })).toMatchObject({
    status: "accepted",
    entryId,
  });
});
