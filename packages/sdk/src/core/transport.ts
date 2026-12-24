/**
 * Shared transport used by `@k-otp/sdk` (core) and `@k-otp/sdk/server`:
 * oRPC `OpenAPILink` over the REST `/v1` API plus timeout, abort, telemetry
 * hooks and error normalization.
 *
 * Nothing here touches `window`/`document` at import time, and creating a
 * transport performs no I/O, so it is SSR- and edge-safe.
 */
import { createORPCClient, type ORPCError } from "@orpc/client";
import type { AnyContractRouter, ContractRouterClient } from "@orpc/contract";
import type { OpenAPILinkOptions } from "@orpc/openapi-client/fetch";
import type { StandardOpenAPILink } from "@orpc/openapi-client/standard";
import { isBrowser } from "./env";
import {
  isOtpApiError,
  normalizeOtpApiError,
  OtpApiError,
  otpErrorFromResponse,
  readRequestId,
} from "./errors";
import type { OpenApiOperations } from "./generated/openapi";

/** Default API base URL (production). */
export const DEFAULT_BASE_URL = "https://api.k-otp.dev/v1";
/** Default per-request timeout. */
export const DEFAULT_TIMEOUT_MS = 10_000;

/** Operation names, matching the OpenAPI `operationId` suffix. */
export type OtpOperation = keyof OpenApiOperations;

export type OtpRequestEndInfo = {
  /** Wall-clock duration including API-key resolution and body decoding. */
  durationMs: number;
  requestId?: string | undefined;
  /** The normalized error when `ok` is false. */
  error?: OtpApiError | undefined;
};

/**
 * Observability hooks. They are called synchronously; exceptions thrown by a
 * hook are swallowed and never change SDK behavior.
 */
export type OtpTelemetryHooks = {
  onRequestStart?: (op: OtpOperation) => void;
  /** `status` is the HTTP status, or undefined when no response was received. */
  onRequestEnd?: (
    op: OtpOperation,
    ok: boolean,
    status?: number,
    info?: OtpRequestEndInfo,
  ) => void;
};

/** API key, or a (possibly async) function resolved before every request. */
export type OtpApiKey = string | (() => string | Promise<string>);

export type OtpTransportOptions = {
  /** API base URL including `/v1`. Default: `https://api.k-otp.dev/v1`. */
  baseUrl?: string;
  apiKey: OtpApiKey;
  /** Custom fetch implementation. Default: `globalThis.fetch` (resolved lazily). */
  fetch?: typeof fetch;
  /** Per-request timeout in ms. Default: 10000. `0` disables it. */
  timeoutMs?: number;
  /**
   * Extra request headers. `authorization` and `idempotency-key` are set by
   * the SDK and cannot be overridden here.
   */
  headers?: Record<string, string>;
  hooks?: OtpTelemetryHooks;
  /**
   * Development and test only: accept a plain `http://` `baseUrl` on a
   * non-loopback host (for example a container or LAN hostname). The API key is
   * then sent unencrypted, so never enable it with a production key. HTTPS and
   * loopback hosts (`localhost`, `*.localhost`, `127.0.0.0/8`, `::1`) need no
   * opt-in. A custom `fetch` does not lift the HTTPS requirement by itself.
   */
  allowInsecureHttp?: boolean;
};

type FetchOptions = OpenAPILinkOptions<TransportContext>;

/** Transport-only options used by the SDK packages themselves. */
export type OtpTransportInternalOptions = {
  /** Builds the oRPC link; each entry point bundles only the codec it needs. */
  createLink: (
    contract: AnyContractRouter,
    options: FetchOptions & Required<Pick<FetchOptions, "fetch">>,
  ) => StandardOpenAPILink<TransportContext>;
  /** Throws (TypeError) when a resolved key must not be used by this client. */
  validateApiKey?: (apiKey: string) => void;
};

/** Per-call options accepted by every SDK method. */
export type OtpRequestOptions = {
  /** Cancels the request; rejects with `OtpApiError(ABORTED)`. */
  signal?: AbortSignal;
  /** Overrides the client-level timeout for this call. */
  timeoutMs?: number;
};

type ResponseCapture = {
  fetchStarted?: boolean;
  status?: number;
  headers?: Headers;
};
type TransportContext = {
  apiKey: string;
  fetch: typeof fetch;
  capture: ResponseCapture;
};

export type OtpCallOptions = {
  signal: AbortSignal;
  context: TransportContext;
};

export type OtpTransport<TContract extends AnyContractRouter> = {
  /** Typed oRPC client for `TContract`; always call it through `call`. */
  client: ContractRouterClient<TContract, TransportContext>;
  call: <T>(
    op: OtpOperation,
    execute: (options: OtpCallOptions) => Promise<T>,
    requestOptions?: OtpRequestOptions,
    /**
     * Shape check of the decoded success body. A body that is empty, not JSON
     * or lacks the expected fields rejects with an ambiguous UNKNOWN error.
     */
    isValidResult?: (result: unknown) => boolean,
  ) => Promise<T>;
};

const isLoopbackHost = (host: string): boolean =>
  host === "localhost" ||
  host.endsWith(".localhost") ||
  host === "localhost." ||
  host.endsWith(".localhost.") ||
  host === "[::1]" ||
  /^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(host) ||
  /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(host);

/**
 * `https://x/v1/` -> `https://x/v1`; relative URLs resolve against `location`
 * (so they inherit the page's scheme: a relative `baseUrl` on a plain-HTTP,
 * non-loopback page is refused like any other remote HTTP URL).
 *
 * Plain HTTP is accepted for loopback hosts only, unless `allowInsecureHttp`.
 */
export const resolveBaseUrl = (
  baseUrl: string,
  options: { allowInsecureHttp?: boolean | undefined } = {},
): string => {
  let url: URL;
  try {
    const location = (globalThis as { location?: { href?: string } }).location;
    url = new URL(baseUrl.trim(), location?.href);
  } catch {
    throw new TypeError(
      "baseUrl must be an absolute HTTPS URL or a local HTTP URL",
    );
  }
  const insecureOk =
    url.protocol === "http:" &&
    (isLoopbackHost(url.hostname) || options.allowInsecureHttp === true);
  if (
    (url.protocol !== "https:" && !insecureOk) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new TypeError(
      "baseUrl requires HTTPS (HTTP: localhost only, or allowInsecureHttp in dev/test), without credentials, query or fragment",
    );
  }
  return url.href.replace(/\/+$/, "");
};

/**
 * Header merge where `required` wins (case-insensitively) and `reserved`
 * names are dropped from `optional`.
 */
export const mergeHeaders = (
  required: Record<string, string>,
  optional: Record<string, string> | undefined,
  reserved: readonly string[] = [],
): Record<string, string> => {
  const requiredNames = new Set(
    [...Object.keys(required), ...reserved].map((name) => name.toLowerCase()),
  );
  const merged: Record<string, string> = {};
  for (const [name, value] of Object.entries(optional ?? {})) {
    if (!requiredNames.has(name.toLowerCase()))
      merged[name.toLowerCase()] = value;
  }
  return { ...merged, ...required };
};

const safeHook = (run: () => void): void => {
  try {
    run();
  } catch {
    // Telemetry must never change SDK behavior.
  }
};

const now = (): number =>
  typeof performance !== "undefined" ? performance.now() : Date.now();

const isAbortError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  ((error as { name?: unknown }).name === "AbortError" ||
    (error as { name?: unknown }).name === "TimeoutError");

export const resolveApiKey = async (apiKey: OtpApiKey): Promise<string> => {
  const key = (typeof apiKey === "function" ? await apiKey() : apiKey)?.trim();
  if (!key) throw new TypeError("apiKey is required");
  return key;
};

/** Stop waiting for a key resolver without allowing its late result to send a request. */
const awaitWithAbort = <T>(
  pending: Promise<T>,
  signal: AbortSignal,
): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", abort, { once: true });
    void pending.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );
    if (signal.aborted) abort();
  });

/**
 * Creates a transport bound to one contract. Internal building block shared
 * with `@k-otp/sdk/server`; not a package export.
 */
export const createOtpTransport = <TContract extends AnyContractRouter>(
  contract: TContract,
  options: OtpTransportOptions,
  internal: OtpTransportInternalOptions,
): OtpTransport<TContract> => {
  const validateApiKey = internal.validateApiKey;
  if (typeof options.apiKey === "string") {
    const key = options.apiKey.trim();
    if (!key) throw new TypeError("apiKey is required");
    validateApiKey?.(key);
  } else if (typeof options.apiKey !== "function") {
    throw new TypeError("apiKey is required");
  }
  const baseUrl = resolveBaseUrl(options.baseUrl ?? DEFAULT_BASE_URL, {
    allowInsecureHttp: options.allowInsecureHttp,
  });
  const defaultTimeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const userFetch = options.fetch;
  const hooks = options.hooks;

  const link = internal.createLink(contract, {
    url: baseUrl,
    headers: ({ context }) =>
      // The per-call idempotency key (issue) must always be authoritative.
      mergeHeaders(
        { authorization: `Bearer ${context.apiKey}` },
        options.headers,
        ["idempotency-key"],
      ),
    fetch: async (request, init, callOptions) => {
      callOptions.context.capture.fetchStarted = true;
      const response = await callOptions.context.fetch(request, {
        ...init,
        redirect: "manual",
      });
      callOptions.context.capture.status = response.status;
      callOptions.context.capture.headers = response.headers;
      // `redirect: "manual"` hands 3xx (and a browser's opaque redirect,
      // status 0) back to us, and oRPC would decode them as a success. A
      // redirect is never a well-formed API answer and the request may have
      // been processed: surface it as an ambiguous UNKNOWN carrying the status.
      if (
        response.type === "opaqueredirect" ||
        response.status === 0 ||
        (response.status >= 300 && response.status < 400)
      ) {
        void response.body?.cancel().catch(() => {});
        throw new OtpApiError({
          code: "UNKNOWN",
          status: response.status,
          message: `Unexpected K-OTP API redirect (HTTP ${response.status})`,
          requestId: readRequestId(response.headers),
        });
      }
      return response;
    },
    // The codec throws whatever this returns, so we can hand back our own
    // normalized error (with request id / Retry-After) instead of ORPCError.
    customErrorResponseBodyDecoder: (body, response) =>
      otpErrorFromResponse(
        response.status,
        body,
        response.headers,
      ) as unknown as ORPCError<string, unknown>,
  });

  const client =
    createORPCClient<ContractRouterClient<TContract, TransportContext>>(link);

  const call = async <T>(
    op: OtpOperation,
    execute: (callOptions: OtpCallOptions) => Promise<T>,
    requestOptions: OtpRequestOptions = {},
    isValidResult?: (result: unknown) => boolean,
  ): Promise<T> => {
    const capture: ResponseCapture = {};
    const controller = new AbortController();
    const timeoutMs = requestOptions.timeoutMs ?? defaultTimeoutMs;
    const userSignal = requestOptions.signal;
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const onUserAbort = (): void => controller.abort(userSignal?.reason);
    if (userSignal?.aborted) {
      controller.abort(userSignal.reason);
    } else {
      userSignal?.addEventListener("abort", onUserAbort, { once: true });
    }
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
    }

    const startedAt = now();
    let hookStarted = false;

    const end = (ok: boolean, error?: OtpApiError): void => {
      if (!hookStarted || !hooks?.onRequestEnd) return;
      const onEnd = hooks.onRequestEnd;
      const status = error ? error.status || undefined : capture.status;
      const info: OtpRequestEndInfo = {
        durationMs: now() - startedAt,
        requestId: error?.requestId ?? readRequestId(capture.headers),
        ...(error ? { error } : {}),
      };
      safeHook(() => onEnd(op, ok, status, info));
    };

    try {
      if (controller.signal.aborted) {
        throw new DOMException("The operation was aborted.", "AbortError");
      }
      // Configuration problems are programmer errors: they reject with a
      // TypeError before any hook or request, instead of an OtpApiError.
      const apiKey = await awaitWithAbort(
        resolveApiKey(options.apiKey),
        controller.signal,
      );
      controller.signal.throwIfAborted();
      validateApiKey?.(apiKey);
      const fetchImpl = userFetch ?? globalThis.fetch;
      if (typeof fetchImpl !== "function") {
        throw new TypeError(
          "No fetch implementation found. Pass `fetch` in the client options.",
        );
      }
      hookStarted = true;
      if (hooks?.onRequestStart) {
        const onStart = hooks.onRequestStart;
        safeHook(() => onStart(op));
      }
      const result = await execute({
        signal: controller.signal,
        context: {
          apiKey,
          // Native fetch requires the global receiver on runtimes such as
          // workerd, even when invoked as a method of this per-call context.
          fetch: userFetch ?? fetchImpl.bind(globalThis),
          capture,
        },
      });
      // A 2xx with an empty (204), non-JSON or truncated body decodes to
      // `undefined`/`{}`; never report that as a success.
      if (
        typeof result !== "object" ||
        result === null ||
        (isValidResult && !isValidResult(result))
      ) {
        throw new OtpApiError({
          code: "UNKNOWN",
          status: capture.status ?? 0,
          message: "Unexpected K-OTP API response: malformed success body",
          requestId: readRequestId(capture.headers),
        });
      }
      end(true);
      return result;
    } catch (error) {
      if (!hookStarted && !controller.signal.aborted) throw error;
      const normalized = normalizeTransportError(error, {
        timedOut,
        timeoutMs,
        aborted: controller.signal.aborted,
        capture,
      });
      end(false, normalized);
      throw normalized;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      userSignal?.removeEventListener("abort", onUserAbort);
    }
  };

  return { client, call };
};

/**
 * Browsers report a CORS rejection as a plain network failure. The API sends
 * no CORS headers when a pk_ key is used from an origin outside its
 * allowedOrigins, so that is the most common cause in browsers.
 */
const BROWSER_NETWORK_HINT: string =
  " (In a browser this is also how a CORS rejection looks: if it works with curl, check that this page's origin is listed exactly - scheme, host and port - in the pk_ key's allowedOrigins.)";

/** The error or one of its causes (oRPC wraps body read failures). */
const findTypeError = (error: unknown): TypeError | undefined => {
  let current = error;
  for (let depth = 0; depth < 3 && current instanceof Error; depth++) {
    if (current instanceof TypeError) return current;
    current = current.cause;
  }
  return undefined;
};

const normalizeTransportError = (
  error: unknown,
  state: {
    timedOut: boolean;
    timeoutMs: number;
    aborted: boolean;
    capture: ResponseCapture;
  },
): OtpApiError => {
  if (isOtpApiError(error)) return error;
  if (state.timedOut) {
    return new OtpApiError({
      code: "TIMEOUT",
      status: 0,
      message: `K-OTP API request timed out after ${state.timeoutMs}ms`,
      cause: error,
    });
  }
  if (state.aborted || isAbortError(error)) {
    return new OtpApiError({
      code: "ABORTED",
      status: 0,
      message: "K-OTP API request was aborted",
      cause: error,
    });
  }
  const { status, headers } = state.capture;
  if (status !== undefined) {
    if (status >= 400) {
      // The error body could not be decoded (e.g. invalid JSON).
      const normalized = otpErrorFromResponse(status, undefined, headers);
      return new OtpApiError({
        code: normalized.code,
        status,
        message: normalized.message,
        requestId: normalized.requestId,
        retryAfterMs: normalized.retryAfterMs,
        retryAfterSeconds: normalized.retryAfterSeconds,
        cause: error,
      });
    }
    const interrupted = findTypeError(error);
    if (interrupted) {
      // The connection failed while the body was being read (a body that is
      // not valid JSON is a SyntaxError instead): same as a network failure.
      return new OtpApiError({
        code: "NETWORK_ERROR",
        status: 0,
        message: `K-OTP API response was interrupted: ${interrupted.message}`,
        requestId: readRequestId(headers),
        cause: error,
      });
    }
    return new OtpApiError({
      code: "UNKNOWN",
      status,
      message: `Unexpected K-OTP API response: ${
        error instanceof Error ? error.message : String(error)
      }`,
      requestId: readRequestId(headers),
      cause: error,
    });
  }
  if (state.capture.fetchStarted) {
    return new OtpApiError({
      code: "NETWORK_ERROR",
      status: 0,
      message: `K-OTP API request failed: ${
        error instanceof Error ? error.message : String(error)
      }${isBrowser() ? BROWSER_NETWORK_HINT : ""}`,
      cause: error,
    });
  }
  return normalizeOtpApiError(error);
};
