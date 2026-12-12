import {
  COLORS,
  LEVELS,
  PUZZLE_VERSION,
  VALUES,
  conflicts,
  coordinate,
  copyBoard,
  createPuzzle,
  isComplete,
} from "./puzzle.mjs";
import { explainHint, hintChanges, nextHint } from "./hints.mjs";
import { icon } from "./icons.mjs";

const $ = (selector) => document.querySelector(selector);
const main = $("#main");
const dialog = $("#dialog");
const formatDate = new Intl.DateTimeFormat("da-DK", { dateStyle: "full" });
const shortDays = ["man", "tir", "ons", "tor", "fre", "lør", "søn"];
const symbols = ["", "●", "◆", "▲", "■", "★"];
const dayLevels = [0, 0, 1, 1, 2, 2, 3];
const storagePrefix = "potu.v1.";
const fallback = new Map();
const systemDark = matchMedia("(prefers-color-scheme: dark)");
let view = "home";
let day = dayKey(new Date());
let game,
  puzzle,
  activeSince = null,
  selection = -1,
  hint = null,
  explanation = null,
  explanationIndex = -1,
  errors = [];
let feedback = "",
  feedbackTimeout;
let tutorialStep = 0;
let preferences = {
  symbols: false,
  timer: false,
  related: false,
  theme: "system",
  ...read("options"),
};

function read(key) {
  try {
    return (
      JSON.parse(localStorage.getItem(storagePrefix + key)) ?? fallback.get(key)
    );
  } catch {
    return fallback.get(key);
  }
}
function write(key, value) {
  fallback.set(key, value);
  try {
    localStorage.setItem(storagePrefix + key, JSON.stringify(value));
  } catch {
    /* In-memory play stays available. */
  }
}
function dayKey(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}
function dateOf(key) {
  return new Date(key + "T12:00:00");
}
function plusDays(key, count) {
  const date = dateOf(key);
  date.setDate(date.getDate() + count);
  return dayKey(date);
}
function weekDay(key) {
  return (dateOf(key).getDay() + 6) % 7;
}
function timeText(milliseconds) {
  const s = Math.floor(milliseconds / 1000);
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
function elapsed() {
  return (
    (game?.ms || 0) +
    (activeSince === null ? 0 : performance.now() - activeSince)
  );
}
function homeVisit() {
  return { homeOn: dayKey(new Date()), key: game.won ? null : game.key };
}
function persist() {
  if (!game) return;
  if (activeSince !== null) {
    game.ms = elapsed();
    activeSince = performance.now();
  }
  write("game." + game.key, game);
  write("activeGame", game.won ? homeVisit() : game.key);
}
function stopClock() {
  persist();
  activeSince = null;
}
function startClock() {
  if (
    view === "game" &&
    !game.won &&
    !dialog.open &&
    !document.hidden &&
    activeSince === null
  )
    activeSince = performance.now();
}
function updateHeader() {
  const playing = view === "game" && !game.won;
  $("#pause").hidden = !playing;
  $("#clock").hidden = !playing || !preferences.timer;
  if (playing) $("#clock").textContent = timeText(elapsed());
}
function applyTheme() {
  const dark =
    preferences.theme === "dark" ||
    (preferences.theme === "system" && systemDark.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}
function brand(word = true) {
  return (
    '<div class="brand"><div class="brand-mark" aria-hidden="true">' +
    [4, 1, 2, 3]
      .map((c, i) => '<span class="c' + c + '">' + (i + 1) + "</span>")
      .join("") +
    "</div>" +
    (word ? '<h1 class="wordmark">Potu</h1>' : "") +
    "</div>"
  );
}
function meter(level) {
  return (
    '<span class="meter" aria-hidden="true">' +
    VALUES.map(
      (i) => '<i class="' + (i <= level + 1 ? "on" : "") + '"></i>',
    ).join("") +
    "</span>"
  );
}
function newBoardPicker() {
  const buttons = LEVELS.map((name, level) =>
    `<button class="raised c${level + 1}" type="button" data-level="${level}">${name}</button>`
  ).join("");
  return `<fieldset class="new-board"><legend>Ny bane</legend><div>${buttons}</div></fieldset>`;
}
function weekStrip() {
  const today = dayKey(new Date());
  const monday = plusDays(today, -weekDay(today));
  return (
    '<nav class="week" aria-label="Ugens opgaver">' +
    shortDays
      .map((label, i) => {
        const key = plusDays(monday, i),
          future = key > today,
          saved = read("game." + key);
        const full =
          formatDate.format(dateOf(key)) +
          (future ? ", åbner på dagen" : saved?.won ? ", løst" : "");
        return (
          '<button class="day level-' +
          dayLevels[i] +
          '" data-day="' +
          key +
          '" aria-label="' +
          full +
          '" aria-pressed="' +
          (day === key) +
          '" title="' +
          full +
          '"' +
          (future ? " disabled" : "") +
          "><strong>" +
          label +
          '</strong><small aria-hidden="true">' +
          (saved?.won ? "✓" : saved ? "•" : "") +
          "</small></button>"
        );
      })
      .join("") +
    "</nav>"
  );
}
function resumeButtons() {
  const keys = new Set(fallback.keys());
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(storagePrefix)) keys.add(key.slice(storagePrefix.length));
    }
  } catch {
    /* Only the current session's saves are available. */
  }
  const buttons = [];
  for (const name of [...keys].sort().reverse()) {
    if (!name.startsWith("game.")) continue;
    const key = name.slice("game.".length);
    if (key === day || key.startsWith("fri-") || !unfinishedGame(key)) continue;
    buttons.push(`<button class="link-button" data-resume-day="${key}">Fortsæt ${formatDate.format(dateOf(key))}</button>`);
  }
  const practice = unfinishedGame(read("practice")?.key);
  if (practice) {
    buttons.push(`<button class="link-button" data-action="resume-practice">Fortsæt frit spil · ${LEVELS[practice.level]}</button>`);
  }
  return buttons.length
    ? `<nav class="resume-games" aria-label="Igangværende spil">${buttons.join("")}</nav>`
    : "";
}
function showHome(focus = false) {
  if (view === "game") {
    stopClock();
    write("activeGame", homeVisit());
  }
  if (dialog.open) dialog.close();
  view = "home";
  game = puzzle = null;
  clearFeedback();
  const saved = read("game." + day),
    level = dayLevels[weekDay(day)];
  main.className = "home";
  main.innerHTML =
    '<section class="card home-card">' +
    brand() +
    newBoardPicker() +
    '<div class="daily-info"><p class="date-label">' +
    formatDate.format(dateOf(day)) +
    '</p><p class="difficulty">' +
    meter(level) +
    LEVELS[level] +
    '</p><p class="game-status">' +
    (saved?.won
      ? "Løst på " + timeText(saved.ms)
      : saved
        ? "I gang"
        : "Ikke startet") +
    '</p></div><button class="raised start" data-action="start">' +
    (saved?.won ? "Se løsning" : saved ? "Fortsæt" : "Start") +
    "</button>" +
    resumeButtons() +
    weekStrip() +
    '<p class="first-time">Første gang? <button class="link-button" data-action="rules">Lær at spille her</button></p></section>';
  updateHeader();
  if (focus) $(".start").focus();
}
function startGame(key, level) {
  stopClock();
  view = "game";
  if (dialog.open) dialog.close();
  const saved = read("game." + key);
  const puzzleVersion = saved ? saved.puzzleVersion ?? 1 : PUZZLE_VERSION;
  puzzle = createPuzzle(key, level, puzzleVersion);
  game = saved ?? {
    key,
    level,
    puzzleVersion,
    board: copyBoard(puzzle.givens),
    history: [],
    ms: 0,
    won: false,
    hints: 0,
  };
  if (key.startsWith("fri-")) write("practice", { key, level });
  selection = -1;
  clearFeedback();
  persist();
  startClock();
  renderGame();
  main.focus({ preventScroll: true });
}
function unfinishedGame(key) {
  const saved = typeof key === "string" ? read("game." + key) : null;
  const version = saved?.puzzleVersion ?? 1;
  const size = version === 1 || saved?.level < 2 ? 4 : 5;
  const validKey = typeof key === "string" && (
    key.startsWith("fri-") ||
    (/^\d{4}-\d{2}-\d{2}$/.test(key) && Number.isFinite(dateOf(key).getTime()))
  );
  // An old, missing or broken save must not prevent the home screen from loading.
  const valid = validKey && saved?.key === key && saved.won === false &&
    Number.isInteger(saved.level) && saved.level >= 0 && saved.level < LEVELS.length &&
    [1, 2, PUZZLE_VERSION].includes(version) &&
    Number.isFinite(saved.ms) && saved.ms >= 0 && Array.isArray(saved.history) &&
    Array.isArray(saved.board) && saved.board.length === size * size &&
    saved.board.every((cell) => Array.isArray(cell) && cell.length === 2 &&
      cell.every((value) => Number.isInteger(value) && value >= 0 && value <= size));
  return valid ? saved : null;
}
function resumeGame(key) {
  const saved = unfinishedGame(key);
  if (!saved) return showHome();
  if (!key.startsWith("fri-")) day = key;
  startGame(key, saved.level);
}
function restoreVisit(today) {
  const last = read("activeGame");
  if (typeof last === "string") return resumeGame(last);
  if (last?.homeOn < today) return resumeGame(last.key);
  // Older saves recorded no return target when the player went home.
  if (last == null && !read("game." + today)) {
    const yesterday = plusDays(today, -1);
    return resumeGame(unfinishedGame(yesterday) ? yesterday : read("practice")?.key);
  }
  showHome();
}
function renderGame() {
  main.className = "game";
  main.tabIndex = -1;
  const { size, values } = puzzle;
  main.style.setProperty("--grid-size", size);
  const placedMark =
    '<span class="placed-mark" aria-hidden="true">' + icon("tick") + "</span>";
  const grid = Array.from(
    { length: size },
    (_, row) =>
      '<div class="board-row" role="row">' +
      values.map((_, col) => {
        const i = row * size + col;
        return (
          '<button type="button" class="tile" role="gridcell" data-cell="' +
          i +
          '"></button>'
        );
      }).join("") +
      "</div>",
  ).join("");
  const action = (name, glyph, label, title) =>
    '<button class="action" data-action="' +
    name +
    '" title="' +
    title +
    '">' +
    icon(glyph) +
    "<span>" +
    label +
    "</span></button>";
  main.innerHTML =
    '<h1 class="sr-only">' +
    (game.key.startsWith("fri-")
      ? "Frit spil"
      : formatDate.format(dateOf(game.key))) +
    `</h1><div class="board-area"><div class="board" role="grid" aria-label="Spillebræt med ${size} rækker og ${size} kolonner">` +
    grid +
    '</div></div><div class="game-footer">' +
    (game.won
      ? '<button class="raised review-home" data-action="home">Til forsiden</button>'
      : '<section class="controls" aria-label="Spilhandlinger"><button class="feedback" data-action="dismiss"></button>' +
        '<div class="explanation-offer feedback" hidden><button data-action="explain">Forklar hvorfor</button>' +
        '<button data-action="close-explanation" aria-label="Afvis forklaring">' + icon("close") + '</button></div>' +
        '<section class="hint-explanation" aria-label="Forklaring på hint" hidden>' +
        '<button class="explanation-close" data-action="close-explanation" aria-label="Luk forklaring">' + icon("close") + '</button>' +
        '<p class="explanation-text"></p><div class="explanation-navigation">' +
        '<button class="raised" data-action="explain-back">Tilbage</button>' +
        '<span class="explanation-count"></span>' +
        '<button class="raised" data-action="explain-next">Næste</button></div></section><div class="actions">' +
        action("undo", "undo", "Fortryd", "Fortryd seneste træk (Ctrl+Z)") +
        action("check", "check", "Tjek", "Tjek brættet for fejl") +
        action("hint", "hint", "Hint", "Få et hint") +
        '</div><div class="pad" role="group" aria-label="Vælg tal eller farve">' +
        values.map(
          (v) =>
            '<button class="key digit" data-kind="0" data-value="' +
            v +
            '" aria-label="Tal ' +
            v +
            '">' +
            v +
            placedMark +
            "</button>",
        ).join("") +
        values.map(
          (v) =>
            '<button class="key swatch c' +
            v +
            '" data-kind="1" data-value="' +
            v +
            '" aria-label="Farve ' +
            COLORS[v] +
            '" title="' +
            COLORS[v] +
            '"><span class="key-shape" aria-hidden="true"></span>' +
            placedMark +
            "</button>",
        ).join("") +
        "</div></section>") +
    newBoardPicker() +
    "</div>";
  refreshBoard();
}
function refreshBoard() {
  if (view !== "game") return;
  const { size } = puzzle;
  const frame = explanation?.steps[explanationIndex];
  const board = frame && !frame.reveal ? explanation.board : game.board;
  const chosen = game.board[selection];
  document.querySelectorAll("[data-cell]").forEach((button, i) => {
    const [n, c] = board[i],
      [gn, gc] = puzzle.givens[i];
    const related =
      preferences.related &&
      chosen &&
      (Math.floor(i / size) === Math.floor(selection / size) ||
        i % size === selection % size ||
        (n && n === chosen[0]) ||
        (c && c === chosen[1]));
    button.className = [
      "tile",
      "c" + c,
      !frame && i === selection ? "selected" : "",
      !frame && related ? "related" : "",
      errors.includes(i) ? "error" : "",
      (frame ? explanation.target : hint?.cell) === i ? "hinted" : "",
      frame && frame.evidence.includes(i) ? "explanation-evidence" : "",
      frame && frame.ruledOut.includes(i) ? "explanation-ruled-out" : "",
      frame && i !== explanation.target && !frame.evidence.includes(i)
        && !frame.ruledOut.includes(i) ? "explanation-dimmed" : "",
    ].join(" ");
    button.setAttribute("aria-selected", !frame && i === selection);
    button.setAttribute("aria-disabled", !!frame);
    button.tabIndex = i === (selection < 0 ? 0 : selection) ? 0 : -1;
    button.setAttribute(
      "aria-label",
      coordinate(i, size) +
        ", " +
        (n || "ukendt tal") +
        (gn ? " låst" : "") +
        ", " +
        (COLORS[c] || "ukendt farve") +
        (gc ? " låst" : "") +
        (errors.includes(i) ? ", fejl" : "") +
        (frame && i === explanation.target ? ", hintets felt" : "") +
        (frame?.evidence.includes(i) ? ", spor i forklaringen" : "") +
        (frame?.ruledOut.includes(i) ? ", udelukket i dette trin" : ""),
    );
    button.innerHTML =
      '<span class="given ' +
      (gn ? "number " : "") +
      (gc ? "color" : "") +
      '" aria-hidden="true"></span><span aria-hidden="true">' +
      (n || "") +
      "</span>" +
      (preferences.symbols && c
        ? '<span class="shape" aria-hidden="true">' + symbols[c] + "</span>"
        : "");
  });
  document.querySelectorAll("[data-kind]").forEach((button) => {
    const k = Number(button.dataset.kind),
      v = Number(button.dataset.value);
    const allPlaced =
      game.board.filter((cell) => cell[k] === v).length === size;
    button.classList.toggle("all-placed", allPlaced);
    button.ariaDescription = allPlaced ? `Alle ${size} er placeret.` : null;
    button.disabled = !!frame || !chosen || !!puzzle.givens[selection][k];
    button.setAttribute("aria-pressed", chosen?.[k] === v);
    if (k === 1)
      button.firstElementChild.textContent = preferences.symbols
        ? symbols[v]
        : "";
  });
  if (!game.won) {
    $('[data-action="undo"]').disabled = !game.history.length;
    $('[data-action="hint"] span').textContent =
      hint ? (hint.error ? "Ret fejl" : "Vis") : "Hint";
    $('[data-action="hint"]').title = hint
      ? (hint.error ? "Ryd de forkerte værdier" : "Vis løsningen på hintet")
      : "Få et hint";
    $(".feedback").textContent = feedback;
    $(".explanation-offer").hidden = !explanation || !!frame;
    $(".hint-explanation").hidden = !frame;
    $(".controls").classList.toggle("explaining", !!frame);
    $(".actions").inert = !!frame;
    $(".pad").inert = !!frame;
    if (frame) {
      $(".explanation-text").textContent = frame.text;
      $(".explanation-count").textContent = `${explanationIndex + 1} af ${explanation.steps.length}`;
      $('[data-action="explain-back"]').disabled = explanationIndex === 0;
      $('[data-action="explain-next"]').textContent = frame.reveal ? "Forstået" : "Næste";
    }
  }
  document.querySelectorAll(".explanation-line").forEach((line) => line.remove());
  for (const { axis, index } of frame?.lines ?? []) {
    const outline = document.createElement("div");
    outline.className = "explanation-line";
    outline.dataset.axis = axis;
    outline.style.setProperty("--line", index);
    outline.setAttribute("aria-hidden", "true");
    $(".board").append(outline);
  }
  updateHeader();
}
function clearFeedback() {
  clearTimeout(feedbackTimeout);
  feedback = "";
  hint = null;
  explanation = null;
  explanationIndex = -1;
  errors = [];
}
function say(message, transient = true) {
  clearTimeout(feedbackTimeout);
  feedback = message;
  $("#announcer").textContent = message;
  if (transient)
    feedbackTimeout = setTimeout(() => {
      feedback = "";
      refreshBoard();
    }, 4500);
  refreshBoard();
}
function select(i, focus = false) {
  if (explanationIndex >= 0) return;
  if (i !== selection && !hint) clearFeedback();
  selection = i;
  refreshBoard();
  if (focus) document.querySelector('[data-cell="' + i + '"]').focus();
}
function setValue(k, v) {
  if (explanationIndex >= 0 || game.won || selection < 0 || puzzle.givens[selection][k]) return;
  const cell = game.board[selection];
  game.history.push({ i: selection, previous: [...cell] });
  cell[k] = cell[k] === v ? 0 : v;
  afterMove();
}
function afterMove() {
  clearFeedback();
  if (isComplete(game.board, puzzle.solution)) {
    stopClock();
    game.won = true;
    const wins = read("wins") || {};
    wins[game.key] = { ms: game.ms, level: game.level };
    write("wins", wins);
    persist();
    renderGame();
    openModal("win");
  } else {
    persist();
    refreshBoard();
    if (game.board.every((cell) => cell.every(Boolean))) check();
  }
}
function erase() {
  if (explanationIndex >= 0 || selection < 0 || game.won) return;
  const given = puzzle.givens[selection],
    cell = game.board[selection];
  if (cell.every((v, k) => v === given[k])) return;
  game.history.push({ i: selection, previous: [...cell] });
  game.board[selection] = [...given];
  afterMove();
}
function undo() {
  const wasExplaining = explanationIndex >= 0;
  const last = game.history.pop();
  if (!last) return;
  const changes = last.changes ?? [last];
  for (const { i, previous } of changes) game.board[i] = previous;
  selection = changes[0].i;
  clearFeedback();
  persist();
  refreshBoard();
  if (wasExplaining) $('[data-action="hint"]').focus();
}
function check() {
  clearFeedback();
  errors = conflicts(game.board, puzzle.solution);
  say(
    errors.length
      ? (errors.length === 1
          ? "Ét felt skal rettes."
          : errors.length + " felter skal rettes.") + " Se efter ! på brættet."
      : "Alt passer indtil videre.",
  );
}
function giveHint() {
  if (hint) {
    const walkthrough = explainHint(game.board, hint);
    const changes = hintChanges(game.board, hint, puzzle.solution);
    game.history.push({
      changes: changes.map(({ i, previous }) => ({ i, previous })),
    });
    for (const { i, next } of changes) game.board[i] = next;
    selection = changes[0].i;
    afterMove();
    if (walkthrough && !game.won) {
      explanation = walkthrough;
      $("#announcer").textContent = `${walkthrough.title}. Vælg Forklar hvorfor for at se begrundelsen.`;
      refreshBoard();
    }
    return;
  }
  clearFeedback();
  const wrong = conflicts(game.board, puzzle.solution);
  if (wrong.length) {
    selection = wrong[0];
    errors = wrong;
    hint = { cell: selection, cells: wrong, error: true };
    say(
      wrong.length > 1
        ? wrong.length + " felter skal rettes. Se efter ! på brættet."
        : "Tjek " +
          coordinate(selection, puzzle.size) +
          ". " +
          (game.board[selection][0] !== 0 &&
          game.board[selection][0] !== puzzle.solution[selection][0]
            ? "Tallet"
            : "Farven") +
          " skal rettes.",
      false,
    );
    return;
  }
  hint = nextHint(game.board);
  if (!hint) return;
  selection = hint.cell ?? -1;
  game.hints++;
  persist();
  say(hint.message, false);
}

function showExplanation(index) {
  if (!explanation) return;
  if (index >= explanation.steps.length) return closeExplanation();
  explanationIndex = Math.max(0, index);
  refreshBoard();
  const frame = explanation.steps[explanationIndex];
  const coordinates = (cells) => cells.map((i) => coordinate(i, puzzle.size)).join(", ");
  $("#announcer").textContent = [
    explanation.title + ".", `${explanationIndex + 1} af ${explanation.steps.length}.`, frame.text,
    ...frame.lines.map(({ axis, index }) => axis === "row"
      ? `Markeret: række ${index + 1}.` : `Markeret: kolonne ${"ABCDE"[index]}.`),
    frame.evidence.length ? `Se ${coordinates(frame.evidence)}.` : "",
    frame.ruledOut.length ? `Udelukker ${coordinates(frame.ruledOut)}.` : "",
  ].join(" ");
  if (explanationIndex === 0) $('[data-action="explain-next"]').focus();
}
function closeExplanation() {
  clearFeedback();
  refreshBoard();
  $("#announcer").textContent = "Forklaringen er lukket.";
  $('[data-action="hint"]')?.focus();
}

function raised(action, label) {
  return (
    '<button class="raised" data-action="' + action + '">' + label + "</button>"
  );
}
function menuItem(action, glyph, label) {
  return (
    '<button data-action="' +
    action +
    '">' +
    icon(glyph) +
    label +
    '<span class="chevron">' +
    icon("arrow") +
    "</span></button>"
  );
}
function sample(type) {
  return (
    '<div class="mini" aria-hidden="true">' +
    Array.from({ length: 16 }, (_, i) => {
      const r = i >> 2,
        c = i % 4;
      const n = (r ^ c) + 1,
        color = ([0, 2, 3, 1][r] ^ c) + 1;
      const paint =
        (type === 1 && c === 1) || (type === 2 && n === 1) ? color : 0;
      return (
        '<span class="mini-cell c' +
        paint +
        '">' +
        ((type === 0 && r === 0) || (type === 2 && n === 1) ? n : "") +
        "</span>"
      );
    }).join("") +
    "</div>"
  );
}
function stat(value, label) {
  return (
    '<div class="stat"><b>' + value + "</b><small>" + label + "</small></div>"
  );
}
function statistics() {
  const wins = read("wins") || {};
  const days = Object.keys(wins).filter((key) => !key.startsWith("fri-"));
  let cursor = dayKey(new Date()),
    streak = 0;
  if (!wins[cursor]) cursor = plusDays(cursor, -1);
  while (wins[cursor]) {
    streak++;
    cursor = plusDays(cursor, -1);
  }
  const best = days.length
    ? timeText(Math.min(...days.map((k) => wins[k].ms)))
    : "–";
  const practices = Object.keys(wins).length - days.length;
  return (
    '<div class="stat-grid">' +
    stat(days.length, "Daglige løst") +
    stat(streak, "Dage i træk") +
    stat(best, "Bedste tid") +
    '</div><p class="detail">Frie spil løst: ' +
    practices +
    ". Statistikken gemmes i denne browser.</p>"
  );
}
function switchRow(key, label, note) {
  return (
    '<label class="setting"><span><strong>' +
    label +
    "</strong><small>" +
    note +
    '</small></span><input type="checkbox" role="switch" data-setting="' +
    key +
    '"' +
    (preferences[key] ? " checked" : "") +
    "></label>"
  );
}
function openModal(type) {
  if (!dialog.open) stopClock();
  let title, body;
  const done =
    '<div class="dialog-actions">' + raised("close", "Færdig") + "</div>";
  switch (type) {
    case "menu":
      title = "Menu";
      body =
        '<nav class="menu-list">' +
        menuItem("today", "calendar", "Dagens opgave") +
        menuItem("week", "calendar", "Ugens opgaver") +
        menuItem("practice", "dice", "Frit spil") +
        menuItem("rules", "help", "Spilleregler") +
        menuItem("stats", "stats", "Din statistik") +
        '</nav><p class="credit">Potu er inspireret af <a href="https://playtupo.com/" target="_blank" rel="noreferrer">Tupo</a> af Josh Collinsworth.</p>';
      break;
    case "rules":
      title = "Sådan spiller du";
      body =
        "<p>Giv hvert felt et tal og en farve. Let og Mellem har 4 × 4 felter. Svær og Ekspert har 5 × 5.</p>" +
        [
          [
            "Ét af hvert tal",
            "Brug hvert tal én gang i hver række og kolonne. På det store bræt er 5 også med.",
          ],
          [
            "Én af hver farve",
            "Brug hver farve én gang i hver række og kolonne. På det store bræt er lilla den femte farve.",
          ],
          [
            "Hvert par er unikt",
            "Et tal må kun have samme farve ét sted på hele brættet.",
          ],
        ]
          .map(
            ([label, text], i) =>
              '<div class="rule">' +
              sample(i) +
              "<div><strong>" +
              label +
              "</strong><p>" +
              text +
              "</p></div></div>",
          )
          .join("") +
        '<p class="note">Prik ● betyder låst tal. Ring ○ betyder låst farve. Vælg et felt, og tryk på et tal eller en farve. Tryk igen for at fjerne det.</p>' +
        '<p class="detail">Brug piletasterne til at vælge felt og taltasterne til at sætte tal. B/G/Y/R vælger blå, grøn, gul og rød. P vælger lilla på det store bræt. Slet rydder feltet. Ctrl/⌘ + Z fortryder.</p>' +
        '<div class="dialog-actions">' +
        raised("tutorial", "Prøv et træk") +
        '<button class="link-button" data-action="close">Tilbage</button></div>';
      break;
    case "tutorial": {
      title = "Prøv et træk";
      const solved = tutorialStep === 2;
      body =
        "<p>" +
        [
          "Rækken mangler ét tal. Hvilket tal skal stå i det sidste felt?",
          "Rækken mangler også en farve. Hvilken farve skal 4-tallet have?",
          "Sådan! Nu har rækken alle fire tal og farver.",
        ][tutorialStep] +
        '</p><div class="example-row">' +
        [1, 2, 3, 4]
          .map(
            (v) =>
              '<span class="example c' +
              (v === 4 && !solved ? 0 : v) +
              '">' +
              (v === 4 && !tutorialStep ? "?" : v) +
              "</span>",
          )
          .join("") +
        "</div>" +
        (solved
          ? '<div class="dialog-actions">' +
            raised("close", "Klar til at spille") +
            "</div>"
          : '<div class="example-choices">' +
            VALUES.map(
              (v) =>
                '<button data-lesson="' +
                v +
                '" class="raised ' +
                (tutorialStep ? "c" + v : "") +
                '">' +
                (tutorialStep ? COLORS[v] : v) +
                "</button>",
            ).join("") +
            '</div><p id="lesson-message" role="status"></p>');
      break;
    }
    case "settings":
      title = "Indstillinger";
      body =
        switchRow(
          "symbols",
          "Symboler på farver",
          "Giv hver farve sit eget tegn.",
        ) +
        switchRow("timer", "Vis tid", "Se spilletiden over brættet.") +
        switchRow(
          "related",
          "Fremhæv felter",
          "Vis samme række, kolonne, tal og farve.",
        ) +
        '<label class="setting"><strong>Udseende</strong><select id="theme">' +
        [
          ["system", "System"],
          ["light", "Lyst"],
          ["dark", "Mørkt"],
        ]
          .map(
            ([key, label]) =>
              '<option value="' +
              key +
              '"' +
              (preferences.theme === key ? " selected" : "") +
              ">" +
              label +
              "</option>",
          )
          .join("") +
        "</select></label>" +
        done;
      break;
    case "stats":
      title = "Din statistik";
      body = statistics() + done;
      break;
    case "practice": {
      title = "Frit spil";
      const p = read("practice");
      const resume =
        unfinishedGame(p?.key)
          ? menuItem("resume-practice", "play", "Fortsæt dit frie spil")
          : "";
      body = (resume ? '<div class="menu-list">' + resume + "</div>" : "") + newBoardPicker();
      break;
    }
    case "pause":
      title = "På pause";
      body =
        '<p>Tiden er stoppet. Dit bræt er gemt.</p><div class="dialog-actions">' +
        raised("close", "Spil videre") +
        '<button class="link-button" data-action="home">Til forsiden</button></div>';
      break;
    case "win":
      title = "Brættet er løst!";
      body =
        '<div class="result">' +
        brand(false) +
        `<p>Alle ${game.board.length} par er på plads.</p><p><strong>` +
        LEVELS[game.level] +
        " · " +
        timeText(game.ms) +
        '</strong></p></div><div class="dialog-actions">' +
        raised("home", "Til forsiden") +
        '<button class="link-button" data-action="close">Se brættet</button></div>';
      break;
    default:
      return;
  }
  $("#dialog-title").textContent = title;
  $("#dialog-body").innerHTML = body;
  if (!dialog.open) dialog.showModal();
  else $(".close").focus();
  dialog.scrollTop = 0;
}

document.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button || button.disabled) return;
  const {
    action,
    cell,
    kind,
    value,
    day: chosenDay,
    level,
    lesson,
  } = button.dataset;
  if (button.dataset.resumeDay) {
    resumeGame(button.dataset.resumeDay);
    return;
  }
  if (chosenDay) {
    day = chosenDay;
    showHome();
    document.querySelector('[data-day="' + day + '"]').focus();
    return;
  }
  if (cell !== undefined) {
    select(Number(cell));
    return;
  }
  if (kind !== undefined) {
    setValue(Number(kind), Number(value));
    return;
  }
  if (level !== undefined) {
    startGame("fri-" + crypto.randomUUID(), Number(level));
    return;
  }
  if (lesson !== undefined) {
    if (Number(lesson) === 4) {
      tutorialStep++;
      openModal("tutorial");
    } else
      $("#lesson-message").textContent =
        "Prøv igen. Den er allerede med i rækken.";
    return;
  }
  switch (action) {
    case "start":
      startGame(day, dayLevels[weekDay(day)]);
      break;
    case "resume-practice":
      resumeGame(read("practice")?.key);
      break;
    case "today":
    case "week":
      day = dayKey(new Date());
      showHome(true);
      if (action === "week") $(".day[aria-pressed=true]").focus();
      break;
    case "home":
      showHome(true);
      break;
    case "check":
      check();
      break;
    case "undo":
      undo();
      break;
    case "hint":
      giveHint();
      break;
    case "explain":
      showExplanation(0);
      break;
    case "explain-back":
      showExplanation(explanationIndex - 1);
      break;
    case "explain-next":
      showExplanation(explanationIndex + 1);
      break;
    case "close-explanation":
      closeExplanation();
      break;
    case "dismiss":
      clearFeedback();
      refreshBoard();
      break;
    case "close":
      dialog.close();
      break;
    case "tutorial":
      tutorialStep = 0;
      openModal("tutorial");
      break;
    case "settings":
    case "stats":
    case "rules":
    case "menu":
    case "practice":
    case "pause":
      openModal(action);
      break;
  }
});
document.addEventListener("change", (event) => {
  if (event.target.dataset.setting)
    preferences[event.target.dataset.setting] = event.target.checked;
  else if (event.target.id === "theme") preferences.theme = event.target.value;
  else return;
  write("options", preferences);
  applyTheme();
  refreshBoard();
  updateHeader();
});
document.addEventListener("keydown", (event) => {
  if (view !== "game" || dialog.open || event.altKey) return;
  const key = event.key.toLowerCase();
  const { size, values } = puzzle;
  if (explanationIndex >= 0 && !event.ctrlKey && !event.metaKey) {
    if (["escape", "arrowleft", "arrowright"].includes(key)) {
      event.preventDefault();
      if (key === "escape") closeExplanation();
      else showExplanation(explanationIndex + (key === "arrowright" ? 1 : -1));
    }
    return;
  }
  if (event.ctrlKey || event.metaKey) {
    if (key === "z" && !event.shiftKey && !game.won) {
      event.preventDefault();
      undo();
    }
    return;
  }
  if (
    key.startsWith("arrow") &&
    (event.target === main || event.target.closest(".board"))
  ) {
    let i = selection < 0 ? 0 : selection;
    if (selection >= 0) {
      if (key === "arrowright" && i % size < size - 1) i++;
      if (key === "arrowleft" && i % size > 0) i--;
      if (key === "arrowup" && i >= size) i -= size;
      if (key === "arrowdown" && i + size < game.board.length) i += size;
    }
    if (i !== selection) {
      event.preventDefault();
      select(i, true);
    }
    return;
  }
  if (game.won) return;
  if (key === "escape") {
    event.preventDefault();
    openModal("pause");
    return;
  }
  if (selection < 0 || !event.target.closest("main")) return;
  if (values.includes(Number(key))) {
    event.preventDefault();
    setValue(0, Number(key));
  }
  const colorKeys = { b: 1, g: 2, y: 3, r: 4, p: 5 };
  if (values.includes(colorKeys[key])) {
    event.preventDefault();
    setValue(1, colorKeys[key]);
  }
  if (key === "backspace" || key === "delete") {
    event.preventDefault();
    erase();
  }
});
main.addEventListener("focusin", (event) => {
  if (event.target.dataset.cell !== undefined)
    select(Number(event.target.dataset.cell));
});
dialog.addEventListener("close", startClock);
let lastToday = dayKey(new Date());
function checkDate(returning = false) {
  if (document.hidden) return;
  const today = dayKey(new Date());
  if (lastToday !== today && view === "home") {
    day = today;
    if (returning) restoreVisit(today);
    else showHome();
  }
  lastToday = today;
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden && view === "game" && !game.won && !dialog.open)
    openModal("pause");
  else if (!document.hidden) {
    checkDate(true);
    startClock();
  }
});
window.addEventListener("pagehide", stopClock);
window.addEventListener("pageshow", () => {
  checkDate(true);
  startClock();
});
systemDark.addEventListener("change", applyTheme);
setInterval(() => {
  checkDate();
  updateHeader();
}, 1000);
setInterval(() => {
  if (activeSince !== null) persist();
}, 5000);
document.querySelectorAll("[data-icon]").forEach((el) => {
  el.innerHTML = icon(el.dataset.icon);
});
applyTheme();
restoreVisit(day);
