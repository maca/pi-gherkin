import { test } from "node:test";
import assert from "node:assert/strict";
import { stepStatuses, stepWindow, widgetLines, type WidgetStyle, type WidgetState } from "../src/widget.ts";
import type { StopRecord } from "../src/ledger.ts";

// Marker formatters instead of a real theme: the assertions below read as the
// colours the widget applies, without a TUI.
const style: WidgetStyle = {
  accent: (t) => `[accent]${t}`,
  bold: (t) => `[bold]${t}`,
  dim: (t) => `[dim]${t}`,
  success: (t) => `[success]${t}`,
  error: (t) => `[error]${t}`,
  warning: (t) => `[warning]${t}`,
};

const rec = (stepIndex: number, verdict: StopRecord["verdict"]): StopRecord => ({
  scenario: "s",
  stepIndex,
  step: `step ${stepIndex}`,
  verdict,
  evidence: "",
});

const state = (over: Partial<WidgetState> = {}): WidgetState => ({
  scenarioName: "Happy path",
  scenarioIndex: 0,
  scenarioCount: 2,
  steps: ["one", "two", "three", "four"],
  cursor: 2,
  records: [],
  judging: false,
  verdicts: 0,
  ...over,
});

test("statuses: driven steps pass, the cursor is current, the rest are pending", () => {
  assert.deepEqual(stepStatuses([], 2, 4), ["pass", "pass", "current", "pending"]);
});

test("statuses: a recorded verdict wins over the position", () => {
  // Both recorded steps are behind the cursor: the success stays green and the
  // fail stays red, rather than inheriting the green of a driven step.
  assert.deepEqual(
    stepStatuses([rec(0, "success"), rec(1, "fail")], 3, 4),
    ["pass", "fail", "pass", "current"],
  );
});

test("statuses: error and skip are distinct from a plain fail", () => {
  assert.deepEqual(stepStatuses([rec(0, "error"), rec(1, "skip")], 2, 3), ["error", "skip", "current"]);
});

test("statuses: the scenario-reset record (stepIndex -1) is not a step", () => {
  assert.deepEqual(stepStatuses([rec(-1, "error")], 1, 3), ["pass", "current", "pending"]);
});

test("window: the running step sits in the middle", () => {
  assert.deepEqual(stepWindow(4, 9), { indices: [2, 3, 4, 5, 6], above: 2, below: 2 });
});

test("window: clamps at the first and last step instead of padding", () => {
  assert.deepEqual(stepWindow(0, 9), { indices: [0, 1, 2, 3, 4], above: 0, below: 4 });
  assert.deepEqual(stepWindow(8, 9), { indices: [4, 5, 6, 7, 8], above: 4, below: 0 });
});

test("window: a scenario shorter than the window shows all of it", () => {
  assert.deepEqual(stepWindow(1, 3), { indices: [0, 1, 2], above: 0, below: 0 });
});

test("window: size is a knob", () => {
  assert.deepEqual(stepWindow(4, 9, 3), { indices: [3, 4, 5], above: 3, below: 3 });
});

test("window: scrolls as the cursor advances, keeping the cursor centred", () => {
  const centredAt = (cursor: number) => stepWindow(cursor, 9).indices.indexOf(cursor);
  assert.deepEqual([3, 4, 5].map(centredAt), [2, 2, 2]);
  // Near the ends the window is pinned, so the cursor moves within it.
  assert.deepEqual([0, 1, 2, 6, 7, 8].map(centredAt), [0, 1, 2, 2, 3, 4]);
});

test("lines: header ticks scenario, state and verdict tally", () => {
  const [header] = widgetLines(state({ verdicts: 3 }), style, 80);
  assert.equal(
    header,
    '[accent]qa-run 1/2 "Happy path" · [accent]driving 3/4 · [dim]verdicts 3',
  );
});

test("lines: the window centres the running step, executed steps green, next dim", () => {
  const steps = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
  const lines = widgetLines(
    state({ steps, cursor: 4, records: [rec(1, "success"), rec(2, "success")] }),
    style,
    80,
  );
  assert.match(lines[0], /\[accent\]driving 5\/9/);
  assert.deepEqual(lines.slice(1), [
    " [success]✓ [success]three",
    " [success]✓ [success]four",
    " [bold][accent]▶ [bold][accent]five",
    " [dim]· [dim]six",
    " [dim]· [dim]seven",
  ]);
});

test("lines: the header says how much of the scenario is out of view", () => {
  const steps = Array.from({ length: 9 }, (_, i) => `step ${i}`);
  assert.match(widgetLines(state({ steps, cursor: 4 }), style, 80)[0], /\[dim\]↑2 ↓2/);
  assert.match(widgetLines(state({ steps, cursor: 0 }), style, 80)[0], /\[dim\]↑0 ↓4/);
  // Nothing hidden: no marker at all.
  assert.doesNotMatch(widgetLines(state({ steps: steps.slice(0, 5), cursor: 2 }), style, 80)[0], /↑/);
});

test("lines: the window is pinned to the top on the first steps", () => {
  const steps = Array.from({ length: 9 }, (_, i) => `step ${i}`);
  assert.deepEqual(widgetLines(state({ steps, cursor: 0 }), style, 80).slice(1), [
    " [bold][accent]▶ [bold][accent]step 0",
    " [dim]· [dim]step 1",
    " [dim]· [dim]step 2",
    " [dim]· [dim]step 3",
    " [dim]· [dim]step 4",
  ]);
});

test("lines: a failed step stays red while the window scrolls on", () => {
  const steps = Array.from({ length: 9 }, (_, i) => `step ${i}`);
  const lines = widgetLines(
    state({ steps, cursor: 2, records: [rec(0, "fail"), rec(1, "success")] }),
    style,
    80,
  ).slice(1);
  assert.deepEqual(lines, [
    " [error]✗ [error]step 0",
    " [success]✓ [success]step 1",
    " [bold][accent]▶ [bold][accent]step 2",
    " [dim]· [dim]step 3",
    " [dim]· [dim]step 4",
  ]);
});

test("lines: judging shows the stop-point and the note", () => {
  const [header] = widgetLines(
    state({ judging: true, note: "waiting for judgement", verdicts: 1 }),
    style,
    80,
  );
  assert.match(header, /\[warning\]judging @3/);
  assert.match(header, /\[dim\]waiting for judgement/);
});

test("lines: the window follows the cursor into the branch tail", () => {
  const steps = [
    "s1",
    "s2",
    "s3",
    "s4",
    "expected: the bug is gone",
    "actual: the bug is here",
  ];
  const lines = widgetLines(state({ steps, cursor: 4, records: [rec(3, "success")] }), style, 120).slice(1);
  assert.deepEqual(lines, [
    " [success]✓ [success]s2",
    " [success]✓ [success]s3",
    " [success]✓ [success]s4",
    " [bold][accent]▶ [bold][accent]expected: the bug is gone",
    " [dim]· [dim]actual: the bug is here",
  ]);
});

test("lines: a long step is cut to the width, mark intact", () => {
  const long = "x".repeat(200);
  const [line] = widgetLines(state({ steps: [long], cursor: 0 }), style, 20).slice(1);
  assert.equal(line, ` [bold][accent]▶ [bold][accent]${"x".repeat(16)}…`);
});

test("lines: a narrow terminal still gets a readable minimum", () => {
  // width - 3 is below the floor, so the text keeps MIN_TEXT columns.
  const [line] = widgetLines(state({ steps: ["a very long step"], cursor: 0 }), style, 4).slice(1);
  assert.equal(line, " [bold][accent]▶ [bold][accent]a very …");
});
