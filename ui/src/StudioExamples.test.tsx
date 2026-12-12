import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import rubricEvaluation from "../../experiments/rubric-eval-main.json";
import rubricExtension from "../../experiments/rubric-eval-ext4-main.json";
import { StudioExamples } from "./StudioExamples";
import { LiveWorkflow } from "./LiveWorkflow";

describe("Studio rubric examples", () => {
  it("offers Q1–Q10 in source order without changing whitespace or selecting on render", () => {
    const questions = [...rubricEvaluation.tasks, ...rubricExtension.tasks];
    const onSelect = vi.fn();
    const element = StudioExamples({ onSelect });
    const buttons = element.props.children[1].props.children as ReactElement<{
      title: string;
      type: string;
      onClick: () => void;
    }>[];
    expect(buttons).toHaveLength(10);
    expect(questions.map((question) => question.id)).toEqual(
      Array.from({ length: 10 }, (_, i) => `q${i + 1}`),
    );
    expect(onSelect).not.toHaveBeenCalled();
    for (const [index, button] of buttons.entries()) {
      expect(button.props.type).toBe("button");
      expect(button.props.title).toBe(questions[index].question);
      button.props.onClick();
      expect(onSelect).toHaveBeenLastCalledWith(questions[index].question);
    }
    const html = renderToStaticMarkup(element);
    expect(html).toContain("Evaluation report");
    expect(html).toContain("ResearchRubrics · 10 questions");
    for (let index = 1; index <= 10; index++)
      expect(html).toContain(`Q${index}`);
    expect(onSelect).toHaveBeenCalledTimes(10);
  });
  it("keeps the offline checks separate from the report prompt selector", () => {
    const onSelect = vi.fn();
    const markup = renderToStaticMarkup(
      <StudioExamples onSelect={onSelect} guardrails />,
    );
    expect(markup).toContain("Guardrail test cases");
    expect(markup).toContain("No model calls");
    expect(markup).not.toContain("Run check");
    expect(markup).toContain("Blank question");
    expect(markup).toContain("Prompt injection");
    expect(markup).toContain("Unsupported number");
    expect(markup).toContain("Quarantine");
    expect(markup).toContain("note-instruction-boundary");
    expect(markup).not.toContain("ResearchRubrics example questions");
    expect(onSelect).not.toHaveBeenCalled();
  });
  it("keeps examples in the blank idle view and hides them for saved drafts or busy runs", () => {
    const props = {
      nodes: [],
      edges: [],
      events: [],
      onSelect: vi.fn(),
      onFollow: vi.fn(),
      onExample: vi.fn(),
      strategy: "ebd" as const,
      busy: false,
      stopped: false,
      showExamples: true,
    };
    expect(renderToStaticMarkup(<LiveWorkflow {...props} />)).toContain(
      "ResearchRubrics example questions",
    );
    expect(
      renderToStaticMarkup(<LiveWorkflow {...props} showExamples={false} />),
    ).not.toContain("ResearchRubrics example questions");
    expect(
      renderToStaticMarkup(<LiveWorkflow {...props} busy />),
    ).not.toContain("ResearchRubrics example questions");
    expect(props.onExample).not.toHaveBeenCalled();
  });
});
