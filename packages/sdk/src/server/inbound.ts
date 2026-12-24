/**
 * Text and Once: the person sends your service a text, and the API checks the
 * sending number and the message.
 *
 * Server only. Both need a live `sk_` key with the operation's own scope
 * (`otp:text:issue`, `otp:text:verify`, `otp:once:issue`, `otp:once:confirm`)
 * and have no test mode.
 */
import {
  normalizeIdempotencyKey,
  OtpApiError,
  type OtpRequestOptions,
} from "../core";
import type { OpenApiOperations, OtpServerContract } from "../core/contract";
import type { OtpTransport } from "../core/internal";

type Body<K extends keyof OpenApiOperations> = OpenApiOperations[K]["body"];
type Result<K extends keyof OpenApiOperations> =
  OpenApiOperations[K]["response"];
type Call<Input, Output> = (
  input: Input,
  options?: OtpRequestOptions,
) => Promise<Output>;

export type TextIssueInput = Body<"textIssue"> & { idempotencyKey: string };
export type TextIssueResult = Result<"textIssue">;
export type TextVerifyInput = Body<"textVerify">;
export type TextVerifyResult = Result<"textVerify">;
export type OnceIssueInput = Body<"onceIssue"> & { idempotencyKey: string } & (
    | { campaignId?: never; endsAt?: never }
    | { campaignId: string; endsAt?: string }
  );
export type OnceIssueResult = Result<"onceIssue">;
export type OnceConfirmInput = Body<"onceConfirm">;
export type OnceConfirmResult = Result<"onceConfirm">;

export type InboundOperations = {
  /**
   * Text: check a mobile number at sign-up with a text sent from it. Live
   * `sk_` keys only.
   */
  readonly text: {
    /**
     * `POST /v1/text/issue`. Requires `input.idempotencyKey` and the
     * `otp:text:issue` scope. Show `action.destination` and `action.body` to
     * the person, who sends that text themselves.
     */
    issue: Call<TextIssueInput, TextIssueResult>;
    /**
     * `POST /v1/text/verify` (`otp:text:verify`). Call it when the person says
     * the text was sent. `verified: false` means no matching text yet; never
     * poll.
     */
    verify: Call<TextVerifyInput, TextVerifyResult>;
  };
  /**
   * Once: accept one entry per mobile number in a campaign, without asking for
   * the number. Live `sk_` keys only.
   */
  readonly once: {
    /**
     * `POST /v1/once/issue`. Requires `input.idempotencyKey` and the
     * `otp:once:issue` scope. Set `campaignId` on your server and send the
     * same optional UTC `endsAt` on every issue of that campaign.
     */
    issue: Call<OnceIssueInput, OnceIssueResult>;
    /**
     * `POST /v1/once/confirm` (`otp:once:confirm`). Call it on the final
     * submission; never poll. `accepted` carries the `entryId`, `duplicate`
     * means the number already has an entry.
     */
    confirm: Call<OnceConfirmInput, OnceConfirmResult>;
  };
};

const txt = /^txt_[0-9a-f]{32}$/;
const onc = /^onc_[0-9a-f]{32}$/;
const ent = /^ent_[0-9a-f]{32}$/;
const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const exact = (v: Record<string, unknown>, keys: string[]) =>
  Object.keys(v).length === keys.length &&
  keys.every((k) => Object.hasOwn(v, k));
const validString = (s: unknown, pattern: RegExp) =>
  typeof s === "string" && pattern.test(s);
const reject = (message: string): never => {
  throw new OtpApiError({ code: "BAD_REQUEST", status: 400, message });
};
const fields = (v: unknown, names: string[]) => {
  if (!record(v) || !exact(v, names))
    reject("Unexpected or missing input fields.");
};

/** `verify` checks a code; Text and Once requests have methods of their own. */
export const rejectInboundIssueId = (input: unknown): void => {
  if (
    record(input) &&
    (validString(input.issueId, txt) || validString(input.issueId, onc))
  )
    reject("Use text.verify or once.confirm for this issueId.");
};

// Results may gain fields. Check what we use and ignore the rest.
const issued =
  (pattern: RegExp) =>
  (v: unknown): boolean => {
    if (
      !record(v) ||
      !validString(v.issueId, pattern) ||
      typeof v.receiveExpiresAt !== "string" ||
      !Number.isFinite(Date.parse(v.receiveExpiresAt))
    )
      return false;
    if (!Object.hasOwn(v, "action")) return true;
    const a = v.action;
    if (!record(a)) return false;
    if (a.type === "simulate") return true;
    return (
      a.type === "compose_text" &&
      typeof a.destination === "string" &&
      a.destination.length > 0 &&
      a.destination.length <= 32 &&
      typeof a.body === "string" &&
      a.body.length > 0
    );
  };
const verified = (v: unknown) => record(v) && typeof v.verified === "boolean";
const confirmed = (v: unknown): boolean => {
  if (!record(v)) return false;
  if (v.status === "accepted") {
    return validString(v.entryId, ent);
  }
  return v.status === "pending" || v.status === "duplicate";
};

export function createInboundOperations(
  transport: OtpTransport<OtpServerContract>,
): InboundOperations {
  const { client, call } = transport;
  return {
    text: {
      async issue(input, options) {
        fields(input, ["phoneNumber", "purpose", "idempotencyKey"]);
        const { phoneNumber, purpose } = input;
        if (!validString(phoneNumber, /^010[0-9]{8}$/) || purpose !== "signup")
          reject("Expected a Korean mobile number and signup purpose.");
        const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
        const headers = { "idempotency-key": idempotencyKey };
        const body = { phoneNumber, purpose, idempotencyKey };
        return call(
          "textIssue",
          (o) => client.textIssue({ headers, body }, o),
          options,
          issued(txt),
        );
      },
      async verify(input, options) {
        fields(input, ["issueId"]);
        const { issueId } = input;
        if (!validString(issueId, txt)) reject("Expected a text issue ID.");
        return call(
          "textVerify",
          (o) => client.textVerify({ issueId }, o),
          options,
          verified,
        );
      },
    },
    once: {
      async issue(input, options) {
        const named = record(input) && Object.hasOwn(input, "campaignId");
        const fixed = record(input) && Object.hasOwn(input, "endsAt");
        fields(
          input,
          fixed
            ? ["campaignId", "endsAt", "idempotencyKey"]
            : named
              ? ["campaignId", "idempotencyKey"]
              : ["idempotencyKey"],
        );
        const campaignId = named ? input.campaignId : undefined;
        if (named && !validString(campaignId, /^[a-zA-Z0-9_-]{1,64}$/))
          reject("Invalid campaign ID.");
        const endsAt = fixed ? input.endsAt : undefined;
        if (
          fixed &&
          (typeof endsAt !== "string" ||
            !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(endsAt) ||
            !Number.isFinite(Date.parse(endsAt)) ||
            new Date(endsAt).toISOString().slice(0, 19) !== endsAt.slice(0, 19))
        )
          reject("Expected a UTC campaign deadline.");
        const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
        const headers = { "idempotency-key": idempotencyKey };
        const body = {
          idempotencyKey,
          ...(named ? { campaignId } : {}),
          ...(fixed ? { endsAt } : {}),
        };
        return call(
          "onceIssue",
          (o) => client.onceIssue({ headers, body }, o),
          options,
          issued(onc),
        );
      },
      async confirm(input, options) {
        fields(input, ["issueId"]);
        const { issueId } = input;
        if (!validString(issueId, onc)) reject("Expected a Once issue ID.");
        return call(
          "onceConfirm",
          (o) => client.onceConfirm({ issueId }, o),
          options,
          confirmed,
        );
      },
    },
  };
}
