/**
 * The Text operations, shared by the browser client (`src/text`) and the
 * server client (`src/server/inbound.ts`). Not a package export.
 */
import type { OpenApiOperations, OtpPublicContract } from "./contract";
import { isOtpApiError, OtpApiError } from "./errors";
import { normalizeIdempotencyKey } from "./idempotency";
import type { OtpRequestOptions, OtpTransport } from "./transport";

type Body<K extends keyof OpenApiOperations> = OpenApiOperations[K]["body"];
type Result<K extends keyof OpenApiOperations> =
  OpenApiOperations[K]["response"];
export type OperationCall<Input, Output> = (
  input: Input,
  options?: OtpRequestOptions,
) => Promise<Output>;

export type TextIssueInput = Body<"textIssue"> & { idempotencyKey: string };
export type TextIssueResult = Result<"textIssue">;
export type TextVerifyInput = Body<"textVerify">;
export type TextVerifyResult = Result<"textVerify">;

export const TEXT_ISSUE_ID: RegExp = /^txt_[0-9a-f]{32}$/;
/** The only numbers a text can be checked for. */
export const TEXT_PHONE_NUMBER: RegExp = /^010[0-9]{8}$/;

export const isPlainRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
export const matches = (s: unknown, pattern: RegExp): boolean =>
  typeof s === "string" && pattern.test(s);
export const rejectInput = (message: string): never => {
  throw new OtpApiError({ code: "BAD_REQUEST", status: 400, message });
};
export const requireFields = (v: unknown, names: string[]): void => {
  if (
    !isPlainRecord(v) ||
    Object.keys(v).length !== names.length ||
    !names.every((name) => Object.hasOwn(v, name))
  )
    rejectInput("Unexpected or missing input fields.");
};

// Results may gain fields. Check what we use and ignore the rest.
export const isIssuedText =
  (pattern: RegExp) =>
  (v: unknown): boolean => {
    if (
      !isPlainRecord(v) ||
      !matches(v.issueId, pattern) ||
      typeof v.receiveExpiresAt !== "string" ||
      !Number.isFinite(Date.parse(v.receiveExpiresAt))
    )
      return false;
    if (!Object.hasOwn(v, "action")) return true;
    const a = v.action;
    if (!isPlainRecord(a)) return false;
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
const isVerified = (v: unknown): boolean =>
  isPlainRecord(v) && typeof v.verified === "boolean";

export type TextOperations = {
  /**
   * `POST /v1/text/issue`. Requires `input.idempotencyKey` and the
   * `otp:text:issue` scope. Show `action.destination` and `action.body` to
   * the person, who sends that text themselves.
   */
  issue: OperationCall<TextIssueInput, TextIssueResult>;
  /**
   * `POST /v1/text/verify` (`otp:text:verify`). Call it when the person says
   * the text was sent. `verified: false` means no matching text yet, and
   * `senderMismatch: true` next to it that the code came from another number;
   * never poll.
   */
  verify: OperationCall<TextVerifyInput, TextVerifyResult>;
};

/**
 * Whether the exact text arrived in time, but from another number than the one
 * to check. Takes what `text.verify` resolved with, or the error it rejected
 * with (`receive_expired`). Ask the person to send the text from the phone whose
 * number they entered. The API never tells which number it came from. Always
 * `false` before API 2.8.0.
 */
export const isTextSenderMismatch = (answer: unknown): boolean => {
  const data = isOtpApiError(answer) ? answer.data : answer;
  return isPlainRecord(data) && data.senderMismatch === true;
};

export const createTextOperations = ({
  client,
  call,
}: OtpTransport<OtpPublicContract>): TextOperations => ({
  async issue(input, options) {
    requireFields(input, ["phoneNumber", "purpose", "idempotencyKey"]);
    const { phoneNumber, purpose } = input;
    if (
      !matches(phoneNumber, TEXT_PHONE_NUMBER) ||
      (purpose !== "signup" && purpose !== "contact")
    )
      rejectInput(
        'Expected a Korean mobile number (010 and eight digits) and the purpose "signup" or "contact".',
      );
    const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
    const headers = { "idempotency-key": idempotencyKey };
    const body = { phoneNumber, purpose, idempotencyKey };
    return call(
      "textIssue",
      (o) => client.textIssue({ headers, body }, o),
      options,
      isIssuedText(TEXT_ISSUE_ID),
    );
  },
  async verify(input, options) {
    requireFields(input, ["issueId"]);
    const { issueId } = input;
    if (!matches(issueId, TEXT_ISSUE_ID))
      rejectInput("Expected a text issue ID.");
    return call(
      "textVerify",
      (o) => client.textVerify({ issueId }, o),
      options,
      isVerified,
    );
  },
});
