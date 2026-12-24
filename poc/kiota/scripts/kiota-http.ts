// Render one runnable request per operation and send it to the loopback mock.
import assert from "node:assert/strict";
import path from "node:path";
import { fixture, startContractServer } from "../mock/contract";
import { files, json, outputRoot, sha256 } from "./common";

// Pin the full original .http files, including method, headers and body.
// A different malformed example must not match the same JSON parse error.
const digest = {
  raw: "2d2fca886556f098408a241c84e4f71537cc680b431a6b4a07f5be3a78b03635",
  overlay: "d6284a898e4ff5e717a907d115d2dc9aa1832c6da7aa2537882f64fc684408a5",
};
const examples: Record<string, string> = {
  "/balance": "balance-object",
  "/credit-ledger": "ledger",
  "/issue": "issue-0",
  "/issues": "issues-page-0",
  "/issues/": "issue-detail",
  "/once/confirm": "once-accepted",
  "/once/issue": "once-issue-test",
  "/status": "status-encoding",
  "/templates/": "template-detail-encoding",
  "/templates": "templates",
  "/text/issue": "text-issue-test",
  "/text/verify": "text-waiting",
  "/verify": "verify-false",
};

export async function verifyExamples(variant: keyof typeof digest) {
  const dir = path.join(outputRoot, `HTTP-${variant}`);
  const templates = (await files(path.join(dir, "generated")))
    .filter((file) => file.endsWith(".http"))
    .sort();
  const sources = await Promise.all(
    templates.map(
      async (file) =>
        [
          path.relative(dir, file),
          (await Bun.file(file).text()).replaceAll("\r\n", "\n"),
        ] as const,
    ),
  );
  assert.equal(sources.length, 13);
  assert.equal(
    sha256(JSON.stringify(sources)),
    digest[variant],
    "inspect HTTP writer changes",
  );

  const mock = startContractServer();
  const verified = [];
  try {
    for (const [file, source] of sources) {
      const match =
        /^(GET|POST) \{\{hostAddress\}\}([^?\s]+)(?:\?\S+)? HTTP\/1\.1$/m.exec(
          source,
        );
      assert(match?.[2]);
      const route = match[2].replace(/\{\{templateId\}\}$/, "");
      const test = fixture.cases.find((item) => item.id === examples[route]);
      assert(test && test.method === match[1], file);
      assert(source.includes("Authorization: {{bearerAuth}}"));
      const query = new URLSearchParams();
      for (const [name, value] of Object.entries(test.query)) {
        assert(source.includes(`${name}={{${name}}}`));
        query.set(name, String(value));
      }
      const suffix =
        (test.pathValue ? encodeURIComponent(test.pathValue) : "") +
        (query.size ? `?${query}` : "");
      const lines = [
        `${match[1]} {{hostAddress}}${route}${suffix} HTTP/1.1`,
        "Authorization: {{bearerAuth}}",
      ];
      if (test.method === "POST") {
        // Render a separate usable sample with synthetic values. Check the
        // template still covers every supplied field before dropping optionals.
        const rawBody = source
          .split("Content-Type: application/json\n\n")[1]
          ?.split("\n###")[0];
        assert(rawBody && test.request);
        const fields = JSON.parse(rawBody.replace(/,\s*}\s*$/, "}"));
        for (const key of Object.keys(test.request))
          assert(Object.hasOwn(fields, key));
        const body = test.request as Record<string, unknown>;
        if (route.endsWith("/issue")) {
          assert.equal(typeof body.idempotencyKey, "string");
          lines.push(`Idempotency-Key: ${body.idempotencyKey}`);
        }
        lines.push(
          "Content-Type: application/json",
          "",
          JSON.stringify(body, null, 2),
        );
      }
      const sample = path.join(dir, "examples", `${test.operation}.http`);
      await Bun.write(sample, `${lines.join("\n")}\n`);
      // Read the deliverable back. Only substitute the two local placeholders.
      const text = (await Bun.file(sample).text()).trim();
      const [head, body] = text.split("\n\n");
      assert(head);
      const [request, ...fields] = head.split("\n");
      const parsed = /^(GET|POST) \{\{hostAddress\}\}(\/\S+) HTTP\/1\.1$/.exec(
        request ?? "",
      );
      assert(parsed?.[2]);
      const headers = new Headers({ "X-Poc-Case": test.id });
      for (const line of fields) {
        const i = line.indexOf(": ");
        assert(i > 0);
        headers.append(
          line.slice(0, i),
          line
            .slice(i + 2)
            .replace("{{bearerAuth}}", `Bearer ${fixture.fakeSecretKey}`),
        );
      }
      if (!route.endsWith("/issue")) assert(!headers.has("Idempotency-Key"));
      const response = await fetch(mock.baseUrl + parsed[2], {
        method: parsed[1],
        headers,
        body,
        redirect: "error",
      });
      assert.equal(response.status, test.response.status);
      assert.deepEqual(await response.json(), test.response.body);
      verified.push({
        operation: test.operation,
        id: test.id,
        status: response.status,
        sha256: sha256(text),
      });
    }
    assert.equal(new Set(verified.map((row) => row.operation)).size, 13);
    assert.equal(mock.requests.length, 13);
    assert.deepEqual(mock.violations, []);
    await json(path.join(dir, "reports/http-verified.json"), verified);
    console.log(`HTTP ${variant} 13/13 runnable examples passed on loopback`);
  } finally {
    await mock.server.stop(true);
  }
}
