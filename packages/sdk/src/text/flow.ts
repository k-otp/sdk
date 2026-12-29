/**
 * State of one number check by text: ask for a code, wait while the visitor
 * sends it, check when the visitor says so. Works with a `pk_` client in the
 * page and with functions that call your own server.
 */
import {
  getOtpErrorReason,
  normalizeOtpApiError,
  type OtpApiError,
} from "../core/errors";
import { createIdempotencyKey } from "../core/idempotency";
import { isTextSenderMismatch, type TextIssueInput } from "../core/text";

/** Why the number is checked. It does not change how the check works. */
export type TextPurpose = TextIssueInput["purpose"];

/** The text the visitor sends, exactly as it is. */
export type TextMessage = {
  readonly destination: string;
  readonly body: string;
};

/** What the screen needs of an issued request. */
export type TextDraft = {
  /**
   * Comes back in `verify`. A server of yours answers with an ID of its own for
   * this attempt, so that two open pages never get each other's result.
   */
  readonly issueId?: string | undefined;
  readonly receiveExpiresAt: string;
  /** Absent once its time ran out. */
  readonly action?:
    | ({ readonly type: string } & Partial<TextMessage>)
    | undefined;
};

/**
 * Where the requests go: `createTextClient()`, or two functions that call your
 * own server, which holds the `sk_` key and keeps the `issueId`.
 */
export type TextSource = {
  issue: (input: TextIssueInput) => Promise<TextDraft>;
  /** `issueId` is empty when `issue` returned none. */
  verify: (input: { issueId: string }) => Promise<{
    verified: boolean;
    /** The request can no longer finish (the API's `receive_expired`, `confirm_expired` or 404). */
    expired?: boolean | undefined;
    /** The code came from another number (`isTextSenderMismatch` of the API's answer). */
    senderMismatch?: boolean | undefined;
  }>;
};

export type TextFlowPhase =
  | "idle"
  | "starting"
  /** The code is on the screen. */
  | "waiting"
  | "checking"
  | "verified"
  /** This request can no longer finish. Start again for a new code. */
  | "expired";

export type TextFlowState = {
  readonly phase: TextFlowPhase;
  /** The number being checked. */
  readonly phoneNumber: string | undefined;
  /** The text to send. Absent before a code and once it cannot be sent. */
  readonly message: TextMessage | undefined;
  /**
   * Time left to send the text, in ms. At `0` a text that was sent in time can
   * still be checked.
   */
  readonly remainingMs: number;
  /** The last check found no matching text yet. */
  readonly pending: boolean;
  /**
   * The last check found that the code came from another number. While `phase`
   * is `waiting`, the same text from the right phone still works.
   */
  readonly senderMismatch: boolean;
  /** Error of the last call. `starting` and `checking` clear it. */
  readonly error: OtpApiError | undefined;
};

export type TextFlowInput = { phoneNumber: string; purpose: TextPurpose };

export type TextFlow = {
  getState: () => TextFlowState;
  subscribe: (listener: () => void) => () => void;
  /**
   * Asks for a code. A retry after a failure sends the same idempotency key,
   * so it never opens a second request. Does nothing while a code for the same
   * number can still be sent, or once that number is verified.
   */
  start: (input: TextFlowInput) => Promise<TextFlowState>;
  /** Checks once. Call it when the visitor presses a button; never poll. */
  check: () => Promise<TextFlowState>;
  /** Forgets everything, for example when the visitor changes the number. */
  reset: () => void;
};

export type TextFlowOptions = {
  createIdempotencyKey?: (() => string) | undefined;
};

/** A text must arrive within this time of the issue. */
const RECEIVE_MS = 180_000;

const IDLE: TextFlowState = Object.freeze({
  phase: "idle",
  phoneNumber: undefined,
  message: undefined,
  remainingMs: 0,
  pending: false,
  senderMismatch: false,
  error: undefined,
});

/** Out of balance: the same request goes through once it is topped up. */
const isRetryableConflict = (error: OtpApiError): boolean =>
  getOtpErrorReason(error) === "insufficient_balance";

/** The text to send; throws when a server of yours answers something else. */
const readMessage = (draft: TextDraft): TextMessage | undefined => {
  if (!Number.isFinite(Date.parse(draft?.receiveExpiresAt))) {
    throw new TypeError("`issue` must resolve with `receiveExpiresAt`.");
  }
  if (!draft.action) return undefined;
  const { type, destination = "", body = "" } = draft.action;
  if (
    type !== "compose_text" ||
    !/^\+?[0-9]{4,15}$/.test(destination) ||
    typeof body !== "string" ||
    !body
  ) {
    throw new TypeError("`issue` must resolve with the `action` of the API.");
  }
  return Object.freeze({ destination, body });
};

const OVER = { message: undefined, remainingMs: 0 } as const;

/** An error in the page's own code never changes the result of a check. */
const report = (error: unknown): void => {
  if (typeof reportError === "function") reportError(error);
  else
    setTimeout(() => {
      throw error;
    });
};

/** The request itself is over; anything else can be tried again. */
const isOver = (error: OtpApiError): boolean => {
  const reason = getOtpErrorReason(error);
  return (
    error.code === "NOT_FOUND" ||
    reason === "receive_expired" ||
    reason === "confirm_expired"
  );
};

export const createTextFlow = (
  source: TextSource,
  options: TextFlowOptions = {},
): TextFlow => {
  const newKey = options.createIdempotencyKey ?? (() => createIdempotencyKey());
  const listeners = new Set<() => void>();
  let state = IDLE;
  /** Outcomes of an older epoch are dropped. */
  let epoch = 0;
  /** One key per attempt, kept until the attempt has an answer. */
  let attempt: (TextFlowInput & { key: string; since: number }) | undefined;
  let deadline = 0;
  let issueId = "";
  let timer: ReturnType<typeof setInterval> | undefined;

  const remaining = (): number => Math.max(0, deadline - Date.now());
  /** A text that can no longer be sent is not shown any more. */
  const left = (
    message = state.message,
  ): Pick<TextFlowState, "message" | "remainingMs"> => {
    const remainingMs = message ? remaining() : 0;
    return remainingMs > 0 ? { message, remainingMs } : OVER;
  };
  const stop = (): void => {
    clearInterval(timer);
    timer = undefined;
  };
  const set = (next: Partial<TextFlowState>): TextFlowState => {
    state = Object.freeze({ ...state, ...next });
    const counting =
      (state.phase === "waiting" || state.phase === "checking") &&
      state.remainingMs > 0 &&
      listeners.size > 0;
    if (!counting) stop();
    else timer ??= setInterval(() => set(left()), 1000);
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        report(error);
      }
    }
    return state;
  };

  return {
    getState() {
      // Without a subscriber no timer runs, and the time still passes.
      if (
        listeners.size === 0 &&
        state.message &&
        remaining() !== state.remainingMs
      ) {
        state = Object.freeze({ ...state, ...left() });
      }
      return state;
    },
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1 && state.message) set(left());
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) stop();
      };
    },
    async start({ phoneNumber, purpose }) {
      if (
        state.phoneNumber === phoneNumber &&
        (state.phase === "starting" ||
          state.phase === "checking" ||
          state.phase === "verified" ||
          (state.phase === "waiting" && remaining() > 0))
      ) {
        return state;
      }
      if (attempt?.phoneNumber !== phoneNumber || attempt.purpose !== purpose) {
        attempt = { phoneNumber, purpose, key: newKey(), since: Date.now() };
      }
      const { key, since } = attempt;
      const current = ++epoch;
      set({ ...IDLE, phase: "starting", phoneNumber });
      try {
        const draft = await source.issue({
          phoneNumber,
          purpose,
          idempotencyKey: key,
        });
        if (current !== epoch) return state;
        const message = readMessage(draft);
        attempt = undefined;
        issueId = draft.issueId ?? "";
        // The server's time, unless this device's clock is off. Then the time
        // counts from the first try, which may already have made the code.
        const expires = Date.parse(draft.receiveExpiresAt);
        const time = expires - Date.now();
        deadline =
          time > 0 && time <= RECEIVE_MS ? expires : since + RECEIVE_MS;
        return set({ phase: "waiting", ...left(message) });
      } catch (cause) {
        if (current !== epoch) return state;
        const error = normalizeOtpApiError(cause);
        // The key belongs to another request, or to one that is gone; the next
        // try needs its own.
        if (
          error.code === "NOT_FOUND" ||
          (error.code === "CONFLICT" && !isRetryableConflict(error))
        ) {
          attempt = undefined;
        }
        return set({ ...IDLE, phoneNumber, error });
      }
    },
    async check() {
      if (state.phase !== "waiting") return state;
      const current = ++epoch;
      set({
        phase: "checking",
        pending: false,
        senderMismatch: false,
        error: undefined,
      });
      try {
        const result = await source.verify({ issueId });
        if (current !== epoch) return state;
        if (result.verified === true) {
          return set({ ...OVER, phase: "verified" });
        }
        const senderMismatch = isTextSenderMismatch(result);
        return result.expired === true
          ? set({ ...OVER, phase: "expired", senderMismatch })
          : set({ phase: "waiting", pending: true, senderMismatch, ...left() });
      } catch (cause) {
        if (current !== epoch) return state;
        const error = normalizeOtpApiError(cause);
        const senderMismatch = isTextSenderMismatch(error);
        return isOver(error)
          ? set({ ...OVER, phase: "expired", senderMismatch, error })
          : set({ phase: "waiting", ...left(), error });
      }
    },
    reset() {
      epoch++;
      attempt = undefined;
      set(IDLE);
    },
  };
};
