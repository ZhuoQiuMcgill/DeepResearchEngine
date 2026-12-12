import rubricEvaluation from "../../experiments/rubric-eval-main.json";
import rubricExtension from "../../experiments/rubric-eval-ext4-main.json";
import { ArrowUpRight, BookOpenText, ShieldCheck } from "lucide-react";

import { GuardrailCases } from "./GuardrailCases";

const topics: Record<string, string> = {
  q1: "PAC learning theorem",
  q2: "Responsible AI in law",
  q3: "KCTech US market entry",
  q4: "Comparing revolutions",
  q5: "Recursive AI alignment",
  q6: "Scaling a social app",
  q7: "Alternate WWII history",
  q8: "2025 NBA Finals tactics",
  q9: "Universal basic income",
  q10: "Circle probability",
};
const questions = [...rubricEvaluation.tasks, ...rubricExtension.tasks];

export function StudioExamples({
  onSelect,
  studioBudget,
  guardrails = false,
  onGuardrailsChange,
}: {
  onSelect: (question: string) => void;
  studioBudget?: number;
  guardrails?: boolean;
  onGuardrailsChange?: (enabled: boolean) => void;
}) {
  const tabs = [
    { id: "evaluation", label: "Evaluation report", icon: BookOpenText },
    { id: "guardrails", label: "Guardrail test cases", icon: ShieldCheck },
  ];
  const current = guardrails ? 1 : 0;
  return (
    <section className="report-questions" aria-label="Research examples">
      <div className="example-tabs" role="tablist" aria-label="Example sets">
        {tabs.map(({ id, label, icon: Icon }, index) => (
          <button
            key={id}
            id={id + "-tab"}
            type="button"
            role="tab"
            aria-controls={id + "-panel"}
            aria-selected={current === index}
            tabIndex={current === index ? 0 : -1}
            onClick={() => onGuardrailsChange?.(index === 1)}
            onKeyDown={(event) => {
              if (
                !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
              )
                return;
              event.preventDefault();
              const next =
                event.key === "Home" ? 0 : event.key === "End" ? 1 : 1 - index;
              onGuardrailsChange?.(next === 1);
              document.getElementById(tabs[next].id + "-tab")?.focus();
            }}
          >
            <Icon size={14} aria-hidden="true" />
            {label}
          </button>
        ))}
        {!guardrails && (
          <span>ResearchRubrics · {questions.length} questions</span>
        )}
      </div>
      {guardrails ? (
        <div
          id="guardrails-panel"
          role="tabpanel"
          aria-labelledby="guardrails-tab"
        >
          <GuardrailCases
            onTry={onSelect}
            studioBudget={studioBudget}
            question={questions.find((q) => q.id === "q3")!.question}
          />
        </div>
      ) : (
        <div
          className="example-row"
          id="evaluation-panel"
          role="tabpanel"
          aria-label="ResearchRubrics example questions"
          aria-labelledby="evaluation-tab"
        >
          {questions.map(({ id, question }) => (
            <button
              type="button"
              key={id}
              title={question}
              onClick={() => onSelect(question)}
            >
              <span className="example-id">{id.toUpperCase()}</span>
              <span className="example-topic">{topics[id] ?? id}</span>
              <ArrowUpRight size={13} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
