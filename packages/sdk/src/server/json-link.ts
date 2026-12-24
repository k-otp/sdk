import { StandardOpenAPILink } from "@orpc/openapi-client/standard";
import type { OtpTransportInternalOptions } from "../core/internal";

/**
 * All server operations use JSON, with optional text errors from gateways.
 * Use the standard oRPC codec for compact/detailed bodies, path parameters,
 * query strings and errors without bundling file and event stream adapters.
 * The shared transport owns fetch, redirects, credentials and cancellation.
 */
export const createServerLink: OtpTransportInternalOptions["createLink"] = (
  contract,
  { fetch, ...options },
) =>
  new StandardOpenAPILink(
    contract,
    {
      async call(request, callOptions, path, input) {
        const headers = new Headers();
        for (const [name, value] of Object.entries(request.headers)) {
          if (Array.isArray(value)) {
            for (const item of value) headers.append(name, item);
          } else if (value !== undefined) headers.append(name, value);
        }
        headers.delete("content-disposition");
        headers.delete("content-type");
        if (request.body !== undefined)
          headers.set("content-type", "application/json");
        const response = await fetch(
          new Request(request.url, {
            method: request.method,
            headers,
            signal: request.signal ?? null,
            body:
              request.body === undefined ? null : JSON.stringify(request.body),
          }),
          { redirect: "manual" },
          callOptions,
          path,
          input,
        );
        return {
          status: response.status,
          headers: Object.fromEntries(response.headers),
          async body() {
            const mime = response.headers
              .get("content-type")
              ?.split(";")[0]
              ?.trim()
              .toLowerCase();
            const text = await response.text();
            if (!text) return undefined;
            if (!mime || mime === "application/json") return JSON.parse(text);
            if (!response.ok) return mime === "text/plain" ? text : undefined;
            throw new SyntaxError("Expected a JSON response");
          },
        };
      },
    },
    options,
  );
