import type { IssueResult, VerifyResult } from "../core/types";
import type { InboundOperations } from "../server/inbound";

export type { IssueResult, VerifyResult };

/** Server client using the official Kiota request builders and runtimes. */
export interface RequestOptions {
  headers?: Record<string, string>;
  /**
   * `Origin` header of an `issue` request; it only bound `webOtp`.
   *
   * @deprecated WebOTP is no longer offered by K-OTP API 2.x, so there is
   * nothing left to bind. Still sent as the `Origin` header of `issue` when
   * set; remove it.
   */
  origin?: string;
  retry503?: boolean;
}
export interface ClientOptions {
  apiKey: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof globalThis.fetch;
}
type NativeError = {
  responseStatusCode?: number;
  responseHeaders?: Headers | Record<string, string | string[]>;
  defined?: boolean;
  code?: string;
  status?: number;
  message?: string;
  messageEscaped?: string;
  data?: unknown;
  additionalData?: Record<string, unknown>;
};
export declare class KotpApiError extends Error {
  readonly envelope: Record<string, unknown>;
  readonly status: number;
  readonly headers: Record<string, string[]>;
  readonly requestId?: string;
  readonly retryAfterMs?: number;
  constructor(error: NativeError);
}
export declare class KotpTransportError extends Error {
  readonly outcome: "unknown";
  constructor(cause: unknown);
}
type KiotaMethods<Group> = {
  readonly [K in keyof Group]: Group[K] extends (
    input: infer I,
    ...rest: never[]
  ) => infer R
    ? (input: I, options?: RequestOptions) => R
    : never;
};
export declare class KotpClient {
  readonly text: KiotaMethods<InboundOperations["text"]>;
  readonly once: KiotaMethods<InboundOperations["once"]>;
  constructor(options: ClientOptions);
  issue(
    input: Record<string, unknown>,
    options?: RequestOptions,
  ): Promise<IssueResult>;
  verify(
    input: Record<string, unknown>,
    options?: RequestOptions,
  ): Promise<VerifyResult>;
  status(issueId: string, options?: RequestOptions): Promise<unknown>;
  issues(
    query?: Record<string, unknown>,
    options?: RequestOptions,
  ): Promise<unknown>;
  issueDetail(issueId: string, options?: RequestOptions): Promise<unknown>;
  creditLedger(
    query?: Record<string, unknown>,
    options?: RequestOptions,
  ): Promise<unknown>;
  balance(options?: RequestOptions): Promise<unknown>;
  templates(options?: RequestOptions): Promise<unknown>;
  templateDetail(
    templateId: string,
    options?: RequestOptions,
  ): Promise<unknown>;
}
