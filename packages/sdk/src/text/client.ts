import { createPublicTransport, type OtpClientOptions } from "../core/client";
import { createTextOperations, type TextOperations } from "../core/text";

export type TextClient = TextOperations;

/**
 * Creates a client for `POST /v1/text/issue` and `POST /v1/text/verify`.
 *
 * In a page use a live `pk_` key with the `otp:text:issue` and
 * `otp:text:verify` scopes and the exact page origin allowed. There is no test
 * mode. The result then reaches only the visitor's browser, and the visitor
 * can change it: that suits a number check on an inquiry form. If an account
 * or a benefit depends on it, call `text` of `@k-otp/sdk/server` on your server.
 */
export const createTextClient = (options: OtpClientOptions): TextClient =>
  createTextOperations(createPublicTransport(options));
