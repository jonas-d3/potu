// Run using Playwright MCP browser_run_code_unsafe on the local app.
async (page) => {
  const origin = new URL(page.url()).origin;
  const assert = (ok, message) => { if (!ok) throw new Error(message); };
  const results = [];
  for (const mode of ["daily", "Svær", "Ekspert"]) {
    const context = await page.context().browser().newContext();
    try {
      const tab = await context.newPage();
      const errors = [];
      tab.on("pageerror", (error) => errors.push(error.message));
      const button = (name) => tab.getByRole("button", { name, exact: true });
      const board = () => tab.locator("[data-cell]").evaluateAll((cells) => cells.map((cell) => [
        Number(cell.children[1].textContent), Number(cell.className.match(/\bc(\d)\b/)[1]),
      ]));
      await tab.goto(origin);
      await button(mode === "daily" ? "Start" : mode).click();
      const before = await board();
      await button("Hint").click();
      await button("Vis").click();
      const after = await board();
      assert(JSON.stringify(before) !== JSON.stringify(after), "Test must make an actual move");
      await tab.reload();
      await tab.locator("#main.game").waitFor({ timeout: 3000 });
      assert(JSON.stringify(await board()) === JSON.stringify(after), `${mode}: refresh must reopen the same board`);
      assert(!await button("Forklar hvorfor").isVisible(), "Reload must not reopen transient hint UI");
      await button("Fortryd").click();
      assert(JSON.stringify(await board()) === JSON.stringify(before), "Undo history must survive refresh");

      // Reopening the URL in another tab uses the persistent localStorage save.
      const reopened = await context.newPage();
      await reopened.goto(origin);
      await reopened.locator("#main.game").waitFor({ timeout: 3000 });
      assert(await reopened.getByRole("gridcell").count() === before.length, "Reopening preserves board size");
      await reopened.close();
      await tab.bringToFront();
      if (await tab.getByRole("dialog").count()) await button("Spil videre").click();

      await button("Menu").click();
      await button("Dagens opgave").click();
      await tab.reload();
      assert(await tab.locator("#main.home").count() === 1, "Choosing the home screen must survive refresh too");
      assert(errors.length === 0, errors.join("\n"));
      results.push(`${mode}: passed`);
    } finally { await context.close(); }
  }

  const legacy = await page.evaluate(async () => {
    const { copyBoard, createPuzzle } = await import("/puzzle.mjs");
    const puzzle = createPuzzle("fri-legacy-resume", 3, 1);
    const board = copyBoard(puzzle.givens);
    const index = board.findIndex((cell) => cell.some((v) => !v));
    const previous = [...board[index]];
    board[index] = [...puzzle.solution[index]];
    return {
      key: "fri-legacy-resume", level: 3, board,
      history: [{ i: index, previous }], ms: 123000, won: false, hints: 0,
    };
  });
  const cases = [
    { name: "legacy version 1", key: legacy.key, saved: legacy, playing: true },
    { name: "completed game", key: legacy.key, saved: { ...legacy, won: true }, playing: false },
    { name: "missing save", key: "fri-missing", playing: false },
    { name: "malformed JSON", raw: "{broken", playing: false },
    { name: "invalid board", key: legacy.key, saved: { ...legacy, board: [] }, playing: false },
  ];
  for (const item of cases) {
    const storage = [{ name: "potu.v1.activeGame", value: item.raw ?? JSON.stringify(item.key) }];
    if (item.saved) storage.push({ name: `potu.v1.game.${item.key}`, value: JSON.stringify(item.saved) });
    const context = await page.context().browser().newContext({
      storageState: { cookies: [], origins: [{ origin, localStorage: storage }] },
    });
    try {
      const tab = await context.newPage();
      const errors = [];
      tab.on("pageerror", (error) => errors.push(error.message));
      await tab.goto(origin);
      await tab.locator(item.playing ? "#main.game" : "#main.home").waitFor({ timeout: 3000 });
      if (item.playing) {
        assert(await tab.getByRole("gridcell").count() === 16, "Version 1 expert saves must retain their 4×4 board");
        assert(await tab.getByRole("button", { name: "Fortryd", exact: true }).isEnabled(), "Legacy undo history is retained");
      }
      assert(errors.length === 0, errors.join("\n"));
      results.push(`${item.name}: passed`);
    } finally { await context.close(); }
  }
  return results;
}
