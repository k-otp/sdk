import { OpenAPILink } from "@orpc/openapi-client/fetch";
import { type OtpPublicContract, otpPublicContract } from "./contract";
import { isBrowser } from "./env";
import { issueWith, verifyWith } from "./operations";
import {
  createOtpTransport,
  type OtpRequestOptions,
  type OtpTransport,
  type OtpTransportOptions,
} from "./transport";
import type {
  IssueInput,
  IssueResult,
  VerifyInput,
  VerifyResult,
} from "./types";

export type OtpClientOptions = OtpTransportOptions & {
  /**
   * Allow an `sk_` secret key when running in a browser. Never do this in
   * production: anyone can read the key from your bundle.
   *
   * The guard only detects browser pages (`window` + `document`). It cannot
   * tell a browser Web/Service Worker from a server-side edge runtime, so it
   * does not fire there: never ship an `sk_` key in a worker bundle either.
   */
  dangerouslyAllowSecretKeyInBrowser?: boolean;
};

export type OtpClient = {
  /** Issue an OTP (`POST /v1/issue`). Requires `input.idempotencyKey`. */
  issue: (
    input: IssueInput,
    options?: OtpRequestOptions,
  ) => Promise<IssueResult>;
  /** Verify an OTP code (`POST /v1/verify`). */
  verify: (
    input: VerifyInput,
    options?: OtpRequestOptions,
  ) => Promise<VerifyResult>;
};

/** Transport of the browser clients: `pk_` keys, `sk_` refused in a page. */
export const createPublicTransport = (
  options: OtpClientOptions,
): OtpTransport<OtpPublicContract> =>
  createOtpTransport(otpPublicContract, options, {
    createLink: (contract, config) => new OpenAPILink(contract, config),
    validateApiKey: (apiKey) => {
      if (
        apiKey.startsWith("sk_") &&
        !options.dangerouslyAllowSecretKeyInBrowser &&
        isBrowser()
      ) {
        throw new TypeError(
          "Refusing to use an sk_ secret key in a browser. Use a pk_ public key (with an exact Origin allowlist) in client code and keep sk_ keys on your server.",
        );
      }
    },
  });

/**
 * Creates an `issue`/`verify` client. Creation performs no I/O and never
 * touches `window` beyond a lazy environment check, so it is SSR-safe.
 *
 * In browsers use a `pk_` public key whose allowed origins include the exact
 * page origin (scheme + host + port).
 */
export const createOtpClient = (options: OtpClientOptions): OtpClient => {
  const transport = createPublicTransport(options);
  return {
    issue: (input, requestOptions) =>
      issueWith(transport, input, requestOptions),
    verify: (input, requestOptions) =>
      verifyWith(transport, input, requestOptions),
  };
};
