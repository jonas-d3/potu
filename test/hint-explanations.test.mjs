import assert from "node:assert/strict";
import { test } from "node:test";
import { candidates, copyBoard, createPuzzle } from "../puzzle.mjs";
import * as hints from "../hints.mjs";

const parse = (text) => text.split(" ").map((cell) => [...cell].map(Number));

test("a cell explanation walks through its row, column, then the answer", () => {
  const board = parse("34 00 00 00 00 00 00 02 00 00 03 00 00 20 00 40");
  const hint = hints.nextHint(board);
  const before = copyBoard(board);
  const explanation = hints.explainHint(board, hint);
  assert.equal(explanation.target, 12);
  assert.equal(explanation.steps.length, 3);
  assert.deepEqual(explanation.steps[0].evidence, [13, 15]);
  assert.deepEqual(explanation.steps[0].lines, [{ axis: "row", index: 3 }]);
  assert.deepEqual(explanation.steps[1].evidence, [0]);
  assert.deepEqual(explanation.steps[1].lines, [{ axis: "column", index: 0 }]);
  assert.match(explanation.steps.at(-1).text, /A4.*1/);
  assert.deepEqual(board, before, "explaining must not change the game");
  board[12][0] = 1;
  assert.deepEqual(explanation.board, before, "walkthrough retains the board before the reveal");
});

test("a column explanation explains why an already used pair rules out a tile", () => {
  const board = parse("34 00 00 00 00 00 00 02 00 00 03 00 10 20 30 40");
  const explanation = hints.explainHint(board, {
    step: { i: 6, k: 1, value: 4, reason: "column" },
  });
  const pairStep = explanation.steps.find((step) => step.ruledOut.includes(14));
  assert.deepEqual(pairStep.evidence, [0]);
  assert.match(pairStep.text, /rød 3/);
  assert.match(pairStep.text, /allerede/);
  assert.deepEqual(explanation.steps.flatMap((step) => step.ruledOut).sort((a,b) => a-b), [2, 10, 14]);
});

test("a pair explanation rules out number clashes, color clashes, and incompatible givens", () => {
  const board = parse("34 00 00 00 00 00 04 02 00 00 03 00 10 20 30 40");
  const explanation = hints.explainHint(board, {
    step: { i: 5, k: 0, value: 3, reason: "pair", pair: [3, 3] },
  });
  assert.equal(explanation.steps.length, 4);
  assert.deepEqual(explanation.steps[0].evidence, [0, 14]);
  assert.deepEqual(explanation.steps[1].evidence, [10]);
  assert.deepEqual(explanation.steps[2].ruledOut, [0, 7]);
  assert.match(explanation.steps.at(-1).text, /gul 3.*B2/);
});

test("every hint explanation gives a complete elimination proof on all difficulties", () => {
  const seen = new Set();
  for (let level = 0; level < 4; level++) {
    for (let seed = 0; seed < 10; seed++) {
      const puzzle = createPuzzle(`explain-${seed}`, level);
      const board = copyBoard(puzzle.givens);
      for (let turn = 0; turn < 50; turn++) {
        const hint = hints.nextHint(board);
        if (!hint) break;
        const { i, k, value, reason } = hint.step;
        seen.add(`${reason}:${k}`);
        const before = copyBoard(board);
        const explanation = hints.explainHint(board, hint);
        const options = candidates(board);
        assert.deepEqual(board, before);
        assert.equal(value, puzzle.solution[i][k]);
        assert.equal(explanation.target, i);
        assert.ok(explanation.steps.length > 1);
        assert.ok(explanation.steps.at(-1).reveal);
        assert.ok(explanation.steps.slice(0, -1).every((step) => !step.reveal));
        for (const step of explanation.steps) {
          assert.ok(step.text.length > 0);
          assert.ok(step.evidence.every((j) => board[j].some(Boolean)));
          assert.ok(!step.ruledOut.includes(i), "never rule out the answer");
          for (const v of step.excludedValues)
            assert.ok(!options[i].some((option) => option[k] === v), "excluded values must be impossible");
          for (const j of step.ruledOut)
            assert.ok(!options[j].some((option) => reason === "pair"
              ? option.every((v, kind) => v === hint.step.pair[kind])
              : option[k] === value), "excluded cells must be impossible");
          if (step.text.includes("kombination"))
            assert.ok(step.evidence.length > 0, "pair eliminations must point to already used pairs");
        }
        if (reason === "cell") {
          const excluded = new Set(explanation.steps.flatMap((step) => step.excludedValues));
          assert.deepEqual([...excluded].sort(), puzzle.values.filter((v) => v !== value));
        } else {
          const excluded = new Set(explanation.steps.flatMap((step) => step.ruledOut));
          const expected = board.map((_, j) => j).filter((j) => j !== i && (
            reason === "pair" || (reason === "row"
              ? Math.floor(j / puzzle.size) === Math.floor(i / puzzle.size)
              : j % puzzle.size === i % puzzle.size)
          ));
          assert.deepEqual([...excluded].sort((a,b) => a-b), expected);
        }
        for (const { i, next } of hints.hintChanges(board, hint)) board[i] = next;
        assert.deepEqual(explanation.board, before);
      }
      assert.deepEqual(board, puzzle.solution);
    }
  }
  assert.equal(seen.size, 8, "cover numbers and colors for all four hint types");
});

test("error correction does not offer a deduction explanation", () => {
  assert.equal(hints.explainHint([], { error: true, cells: [0] }), null);
});
