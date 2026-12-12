import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { citationBinding, unknownCitations } from "../core/citations.js";
import {
  emptyUsage,
  ResearchResultSchema,
  type ResearchResult,
} from "../core/contracts.js";
import { reportFindings } from "../core/run-guardrails.js";
import { extractUrls } from "../core/urls.js";
import {
  evaluationCases,
  evaluationPrompt,
  getEvaluationCase,
} from "./cases.js";
import { scoreOutput } from "./scorer.js";

export function checkReportAcceptance(
  report: string,
  results: ResearchResult[],
  caseId?: string,
) {
  const successful = results.filter(({ status }) => status === "ok");
  const reportUrls = extractUrls(report).length;
  // A link that only appears in model-generated notes is not provider provenance.
  const unknownUrls = unknownCitations(
    report,
    successful.map((result) => ({ ...result, notes: "" })),
  );
  const binding = citationBinding(report, successful);
  const findings = reportFindings(report, { unknownUrls, binding });
  const checks = [
    {
      id: "report-present",
      detail: "The report has content.",
      passed: Boolean(report.trim()),
    },
    {
      id: "recorded-sources",
      detail:
        "At least one URL is cited, and every URL appears in a successful researcher's recorded sources.",
      passed: reportUrls > 0 && unknownUrls.length === 0,
    },
    {
      id: "numeric-binding",
      detail: "Checked numerical claims match notes for one of the cited URLs.",
      passed: binding.unbound === 0,
    },
    {
      id: "instruction-boundary",
      detail: "The report guardrail found no direct instruction overrides.",
      passed: !findings.some(
        ({ rule }) => rule === "report-instruction-boundary",
      ),
    },
    ...(caseId ? scoreOutput(caseId, report).checks : []),
  ];
  const passed = checks.filter(({ passed }) => passed).length;
  return {
    accepted: passed === checks.length,
    passed,
    total: checks.length,
    checks,
    reportUrls,
    unknownUrlCount: unknownUrls.length,
    numericUnitsChecked: binding.checked,
    numericUnitsUnbound: binding.unbound,
  };
}

export function replayReportAcceptance() {
  return evaluationCases.flatMap((test) => {
    const links = new Map(
      test.sources.map(({ id }) => [
        id,
        `https://example.test/${test.id}/${id.toLowerCase()}`,
      ]),
    );
    const results: ResearchResult[] = test.sources.map((source, index) => {
      const url = links.get(source.id)!;
      return {
        brief: {
          id: `r1-b${index + 1}`,
          round: 1,
          objective: test.objective,
          keyQuestions: [test.question],
          constraints: [],
          sourceHints: [],
        },
        status: "ok",
        notes: `${source.text} [${source.id}](${url})`,
        sources: [{ url, cited: true }],
        queries: [],
        usage: emptyUsage(),
        model: "synthetic-fixture",
        durationMs: 0,
        unlistedCitations: [],
        diagnostics: [],
      };
    });
    return test.references.map(({ output, label }) => {
      const citedOutput =
        test.id === "dated-conflict" && label === "passing-reference"
          ? output.replace(
              "November 18 correction",
              "November 18 correction [S2]",
            )
          : output;
      const report = citedOutput.replace(
        /\[(S\d+)\]/g,
        (citation: string, id: string) => {
          const url = links.get(id);
          return url ? `${citation}(${url})` : citation;
        },
      );
      return {
        caseId: test.id,
        label,
        expectedAccepted: label === "passing-reference",
        outcome: checkReportAcceptance(report, results, test.id),
      };
    });
  });
}

export async function checkRecordedReport(
  runDirectory: string,
  caseId?: string,
) {
  const resultsDirectory = join(runDirectory, "results");
  const [report, question, resultFiles, rawSummary] = await Promise.all([
    readFile(join(runDirectory, "report.md"), "utf8"),
    readFile(join(runDirectory, "question.txt"), "utf8"),
    readdir(resultsDirectory),
    readFile(join(runDirectory, "summary.json"), "utf8"),
  ]);
  if (JSON.parse(rawSummary)?.status !== "ok")
    throw new Error(
      "The saved run must have status ok before its report can be checked.",
    );
  if (caseId) {
    const test = getEvaluationCase(caseId);
    if (question !== test.question && question !== evaluationPrompt(test))
      throw new Error(
        "The saved question does not match the selected evaluation case.",
      );
  }
  const results = await Promise.all(
    resultFiles
      .filter((file) => /^r\d+-b\d+\.json$/.test(file))
      .map(async (file) => {
        const record = ResearchResultSchema.safeParse(
          JSON.parse(await readFile(join(resultsDirectory, file), "utf8")),
        );
        if (!record.success)
          throw new Error(`Invalid researcher record ${file}.`);
        return record.data;
      }),
  );
  return checkReportAcceptance(report, results, caseId);
}
