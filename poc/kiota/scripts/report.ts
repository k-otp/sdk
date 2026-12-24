import { mkdir } from "node:fs/promises";
import path from "node:path";
import { assess, type ResultRow, type WireEvidence } from "./ci-policy";
import {
  command,
  config,
  json,
  outputRoot,
  root,
  type Stage,
  type StageResult,
  sha256,
  stage,
} from "./common";
import { identityIssues } from "./evidence";
import { assessPreview, previewSourceHash } from "./preview-evidence";
import { previewPackages } from "./preview-package";

type ReportRow = {
  target: string;
  inputVariant: string;
  blockers: string[];
} & Record<Stage, StageResult> &
  Record<string, unknown>;
const results: ReportRow[] = [];
const sourceCommit = (
  await command(
    ["git", "rev-parse", "HEAD"],
    path.join(outputRoot, "aggregate/source-commit.txt"),
  )
).output.trim();
const spec = await Bun.file(path.join(root, config.spec)).json();
const sourceHash = sha256(await Bun.file(path.join(root, config.spec)).bytes());
const context = {
  sourceCommit,
  runId: process.env.GITHUB_RUN_ID ?? "local",
  runAttempt: process.env.GITHUB_RUN_ATTEMPT ?? "1",
  specSha256: sourceHash,
  fixtureSha256: sha256(
    await Bun.file(path.join(root, "poc/kiota/fixtures/contract.json")).bytes(),
  ),
  actionCommit: config.actionCommit,
};
for (const target of config.targets) {
  for (const variant of target.target === "Swift"
    ? ["raw"]
    : ["raw", "overlay"]) {
    const location = path.join(
      outputRoot,
      `${target.target}-${variant}/reports/result.json`,
    );
    let issues = ["missing evidence for this run"];
    if (await Bun.file(location).exists()) {
      const candidate = await Bun.file(location).json();
      issues = identityIssues(candidate, context, target.target, variant);
      if (!issues.length) {
        results.push(candidate);
        continue;
      }
      await json(
        path.join(
          outputRoot,
          "aggregate",
          `rejected-${target.target}-${variant}.json`,
        ),
        { issues, candidate },
      );
    }
    {
      const missing = Object.fromEntries(
        config.stages.map((key) => [
          key,
          stage(
            key === "kotlinInterop" && target.target !== "Kotlin"
              ? "not_applicable"
              : "not_run",
            "missing evidence for this run",
          ),
        ]),
      );
      results.push({
        ...context,
        openapiVersion: spec.openapi,
        apiContractVersion: spec.info.version,
        kiotaVersion: null,
        actionCommit: config.actionCommit,
        runtimeVersions: {},
        dependencyLockHash: {},
        generatedSourceFiles: 0,
        warningSummary: [],
        evidencePaths: [],
        target: target.target,
        inputVariant: variant,
        blockers: issues,
        ...(missing as Record<Stage, StageResult>),
      });
    }
  }
}
const comparisonFile = path.join(
  outputRoot,
  "ExistingTypeScript-raw/reports/result.json",
);
if (await Bun.file(comparisonFile).exists()) {
  const comparison = await Bun.file(comparisonFile).json();
  if (!identityIssues(comparison, context, "ExistingTypeScript", "raw").length)
    results.push(comparison);
}
const validations = [];
for (const row of results) {
  const out = path.join(
    outputRoot,
    `${row.target}-${row.inputVariant}`,
    "reports",
  );
  const wireFile = Bun.file(path.join(out, "wire-cases.json"));
  const httpFile = Bun.file(path.join(out, "http-examples.json"));
  const verdict = assess(
    row as ResultRow,
    (await wireFile.exists())
      ? ((await wireFile.json()) as WireEvidence)
      : null,
    (await httpFile.exists()) ? await httpFile.json() : null,
  );
  row.ciValidation = verdict;
  validations.push(verdict);
}
const header = ["Target", "Input", ...config.stages];
const previews: Record<string, unknown>[] = [];
for (const target of config.targets.filter((item) => item.required)) {
  const directory = path.join(outputRoot, `${target.target}-preview/reports`);
  let errors = ["Missing preview package evidence"];
  let candidate: Record<string, unknown> | null = null;
  try {
    candidate = await Bun.file(path.join(directory, "result.json")).json();
    const wire = await Bun.file(path.join(directory, "wire-cases.json")).json();
    const observations = await Bun.file(
      path.join(directory, "consumer-observations.json"),
    ).json();
    if (candidate)
      errors = assessPreview(
        candidate as Parameters<typeof assessPreview>[0],
        wire,
        observations,
        context,
        await previewSourceHash(target.target),
      ).errors;
  } catch (error) {
    errors = [`Missing or malformed preview evidence: ${String(error)}`];
  }
  previews.push({
    target: target.target,
    ...previewPackages[target.target],
    ...candidate,
    validation: { passed: errors.length === 0, errors },
  });
}
const previewSection = `\n\n## Public preview packages\n\n${previews.map((row) => `- ${row.target}: ${(row.validation as { passed: boolean }).passed ? "passed" : "failed"} ${(row.previewPackage as { version?: string } | undefined)?.version ?? "missing"}${(row.validation as { errors: string[] }).errors.length ? ` — ${(row.validation as { errors: string[] }).errors.join("; ")}` : ""}`).join("\n")}\n`;
const table = [
  header,
  header.map(() => "---"),
  ...results.map((r) => [
    r.target,
    r.inputVariant,
    ...config.stages.map((key) => r[key as Stage].status),
  ]),
]
  .map((row) => `| ${row.join(" | ")} |`)
  .join("\n");
const markdown = `# Kiota PoC evidence\n\nRaw, overlay and installed SDKs must pass all cases in nine languages without exemptions. HTTP writer diagnostics are separate from the executable HTTP checks.\n\n${table}\n\nStage success only covers that stage. Missing artifacts never reuse prior runs.\n\n${results
  .filter((r) => r.blockers.length)
  .map((r) => `- ${r.target}/${r.inputVariant}: ${r.blockers.join("; ")}`)
  .join("\n")}\n\n## CI validation\n\n${results
  .map((row) => {
    const verdict = row.ciValidation as ReturnType<typeof assess>;
    return `- ${row.target}/${row.inputVariant}: ${verdict.validationPassed ? "passed" : "failed"} (${verdict.mode})${verdict.errors.length ? ` — ${verdict.errors.join("; ")}` : ""}`;
  })
  .join("\n")}\n`;
await mkdir(path.join(outputRoot, "aggregate"), { recursive: true });
await json(path.join(outputRoot, "aggregate/results.json"), results);
await json(path.join(outputRoot, "aggregate/preview-results.json"), previews);
await Bun.write(
  path.join(outputRoot, "aggregate/results.md"),
  markdown + previewSection,
);
if (process.env.GITHUB_STEP_SUMMARY)
  await Bun.write(process.env.GITHUB_STEP_SUMMARY, markdown + previewSection);
console.log(table);
if (process.argv.includes("--gate")) {
  const { verifyExamples } = await import("./kiota-http");
  await verifyExamples("raw");
  await verifyExamples("overlay");
  process.exitCode =
    validations.every((verdict) => verdict.validationPassed) &&
    previews.every((row) => (row.validation as { passed: boolean }).passed) &&
    results.some((row) => row.target === "ExistingTypeScript") &&
    config.targets
      .filter((t) => t.required)
      .every((t) =>
        ["raw", "overlay"].every((variant) => {
          const r = results.find(
            (r) => r.target === t.target && r.inputVariant === variant,
          );
          return [
            "generation",
            "buildOrLoad",
            "wireContract",
            "packageConsumer",
            "reproducibility",
            ...(t.target === "Kotlin" ? ["kotlinInterop"] : []),
          ].every((key) => r?.[key as Stage].status === "passed");
        }),
      )
      ? 0
      : 1;
}
