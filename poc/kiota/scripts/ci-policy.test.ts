import { expect, test } from "bun:test";
import path from "node:path";
import original from "../fixtures/nine-operation-gaps.json";
import { fixture } from "../mock/contract";
import { describeContract } from "../overlays/describe";
import {
  assess,
  type Baseline,
  baseline,
  type ResultRow,
  type WireEvidence,
} from "./ci-policy";
import { config, root, sha256, stage } from "./common";

test("the baseline and the pinned generator input are those of the vendored contract", async () => {
  const spec = await Bun.file(path.join(root, config.spec)).text();
  const described = describeContract(JSON.parse(spec));
  expect(config.specSha256).toBe(sha256(spec));
  expect(baseline.metadata.specSha256).toBe(sha256(spec));
  // Written by `generate.ts` with `json()`.
  expect(config.describedSha256).toBe(
    sha256(`${JSON.stringify(described, null, 2)}\n`),
  );
});

// Reviewed failures from before Text and Once. They exercise the policy for known
// gaps, which the current baseline no longer has for any SDK.
const release: Baseline = original;

function evidence(target: string, variant: string, known: Baseline = baseline) {
  const gap = known.targets[`${target}/${variant}`];
  const failed = Boolean(gap);
  const row: ResultRow = {
    target,
    inputVariant: variant,
    ...known.metadata,
    inputSha256: config.describedSha256,
    generation: stage("passed"),
    buildOrLoad: stage("passed"),
    wireContract: stage(failed ? "failed" : "passed"),
    kotlinInterop: stage("not_applicable"),
    packageConsumer: stage("passed"),
    reproducibility: stage("passed"),
  };
  const wire: WireEvidence = {
    runnerExitCode: 0,
    unexpectedRequests: [],
    cases: fixture.cases.map((item) => {
      if (item.defaultRetryProbe)
        return {
          id: item.id,
          kind: "retry-observation",
          status: "not_applicable",
          failures: [],
          received: 1,
          observationCaptured: true,
        };
      const expected = gap?.cases?.[item.id];
      return {
        id: item.id,
        status: expected ? "failed" : "passed",
        failures: expected?.failures ?? [],
        received: expected?.received ?? item.requestCount,
        observation: expected
          ? {
              exception: expected.exception ?? undefined,
              outcome: expected.outcome ?? undefined,
              diagnostic: expected.diagnostic ?? undefined,
            }
          : undefined,
      };
    }),
  };
  return { row, wire };
}

test("raw clients must pass all cases without the compatibility overlay", () => {
  const good = evidence("Java", "raw");
  expect(assess(good.row, good.wire, null).compatibilityPassed).toBe(true);
  expect(assess(good.row, good.wire, null).validationPassed).toBe(true);
  const altered = structuredClone(baseline);
  const historic = release.targets["Java/raw"];
  if (!historic) throw new Error("Missing Java baseline");
  altered.targets["Java/raw"] = historic;
  expect(assess(good.row, good.wire, null, altered).errors).toContain(
    "SDK contracts cannot allow known compatibility failures",
  );
  good.row.inputSha256 = "overlaid";
  expect(assess(good.row, good.wire, null).validationPassed).toBe(false);
});

test("the release comparison keeps its reviewed failure signatures", () => {
  const good = evidence("TypeScript", "overlay");
  expect(assess(good.row, good.wire, null).validationPassed).toBe(true);
  const raw = evidence("Java", "raw", release);
  const verdict = assess(raw.row, raw.wire, null, release);
  expect(verdict.validationPassed).toBe(true);
  expect(verdict.compatibilityPassed).toBe(false);
  expect(raw.row.wireContract.status).toBe("failed");
});

test("a new failure cannot hide behind a raw negative regression", () => {
  const { row, wire } = evidence("Java", "raw", release);
  const first = wire.cases[0];
  if (!first) throw new Error("Missing first fixture case");
  first.status = "failed";
  first.failures = ["bearer credential differs"];
  expect(assess(row, wire, null, release).validationPassed).toBe(false);
});

test("installation/build failures, crashes and missing cases stay fatal", () => {
  const sample = evidence("Java", "raw");
  sample.row.buildOrLoad = stage("failed");
  expect(assess(sample.row, sample.wire, null).validationPassed).toBe(false);
  const crash = evidence("Java", "raw");
  crash.wire.runnerExitCode = 1;
  expect(assess(crash.row, crash.wire, null).validationPassed).toBe(false);
  const missing = evidence("Java", "raw");
  missing.wire.cases.pop();
  expect(assess(missing.row, missing.wire, null).validationPassed).toBe(false);
});

test("changed failure signatures and unexpected fixes need baseline review", () => {
  const sample = evidence("Java", "raw", release);
  const entry = sample.wire.cases.find((item) => item.status === "failed");
  if (!entry) throw new Error("Missing baseline failure");
  entry.failures = ["new unrelated failure"];
  expect(assess(sample.row, sample.wire, null, release).validationPassed).toBe(
    false,
  );
  entry.status = "passed";
  entry.failures = [];
  expect(assess(sample.row, sample.wire, null, release).validationPassed).toBe(
    false,
  );
});

test("required overlays cannot be added to the known failure inventory", () => {
  const sample = evidence("Ruby", "overlay");
  const modified = structuredClone(baseline);
  const gap = release.targets["Ruby/raw"];
  if (!gap) throw new Error("Missing Ruby baseline");
  modified.targets["Ruby/overlay"] = gap;
  expect(assess(sample.row, sample.wire, null, modified).errors).toContain(
    "a required overlay cannot allow known compatibility failures",
  );
});
