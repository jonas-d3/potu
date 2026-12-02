import { COLORS, candidates, coordinate, copyBoard, nextHintDeduction } from "./puzzle.mjs";

export function nextHint(board) {
  const step = nextHintDeduction(board);
  if (!step) return null;

  // Keep the answer for “Vis” separate from the cell exposed by the hint.
  // Pair hints give the combination; finding its location is the puzzle.
  if (step.reason === "pair") {
    const [number, color] = step.pair;
    return {
      step,
      cell: null,
      message: `En ${COLORS[color]} ${number}'er kan kun stå ét sted på brættet.`,
    };
  }

  const subject = step.k ? "Én farve" : "Ét tal";
  const clues = {
    cell: `Kun ${step.k ? "én farve" : "ét tal"} passer her.`,
    row: `${subject} i denne række kan kun stå her.`,
    column: `${subject} i denne kolonne kan kun stå her.`,
  };
  return {
    step,
    cell: step.i,
    message:
      coordinate(step.i, Math.sqrt(board.length)) + " · " + clues[step.reason],
  };
}

// A reveal is one undoable action, including both halves of a pair or all errors.
export function hintChanges(board, hint, solution) {
  if (hint.error) {
    return hint.cells.map((i) => ({
      i,
      previous: [...board[i]],
      next: board[i].map((value, k) => (value === solution[i][k] ? value : 0)),
    }));
  }
  const { i, k, value, pair } = hint.step;
  const next = pair ? [...pair] : [...board[i]];
  if (!pair) next[k] = value;
  return [{ i, previous: [...board[i]], next }];
}

const list = (items) => new Intl.ListFormat("da").format(items.map(String));
const pairName = ([number, color]) => `${COLORS[color]} ${number}`;

// Explain the position BEFORE revealing the answer. The walkthrough is a view
// of that snapshot; it never edits the live board or adds moves to undo history.
export function explainHint(board, hint) {
  if (!hint || hint.error) return null;
  const { i, k, value, reason, pair } = hint.step;
  const size = Math.sqrt(board.length);
  const indices = board.map((_, j) => j);
  const values = Array.from({ length: size }, (_, j) => j + 1);
  const row = (j) => Math.floor(j / size);
  const column = (j) => j % size;
  const peers = (a, b) => a !== b && (row(a) === row(b) || column(a) === column(b));
  const coord = (j) => coordinate(j, size);
  const name = (v, kind = k) => kind ? COLORS[v] : String(v);
  const lineName = ({ axis, index }) => axis === "row"
    ? `række ${index + 1}` : `kolonne ${"ABCDE"[index]}`;
  const steps = [];
  const add = (text, details = {}) => steps.push({
    text, evidence: [], ruledOut: [], lines: [], excludedValues: [], ...details,
  });
  const simpleOptions = candidates(board, false);

  function usedPairs(j, v) {
    const options = simpleOptions[j].filter((option) => option[k] === v);
    const evidence = indices.filter((other) => other !== j && options.some(
      (option) => option.every((part, kind) => part === board[other][kind]),
    ));
    const combinations = list(evidence.map((other) => pairName(board[other])));
    const text = options.length === 1
      ? `Det ville give en ${combinations}, som allerede findes i ${list(evidence.map(coord))}.`
      : `Det ville kræve en af kombinationerne ${combinations}, som alle allerede er brugt.`;
    return { evidence, text: `${text} Hver kombination må kun bruges én gang.` };
  }

  if (reason === "cell") {
    const excluded = new Set();
    for (const axis of ["row", "column"]) {
      const position = axis === "row" ? row : column;
      const line = { axis, index: position(i) };
      const evidence = indices.filter((j) => j !== i && position(j) === position(i)
        && board[j][k] && !excluded.has(board[j][k]));
      if (!evidence.length) continue;
      const excludedValues = [...new Set(evidence.map((j) => board[j][k]))].sort();
      add(`Denne ${axis === "row" ? "række" : "kolonne"} har allerede ${list(excludedValues.map((v) => name(v)))}.`,
        { evidence, lines: [line], excludedValues });
      excludedValues.forEach((v) => excluded.add(v));
    }
    for (const v of values.filter((v) => v !== value && !excluded.has(v))) {
      const proof = usedPairs(i, v);
      add(`${name(v)} passer heller ikke i ${coord(i)}. ${proof.text}`,
        { evidence: proof.evidence, excludedValues: [v] });
    }
    add(`Derfor er ${k ? "farven" : "tallet"} i ${coord(i)} ${name(value)}.`, { reveal: true });
  } else if (reason === "pair") {
    let remaining = indices;
    for (const kind of [0, 1]) {
      const sources = indices.filter((j) => board[j][kind] === pair[kind]);
      const ruledOut = remaining.filter((j) => sources.some((other) => peers(j, other)));
      if (!ruledOut.length) continue;
      const evidence = sources.filter((j) => ruledOut.some((other) => peers(j, other)));
      add(`En ${pairName(pair)} kan ikke stå i en række eller kolonne, der allerede har ${name(pair[kind], kind)}.`,
        { evidence, ruledOut });
      remaining = remaining.filter((j) => !ruledOut.includes(j));
    }
    const ruledOut = remaining.filter((j) => board[j].some((v, kind) => v && v !== pair[kind]));
    if (ruledOut.length)
      add("Felter med et andet tal eller en anden farve er også udelukket.", { ruledOut });
    add(`Der er kun ét sted tilbage til en ${pairName(pair)}: ${coord(i)}.`, { reveal: true });
  } else {
    const position = reason === "row" ? row : column;
    const line = { axis: reason, index: position(i) };
    const cells = indices.filter((j) => position(j) === position(i));
    const filled = cells.filter((j) => board[j][k]);
    add(`${lineName(line)} mangler ${name(value)}.` + (filled.length
      ? ` Felterne, der allerede har ${k ? "en farve" : "et tal"}, er udelukket.`
      : ` Hver ${k ? "farve" : "talværdi"} må kun stå her én gang.`),
    { lines: [line], ruledOut: filled });
    for (const j of cells.filter((j) => j !== i && !board[j][k])) {
      const evidence = indices.filter((other) => peers(j, other) && board[other][k] === value);
      if (evidence.length) {
        const crossing = reason === "row"
          ? { axis: "column", index: column(j) } : { axis: "row", index: row(j) };
        add(`${lineName(crossing)} har allerede ${name(value)} i ${list(evidence.map(coord))}. Derfor er ${coord(j)} udelukket.`,
          { evidence, ruledOut: [j], lines: [crossing] });
      } else {
        const proof = usedPairs(j, value);
        add(`${coord(j)} er også udelukket. ${proof.text}`, { evidence: proof.evidence, ruledOut: [j] });
      }
    }
    add(`Derfor kan ${name(value)} kun stå i ${coord(i)} i denne ${reason === "row" ? "række" : "kolonne"}.`,
      { lines: [line], reveal: true });
  }
  return {
    board: copyBoard(board), target: i,
    title: `Hvorfor ${coord(i)} er ${pair ? `en ${pairName(pair)}` : name(value)}`,
    steps: steps.map((step) => ({ ...step, text: step.text[0].toUpperCase() + step.text.slice(1) })),
  };
}
