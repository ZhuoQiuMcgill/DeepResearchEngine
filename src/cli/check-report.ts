import { parseArgs } from "node:util";
import {
  checkRecordedReport,
  replayReportAcceptance,
} from "../evaluation/report-acceptance.js";

try {
  const { values } = parseArgs({
    options: { run: { type: "string" }, case: { type: "string" } },
  });
  if (values.case && !values.run)
    throw new Error("Pass --run when selecting a saved report case.");
  if (values.run) {
    const outcome = await checkRecordedReport(values.run, values.case);
    console.log(
      JSON.stringify(
        {
          mode: "saved-report",
          taskRubric: values.case ?? null,
          scope:
            "Checks the saved report and its research records. Verify claim meaning, source quality, and task completeness by reading the report.",
          outcome,
        },
        null,
        2,
      ),
    );
    if (!outcome.accepted) process.exitCode = 1;
  } else {
    const cases = replayReportAcceptance();
    console.log(
      JSON.stringify(
        {
          mode: "fixture-replay",
          scope:
            "Synthetic reference reports and source records. No model or live web search is invoked.",
          cases,
        },
        null,
        2,
      ),
    );
    if (
      cases.some(
        ({ expectedAccepted, outcome }) =>
          outcome.accepted !== expectedAccepted,
      )
    )
      process.exitCode = 1;
  }
} catch (cause) {
  const message =
    cause instanceof Error && cause.name !== "SyntaxError"
      ? cause.message
      : "Invalid JSON in a saved run record.";
  console.error(message);
  process.exitCode = 1;
}
