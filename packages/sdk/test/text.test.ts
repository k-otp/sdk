import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { OtpApiError } from "../src/core/errors";
import {
  createTextClient,
  createTextFlow,
  isTextSenderMismatch,
  type TextDraft,
  type TextSource,
} from "../src/text";
import { createQrCode } from "../src/text/qr";
import { errorEnvelope, json, mockFetch } from "./helpers";

const issueId = `txt_${"a".repeat(32)}`;
const number = "01012345678";
const inFuture = (ms = 120_000): string =>
  new Date(Date.now() + ms).toISOString();
/** Moves the clock instead of waiting, so a slow machine sees the same times. */
const pass = (ms: number): void => {
  setSystemTime(new Date(Date.now() + ms));
};
afterEach(() => {
  setSystemTime();
});
const draft = (fields: Partial<TextDraft> = {}): TextDraft => ({
  issueId,
  receiveExpiresAt: inFuture(),
  action: {
    type: "compose_text",
    destination: "0212345678",
    body: "ABCD-EFGH",
  },
  ...fields,
});
const failure = (
  code: OtpApiError["code"],
  status: number,
  reason?: string,
  more: object = {},
): OtpApiError =>
  new OtpApiError({
    code,
    status,
    message: "no",
    ...(reason ? { data: { reason, ...more } } : {}),
  });

/** A source that answers from a list and records what it was asked. */
const scripted = (
  issues: (TextDraft | Error)[],
  checks: (Awaited<ReturnType<TextSource["verify"]>> | Error)[] = [],
) => {
  const issued: Parameters<TextSource["issue"]>[0][] = [];
  const verified: string[] = [];
  const next = async <T>(list: (T | Error)[]): Promise<T> => {
    const value = list.shift();
    if (value === undefined) throw new Error("unexpected call");
    if (value instanceof Error) throw value;
    return value;
  };
  const source: TextSource = {
    issue: (input) => {
      issued.push(input);
      return next(issues);
    },
    verify: ({ issueId: id }) => {
      verified.push(id);
      return next(checks);
    },
  };
  return { source, issued, verified };
};

describe("Text client", () => {
  test("calls the two operations with a browser key", async () => {
    const { fetch, calls } = mockFetch(({ url }) =>
      json(200, url.pathname.endsWith("issue") ? draft() : { verified: true }),
    );
    const text = createTextClient({ apiKey: "pk_browser", fetch });
    await text.issue({
      phoneNumber: number,
      purpose: "contact",
      idempotencyKey: "attempt-1",
    });
    expect(await text.verify({ issueId })).toEqual({ verified: true });
    expect(calls.map((c) => c.url.pathname)).toEqual([
      "/v1/text/issue",
      "/v1/text/verify",
    ]);
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer pk_browser");
    expect(calls[0]?.headers.get("idempotency-key")).toBe("attempt-1");
    expect(calls[0]?.body).toEqual({
      phoneNumber: number,
      purpose: "contact",
      idempotencyKey: "attempt-1",
    });
  });

  test("refuses other numbers and purposes before a request", async () => {
    const { fetch, calls } = mockFetch(() => json(200, draft()));
    const text = createTextClient({ apiKey: "pk_browser", fetch });
    for (const input of [
      { phoneNumber: "0212345678", purpose: "signup", idempotencyKey: "k" },
      { phoneNumber: number, purpose: "login", idempotencyKey: "k" },
    ]) {
      expect(
        await text.issue(input as never).catch((error: unknown) => error),
      ).toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(
      await text.verify({ issueId: "onc_1" }).catch((error: unknown) => error),
    ).toMatchObject({ code: "BAD_REQUEST" });
    expect(calls).toHaveLength(0);
  });
});

describe("Text flow", () => {
  test("shows a code, waits and verifies only when asked", async () => {
    const { source, issued, verified } = scripted(
      [draft()],
      [{ verified: false }, { verified: true }],
    );
    const flow = createTextFlow(source);
    const waiting = await flow.start({
      phoneNumber: number,
      purpose: "signup",
    });
    expect(waiting.phase).toBe("waiting");
    expect(waiting.message).toEqual({
      destination: "0212345678",
      body: "ABCD-EFGH",
    });
    expect(waiting.remainingMs).toBeGreaterThan(100_000);
    expect(verified).toHaveLength(0);
    expect(await flow.check()).toMatchObject({
      phase: "waiting",
      pending: true,
    });
    expect(await flow.check()).toMatchObject({
      phase: "verified",
      phoneNumber: number,
      message: undefined,
    });
    expect(verified).toEqual([issueId, issueId]);
    // A second start for the verified number changes nothing.
    await flow.start({ phoneNumber: number, purpose: "signup" });
    expect(issued).toHaveLength(1);
  });

  test("retries with the same key until an answer, then takes a new one", async () => {
    let n = 0;
    const { source, issued } = scripted([
      failure("NETWORK_ERROR", 0),
      failure("CONFLICT", 409, "insufficient_balance"),
      draft({ receiveExpiresAt: inFuture(60_000) }),
      draft(),
    ]);
    const flow = createTextFlow(source, {
      createIdempotencyKey: () => `key-${++n}`,
    });
    const input = { phoneNumber: number, purpose: "signup" } as const;
    expect((await flow.start(input)).error?.code).toBe("NETWORK_ERROR");
    expect((await flow.start(input)).phase).toBe("idle");
    expect((await flow.start(input)).phase).toBe("waiting");
    pass(60_001);
    await flow.start(input);
    expect(issued.map((i) => i.idempotencyKey)).toEqual([
      "key-1",
      "key-1",
      "key-1",
      "key-2",
    ]);
  });

  test("a used key and another number get a key of their own", async () => {
    let n = 0;
    const { source, issued } = scripted([
      failure("CONFLICT", 409),
      failure("SERVICE_UNAVAILABLE", 503),
      draft(),
    ]);
    const flow = createTextFlow(source, {
      createIdempotencyKey: () => `key-${++n}`,
    });
    await flow.start({ phoneNumber: number, purpose: "signup" });
    await flow.start({ phoneNumber: number, purpose: "signup" });
    await flow.start({ phoneNumber: "01099998888", purpose: "signup" });
    expect(issued.map((i) => i.idempotencyKey)).toEqual([
      "key-1",
      "key-2",
      "key-3",
    ]);
  });

  test("ends a request that can no longer finish and keeps one that can", async () => {
    for (const reason of ["receive_expired", "confirm_expired"]) {
      const { source } = scripted(
        [draft()],
        [failure("CONFLICT", 409, reason)],
      );
      const flow = createTextFlow(source);
      await flow.start({ phoneNumber: number, purpose: "signup" });
      expect((await flow.check()).phase).toBe("expired");
    }
    const { source } = scripted(
      [draft()],
      [failure("SERVICE_UNAVAILABLE", 503), { verified: false, expired: true }],
    );
    const flow = createTextFlow(source);
    await flow.start({ phoneNumber: number, purpose: "signup" });
    const kept = await flow.check();
    expect(kept.phase).toBe("waiting");
    expect(kept.message?.body).toBe("ABCD-EFGH");
    expect((await flow.check()).phase).toBe("expired");
  });

  test("tells that the code came from another number until the next check", async () => {
    const { source } = scripted(
      [draft(), draft()],
      [
        { verified: false, senderMismatch: true },
        { verified: false },
        { verified: false, senderMismatch: true, expired: true },
        failure("CONFLICT", 409, "receive_expired", { senderMismatch: true }),
      ],
    );
    const flow = createTextFlow(source);
    const seen: boolean[] = [];
    flow.subscribe(() => seen.push(flow.getState().senderMismatch));
    await flow.start({ phoneNumber: number, purpose: "signup" });
    // The code stays: the right phone can still send it.
    expect(await flow.check()).toMatchObject({
      phase: "waiting",
      pending: true,
      senderMismatch: true,
      message: { body: "ABCD-EFGH" },
    });
    expect(await flow.check()).toMatchObject({
      phase: "waiting",
      senderMismatch: false,
    });
    expect(seen).toEqual([false, false, false, true, false, false]);
    const over = { phase: "expired", senderMismatch: true };
    expect(await flow.check()).toMatchObject(over);
    await flow.start({ phoneNumber: number, purpose: "signup" });
    expect(flow.getState().senderMismatch).toBe(false);
    expect(await flow.check()).toMatchObject(over);
  });

  test("reads the mismatch from an answer and from an error alike", () => {
    expect(
      isTextSenderMismatch({ verified: false, senderMismatch: true }),
    ).toBe(true);
    const late = { senderMismatch: true };
    expect(
      isTextSenderMismatch(failure("CONFLICT", 409, "receive_expired", late)),
    ).toBe(true);
    for (const other of [
      { verified: true },
      { verified: false, senderMismatch: "true" },
      failure("CONFLICT", 409, "receive_expired"),
      failure("NETWORK_ERROR", 0),
      new Error("x"),
      undefined,
    ])
      expect(isTextSenderMismatch(other)).toBe(false);
  });

  test("drops an answer that arrives after a reset", async () => {
    let answer: (value: TextDraft) => void = () => {};
    const flow = createTextFlow({
      issue: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
      verify: async () => ({ verified: true }),
    });
    const started = flow.start({ phoneNumber: number, purpose: "signup" });
    flow.reset();
    answer(draft());
    await started;
    expect(flow.getState()).toMatchObject({
      phase: "idle",
      message: undefined,
    });
  });

  test("still checks a request whose time to send has passed", async () => {
    const { source, verified } = scripted(
      [{ receiveExpiresAt: inFuture(-1000) }],
      [{ verified: true }],
    );
    const flow = createTextFlow(source);
    expect(
      await flow.start({ phoneNumber: number, purpose: "signup" }),
    ).toMatchObject({ phase: "waiting", message: undefined, remainingMs: 0 });
    // Your own server may keep the issue ID to itself.
    expect((await flow.check()).phase).toBe("verified");
    expect(verified).toEqual([""]);
  });

  test("an answer that took long gets no time that has passed", async () => {
    const realNow = Date.now;
    try {
      let late = 0;
      Date.now = () => realNow() + late;
      const flow = createTextFlow({
        // The first try made the code; its answer came back 170 s later.
        issue: async () => {
          const answer = draft({ receiveExpiresAt: inFuture(169_000) });
          late = 170_000;
          return answer;
        },
        verify: async () => ({ verified: false }),
      });
      const state = await flow.start({
        phoneNumber: number,
        purpose: "signup",
      });
      expect(state.remainingMs).toBeGreaterThan(9_000);
      expect(state.remainingMs).toBeLessThanOrEqual(10_000);
    } finally {
      Date.now = realNow;
    }
  });

  test("the time passes without a subscriber and takes the text along", async () => {
    const { source } = scripted(
      [draft({ receiveExpiresAt: inFuture(60_000) })],
      [{ verified: true }],
    );
    const flow = createTextFlow(source);
    await flow.start({ phoneNumber: number, purpose: "signup" });
    expect(flow.getState().message?.body).toBe("ABCD-EFGH");
    pass(60_001);
    const over = flow.getState();
    expect(over).toMatchObject({
      phase: "waiting",
      message: undefined,
      remainingMs: 0,
    });
    expect(flow.getState()).toBe(over);
    expect((await flow.check()).phase).toBe("verified");
  });

  test("a request that is gone gets a new key", async () => {
    let n = 0;
    const { source, issued } = scripted([
      failure("NETWORK_ERROR", 0),
      failure("NOT_FOUND", 404),
      draft(),
    ]);
    const flow = createTextFlow(source, {
      createIdempotencyKey: () => `key-${++n}`,
    });
    for (let i = 0; i < 3; i++) {
      await flow.start({ phoneNumber: number, purpose: "signup" });
    }
    expect(issued.map((i) => i.idempotencyKey)).toEqual([
      "key-1",
      "key-1",
      "key-2",
    ]);
  });

  test("an error in a listener does not change the result", async () => {
    const reported: unknown[] = [];
    const original = globalThis.reportError;
    globalThis.reportError = (error: unknown) => void reported.push(error);
    try {
      const { source } = scripted([draft()], [{ verified: true }]);
      const flow = createTextFlow(source);
      const phases: string[] = [];
      const bug = new TypeError("the page's own bug");
      flow.subscribe(() => {
        throw bug;
      });
      flow.subscribe(() => phases.push(flow.getState().phase));
      await flow.start({ phoneNumber: number, purpose: "signup" });
      expect(await flow.check()).toMatchObject({
        phase: "verified",
        error: undefined,
      });
      expect(phases).toEqual(["starting", "waiting", "checking", "verified"]);
      expect(reported).toEqual([bug, bug, bug, bug]);
    } finally {
      globalThis.reportError = original;
    }
  });

  test("allows for a device clock that is wrong", async () => {
    for (const off of [-3_600_000, 3_600_000]) {
      const { source } = scripted([draft({ receiveExpiresAt: inFuture(off) })]);
      const state = await createTextFlow(source).start({
        phoneNumber: number,
        purpose: "signup",
      });
      expect(state.remainingMs).toBeGreaterThan(179_000);
      expect(state.remainingMs).toBeLessThanOrEqual(180_000);
    }
  });

  test("reports a server of yours that answers something else", async () => {
    for (const bad of [
      {},
      { receiveExpiresAt: inFuture(), action: { type: "simulate" } },
      draft({
        action: { type: "compose_text", destination: "0;evil", body: "A" },
      }),
    ]) {
      const { source } = scripted([bad as TextDraft]);
      const state = await createTextFlow(source).start({
        phoneNumber: number,
        purpose: "signup",
      });
      expect(state.phase).toBe("idle");
      expect(state.error?.message).toContain("`issue` must resolve");
    }
  });

  test("the API's own errors reach the state", async () => {
    const { fetch } = mockFetch(() =>
      errorEnvelope(429, "TOO_MANY_REQUESTS", "slow down", {
        limit: "perIp",
        retryAfterMs: 1500,
      }),
    );
    const flow = createTextFlow(
      createTextClient({ apiKey: "pk_browser", fetch }),
    );
    const { error } = await flow.start({
      phoneNumber: number,
      purpose: "contact",
    });
    expect(error?.code).toBe("TOO_MANY_REQUESTS");
    expect(error?.retryAfterMs).toBe(1500);
  });
});

test("QR codes are the ones that an independent reader decoded", () => {
  // Every length from 1 to 106 bytes was read back with jsQR 1.4.0 when this
  // digest was recorded. If the encoder changes, read them back again.
  const hash = new Bun.CryptoHasher("sha256");
  for (let length = 1; length <= 106; length++) {
    const text = `sms:${"0123456789?body=ABCDEFGH-".repeat(6)}`.slice(
      0,
      length,
    );
    for (const row of createQrCode(text)) {
      hash.update(row.map(Number).join(""));
    }
  }
  expect(hash.digest("hex")).toBe(
    "37480d24b024a640f4e22b3888080ca592d3864d437815f730af72951b3eaa9b",
  );
  expect(() => createQrCode("a".repeat(107))).toThrow(RangeError);
});
