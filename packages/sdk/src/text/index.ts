/**
 * `@k-otp/sdk/text`: check a mobile number with a text that the visitor sends.
 * `createTextClient()` calls the API with a `pk_` key, `createTextFlow()` holds
 * the state for a screen of your own, and `mountTextVerification()` is a
 * finished screen. Browser only for the screen; the rest runs anywhere.
 */
export type { OtpClientOptions } from "../core/client";
export {
  getOtpErrorReason,
  isOtpApiError,
  OtpApiError,
} from "../core/errors";
export type {
  TextIssueInput,
  TextIssueResult,
  TextVerifyInput,
  TextVerifyResult,
} from "../core/text";
export { isTextSenderMismatch } from "../core/text";
export { createTextClient, type TextClient } from "./client";
export {
  createTextFlow,
  type TextDraft,
  type TextFlow,
  type TextFlowInput,
  type TextFlowOptions,
  type TextFlowPhase,
  type TextFlowState,
  type TextMessage,
  type TextPurpose,
  type TextSource,
} from "./flow";
export {
  TEXT_MESSAGES,
  type TextMessageCatalog,
  type TextMessageKey,
  type TextMessageOverrides,
} from "./messages";
export {
  mountTextVerification,
  type TextVerification,
  type TextVerificationOptions,
} from "./mount";
