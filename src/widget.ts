// Live run widget: the step window (previous / current / next) as plain lines.
//
// Pure view model, deliberately free of pi imports: the extension supplies the
// styled formatters and the terminal width, this file decides which steps are
// shown, what each one's status is, and how a long step is cut. Keeping the
// view model here is what makes the widget testable without a TUI
// (test/widget.test.ts). Human-only — the widget never enters LLM context.

import type { StopRecord, Verdict } from "./ledger.ts";

export type StepStatus = "pass" | "fail" | "error" | "skip" | "current" | "pending";

/** Styled formatters, one per theme slot the widget uses. */
export interface WidgetStyle {
  accent: (text: string) => string;
  bold: (text: string) => string;
  dim: (text: string) => string;
  success: (text: string) => string;
  error: (text: string) => string;
  warning: (text: string) => string;
}

export interface WidgetState {
  scenarioName: string;
  /** 0-based scenario position, with the run's scenario count for the header. */
  scenarioIndex: number;
  scenarioCount: number;
  /** Concrete steps in drive order: the scenario body, then the branch tail. */
  steps: string[];
  cursor: number;
  /** Records for the current scenario only; other scenarios are not shown. */
  records: StopRecord[];
  /** True while stopped at a step, waiting for qa_judge. */
  judging: boolean;
  /** Whole-run verdict tally (the header's "verdicts"). */
  verdicts: number;
  /** Free-form qualifier for the header, e.g. "waiting for judgement". */
  note?: string;
}

const MARK: Record<StepStatus, string> = {
  pass: "✓",
  fail: "✗",
  error: "✗",
  skip: "~",
  current: "▶",
  pending: "·",
};

const INDENT = " ";
/** INDENT + mark + space. */
const MARK_WIDTH = 3;
const MIN_TEXT = 8;

function paint(style: WidgetStyle, status: StepStatus, text: string): string {
  switch (status) {
    case "pass":
      return style.success(text);
    case "fail":
    case "error":
      return style.error(text);
    case "skip":
      return style.warning(text);
    case "current":
      return style.bold(style.accent(text));
    default:
      return style.dim(text);
  }
}

function fromVerdict(v: Verdict): StepStatus {
  if (v === "success") return "pass";
  if (v === "skip") return "skip";
  if (v === "fail") return "fail";
  return "error";
}

/**
 * One status per step.
 *
 * A step that has been driven and drew no complaint has passed: the harness
 * only records what it stopped to judge, so an executed action leaves no record
 * at all. A recorded step keeps its own verdict, which is why a failed step
 * stays red behind the cursor instead of inheriting the green of its position.
 */
export function stepStatuses(records: StopRecord[], cursor: number, count: number): StepStatus[] {
  const recorded = new Map<number, StepStatus>();
  for (const r of records) {
    if (r.stepIndex < 0) continue; // "(scenario reset)" is not a step
    if (r.stepIndex < count) recorded.set(r.stepIndex, fromVerdict(r.verdict));
  }
  return Array.from(
    { length: count },
    (_, i) => recorded.get(i) ?? (i === cursor ? "current" : i < cursor ? "pass" : "pending"),
  );
}

/** Visible steps in the window. Odd, so the running step can sit in the middle. */
export const STEP_WINDOW = 5;

/**
 * The window over the scenario: the running step centred, clamped at the ends
 * (no blank padding — a scenario's first steps are shown from the top). The
 * counts say how many steps the window is hiding on either side, so a long
 * scenario does not look like a short one.
 */
export function stepWindow(
  cursor: number,
  count: number,
  size: number = STEP_WINDOW,
): { indices: number[]; above: number; below: number } {
  const span = Math.max(1, Math.min(size, count));
  const before = Math.floor((span - 1) / 2);
  const start = Math.max(0, Math.min(cursor - before, count - span));
  return {
    indices: Array.from({ length: span }, (_, i) => start + i),
    above: start,
    below: Math.max(0, count - (start + span)),
  };
}

/** Cut to `max` columns, marking the cut. Counts code points rather than
 *  display columns — step text is ASCII in practice. */
function cut(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return `${chars.slice(0, Math.max(0, max - 1)).join("")}…`;
}

/**
 * The widget's lines: a header (scenario, state, verdict tally, how much of the
 * scenario the window is hiding) and the step window, which scrolls to keep the
 * running step in the middle. The step text is cut *before* it is styled, so
 * the cut never has to reason about escape sequences; the header is left whole
 * and wraps.
 */
export function widgetLines(state: WidgetState, style: WidgetStyle, width: number): string[] {
  const statuses = stepStatuses(state.records, state.cursor, state.steps.length);
  const win = stepWindow(state.cursor, state.steps.length);
  const where = state.judging
    ? `${style.warning("judging")} @${state.cursor + 1}`
    : `${style.accent("driving")} ${state.cursor + 1}/${state.steps.length}`;
  const hidden = win.above + win.below > 0 ? ` · ${style.dim(`↑${win.above} ↓${win.below}`)}` : "";
  const header =
    `${style.accent("qa-run")} ${state.scenarioIndex + 1}/${state.scenarioCount} ` +
    `"${state.scenarioName}" · ${where} · ${style.dim(`verdicts ${state.verdicts}`)}` +
    hidden +
    (state.note ? ` · ${style.dim(state.note)}` : "");

  const room = Math.max(MIN_TEXT, width - MARK_WIDTH);
  const lines = [header];
  for (const i of win.indices) {
    const status = statuses[i];
    lines.push(
      `${INDENT}${paint(style, status, MARK[status])} ${paint(style, status, cut(state.steps[i], room))}`,
    );
  }
  return lines;
}
