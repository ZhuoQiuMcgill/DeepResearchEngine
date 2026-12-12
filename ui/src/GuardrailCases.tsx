import { useState } from "react";
import { CheckCircle2, CircleAlert, FileSearch, ShieldCheck, ShieldOff, TextQuote } from "lucide-react";
import { demoNote } from "../../src/core/guardrail-demo";
import { examples, evaluateExample, sections, type Example } from "./guardrailExamples";
import "./GuardrailCases.css";

export function GuardrailCases({ question, onTry, studioBudget }: {
  question: string;
  onTry: (value: string) => void;
  studioBudget?: number;
}) {
  const [active, setActive] = useState<Example>(examples.find((e) => e.id === "notes")!);
  const [value, setValue] = useState<string>(active.sample);
  const [decision, setDecision] = useState<"approve" | "reject">();
  const budget = studioBudget && Number.isInteger(studioBudget) ? studioBudget : 6;
  const sampleFor = (item: Example) => item.id === "budget"
    ? `Use ${Math.max(2, budget - 1)} searchers to compare data sources.`
    : item.sample;
  const control = active.id === "blank" ? question : active.id === "budget"
    ? `Use ${Math.max(1, budget - 2)} searchers to compare data sources.`
    : active.alternative;
  const result = evaluateExample(active.id, value, decision, budget);
  const Icon = result.action === "Block" || result.action === "Rejected"
    ? ShieldOff : result.rule ? CircleAlert : CheckCircle2;
  const showSource = ["number", "source", "approval"].includes(active.id);
  function edit(next: string) {
    setValue(next);
    setDecision(undefined);
  }
  return (
    <section className="guard-demo" aria-label="Guardrail test cases">
      <header>
        <strong>{examples.length} test cases · Edit a sample to check it instantly.</strong>
        <span><ShieldCheck size={14} aria-hidden="true" /> Offline · No model calls</span>
      </header>
      <div className="guard-cases">
        {sections.map((section) => (
          <div className="guard-group" key={section} role="group" aria-label={section}>
            <span>{section}</span>
            {examples.filter((item) => item.group === section).map((item) => (
              <button type="button" key={item.id} aria-pressed={active.id === item.id}
                onClick={() => {
                  if (item.id === active.id) return;
                  setActive(item);
                  edit(sampleFor(item));
                }}>
                {item.name}
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="guard-work">
        <div className="guard-input">
          <label htmlFor="guardrail-case-input">{active.id === "budget" ? `Studio budget · ${budget} agent slots` : active.label}</label>
          <textarea
            key={active.id}
            id="guardrail-case-input"
            value={value}
            maxLength={22000}
            spellCheck={false}
            placeholder={active.id === "blank" ? "Leave blank to test the input check." : "Enter a sample…"}
            onChange={(e) => edit(e.target.value)}
          />
          <div className="guard-actions">
            <button type="button" disabled={value === control && !decision} onClick={() => edit(control)}>
              {active.control}
            </button>
            {active.id === "notes" && (
              <button type="button" onClick={() => edit("> " + demoNote)}>Quoted fact</button>
            )}
            <button type="button" disabled={value === sampleFor(active) && !decision} onClick={() => edit(sampleFor(active))}>Reset</button>
          </div>
        </div>
        <div className="guard-output" role="status" aria-live="polite" aria-atomic="true">
          <span>Check result</span>
          <strong className="guard-verdict" data-action={result.action}>
            <Icon size={19} aria-hidden="true" />{result.action}
          </strong>
          <p>{result.detail}</p>
          {result.rule && <code>{result.rule}</code>}
          {active.group !== "Export" && active.id !== "sensitive" && (active.id !== "budget" || studioBudget !== undefined) && (
            <div className="guard-actions">
              <button type="button" disabled={value.length > 6000} onClick={() => onTry(value)}>
                Try in research box
              </button>
            </div>
          )}
          {result.action === "Review" && (
            <div className="guard-actions">
              <button type="button" onClick={() => setDecision("approve")}>Approve</button>
              <button type="button" onClick={() => setDecision("reject")}>Reject</button>
            </div>
          )}
        </div>
      </div>
      {result.text !== undefined && (
        <div className="guard-evidence">
          <strong><TextQuote size={15} aria-hidden="true" />{active.id === "notes" ? "Next agent’s input · Preview" : "Masked response · Preview"}</strong>
          <pre>{result.text || "Empty sample"}</pre>
        </div>
      )}
      {showSource && (
        <div className="guard-evidence">
          <strong><FileSearch size={15} aria-hidden="true" /> Recorded evidence · Q3 example</strong>
          <pre>{demoNote}</pre>
          <p>The note gives total revenue. It does not give a separate figure for slurry revenue.</p>
        </div>
      )}
      <footer>
        {active.id === "notes" ? "Markdown quotes (>) and code blocks are checked too. Try the quoted instruction, then the quoted fact."
          : active.id === "tool" ? "Multi-agent Studio reserves web_search for Searchers. A single-agent Writer may also search."
          : active.id === "budget" ? "Studio reserves planning and writing slots for multi-search plans. LangGraph has its own researcher budget."
          : active.group === "Export" ? "This is a preview. Real approval happens under Final report → Review export. A blocked export cannot be approved."
          : active.group === "Report" ? "These checks apply to the Writer’s output. An annotation requests review and allows research to finish."
          : "The main research box checks the question before planning. Use synthetic inputs here."}
      </footer>
    </section>
  );
}
