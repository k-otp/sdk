/**
 * Text and Once: the person sends your service a text, and the API checks the
 * sending number and the message.
 *
 * Both need a live key with the operation's own scope (`otp:text:issue`,
 * `otp:text:verify`, `otp:once:issue`, `otp:once:confirm`) and have no test
 * mode. Once is server only.
 */
import { normalizeIdempotencyKey } from "../core";
import type { OpenApiOperations, OtpServerContract } from "../core/contract";
import type { OtpTransport } from "../core/internal";
import {
  createTextOperations,
  isIssuedText,
  isPlainRecord,
  matches,
  type OperationCall,
  rejectInput,
  requireFields,
  TEXT_ISSUE_ID,
  type TextOperations,
} from "../core/text";

export type {
  TextIssueInput,
  TextIssueResult,
  TextVerifyInput,
  TextVerifyResult,
} from "../core/text";

type Body<K extends keyof OpenApiOperations> = OpenApiOperations[K]["body"];
type Result<K extends keyof OpenApiOperations> =
  OpenApiOperations[K]["response"];

export type OnceIssueInput = Body<"onceIssue"> & { idempotencyKey: string } & (
    | { campaignId?: never; endsAt?: never }
    | { campaignId: string; endsAt?: string }
  );
export type OnceIssueResult = Result<"onceIssue">;
export type OnceConfirmInput = Body<"onceConfirm">;
export type OnceConfirmResult = Result<"onceConfirm">;

export type InboundOperations = {
  /**
   * Text: check a mobile number with a text sent from it. A live `sk_` key
   * here; a page can use `@k-otp/sdk/text` with a `pk_` key instead.
   */
  readonly text: TextOperations;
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
    issue: OperationCall<OnceIssueInput, OnceIssueResult>;
    /**
     * `POST /v1/once/confirm` (`otp:once:confirm`). Call it on the final
     * submission; never poll. `accepted` carries the `entryId`, `duplicate`
     * means the number already has an entry.
     */
    confirm: OperationCall<OnceConfirmInput, OnceConfirmResult>;
  };
};

const onc = /^onc_[0-9a-f]{32}$/;
const ent = /^ent_[0-9a-f]{32}$/;

/** `verify` checks a code; Text and Once requests have methods of their own. */
export const rejectInboundIssueId = (input: unknown): void => {
  if (
    isPlainRecord(input) &&
    (matches(input.issueId, TEXT_ISSUE_ID) || matches(input.issueId, onc))
  )
    rejectInput("Use text.verify or once.confirm for this issueId.");
};

const confirmed = (v: unknown): boolean => {
  if (!isPlainRecord(v)) return false;
  if (v.status === "accepted") {
    return matches(v.entryId, ent);
  }
  return v.status === "pending" || v.status === "duplicate";
};

export function createInboundOperations(
  transport: OtpTransport<OtpServerContract>,
): InboundOperations {
  const { client, call } = transport;
  return {
    text: createTextOperations(transport),
    once: {
      async issue(input, options) {
        const named =
          isPlainRecord(input) && Object.hasOwn(input, "campaignId");
        const fixed = isPlainRecord(input) && Object.hasOwn(input, "endsAt");
        requireFields(
          input,
          fixed
            ? ["campaignId", "endsAt", "idempotencyKey"]
            : named
              ? ["campaignId", "idempotencyKey"]
              : ["idempotencyKey"],
        );
        const campaignId = named ? input.campaignId : undefined;
        if (named && !matches(campaignId, /^[a-zA-Z0-9_-]{1,64}$/))
          rejectInput("Invalid campaign ID.");
        const endsAt = fixed ? input.endsAt : undefined;
        if (
          fixed &&
          (typeof endsAt !== "string" ||
            !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(endsAt) ||
            !Number.isFinite(Date.parse(endsAt)) ||
            new Date(endsAt).toISOString().slice(0, 19) !== endsAt.slice(0, 19))
        )
          rejectInput("Expected a UTC campaign deadline.");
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
          isIssuedText(onc),
        );
      },
      async confirm(input, options) {
        requireFields(input, ["issueId"]);
        const { issueId } = input;
        if (!matches(issueId, onc)) rejectInput("Expected a Once issue ID.");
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
