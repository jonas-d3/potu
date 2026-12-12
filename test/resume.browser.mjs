// Run using Playwright MCP browser_run_code_unsafe on the local app.
async (page) => {
  const appUrl = page.url();
  const origin = new URL(appUrl).origin;
  const assert = (ok, message) => { if (!ok) throw new Error(message); };
  const boardOf = (tab) => tab.locator("[data-cell]").evaluateAll((cells) => cells.map((cell) => [
    Number(cell.children[1].textContent), Number(cell.className.match(/\bc(\d)\b/)[1]),
  ]));
  const results = [];
  for (const [mode, leaveFromHome] of [["Start", false], ["Start", true], ["Svær", true]]) {
    const context = await page.context().browser().newContext({ timezoneId: "Europe/Copenhagen" });
    try {
      const tuesday = await context.newPage();
      await tuesday.clock.setFixedTime(new Date("2026-12-15T18:00:00+01:00"));
      await tuesday.goto(appUrl);
      const button = (name) => tuesday.getByRole("button", { name, exact: true });
      await button(mode).click();
      const title = await tuesday.locator("#main h1").textContent();
      const before = await boardOf(tuesday);
      await button("Hint").click();
      await button("Vis").click();
      const after = await boardOf(tuesday);
      assert(JSON.stringify(before) !== JSON.stringify(after), "Tuesday's test move must change the board");
      if (leaveFromHome) {
        await button("Sæt spillet på pause").click();
        await button("Til forsiden").click();
        await tuesday.reload();
        await tuesday.locator("#main.home").waitFor({ timeout: 3000 });
      }
      await tuesday.close();

      const wednesday = await context.newPage();
      await wednesday.clock.setFixedTime(new Date("2026-12-16T08:00:00+01:00"));
      await wednesday.goto(appUrl);
      const scenario = `${mode} from ${leaveFromHome ? "home" : "board"}`;
      assert(await wednesday.locator("#main.game").count() === 1,
        `${scenario}: Wednesday's visit must open Tuesday's game immediately`);
      assert(await wednesday.locator("#main h1").textContent() === title, "The original puzzle must reopen");
      assert(JSON.stringify(await boardOf(wednesday)) === JSON.stringify(after), "Tuesday's move must survive overnight");
      await wednesday.getByRole("button", { name: "Fortryd", exact: true }).click();
      assert(JSON.stringify(await boardOf(wednesday)) === JSON.stringify(before), "Tuesday's move must still be undoable");
      results.push(`Tuesday to Wednesday, ${scenario}: passed`);
    } finally { await context.close(); }
  }
  for (const mode of ["daily", "Svær", "Ekspert"]) {
    const context = await page.context().browser().newContext({ timezoneId: "UTC" });
    try {
      const tab = await context.newPage();
      const errors = [];
      tab.on("pageerror", (error) => errors.push(error.message));
      const button = (name) => tab.getByRole("button", { name, exact: true });
      if (mode === "daily") await tab.clock.install({ time: "2026-12-13T23:59:00Z" });
      await tab.goto(appUrl);
      await button(mode === "daily" ? "Start" : mode).click();
      const before = await boardOf(tab);
      await button("Hint").click();
      await button("Vis").click();
      const after = await boardOf(tab);
      assert(JSON.stringify(before) !== JSON.stringify(after), "Test must make an actual move");
      if (mode === "daily") {
        await tab.clock.fastForward(61000);
        assert(JSON.stringify(await boardOf(tab)) === JSON.stringify(after), "Midnight must preserve the open daily board");
      }
      await tab.reload();
      await tab.locator("#main.game").waitFor({ timeout: 3000 });
      assert(JSON.stringify(await boardOf(tab)) === JSON.stringify(after), `${mode}: refresh must reopen the same board`);
      assert(!await button("Forklar hvorfor").isVisible(), "Reload must not reopen transient hint UI");
      await button("Fortryd").click();
      assert(JSON.stringify(await boardOf(tab)) === JSON.stringify(before), "Undo history must survive refresh");

      // Reopening the URL in another tab uses the persistent localStorage save.
      const reopened = await context.newPage();
      await reopened.goto(appUrl);
      await reopened.locator("#main.game").waitFor({ timeout: 3000 });
      assert(await reopened.getByRole("gridcell").count() === before.length, "Reopening preserves board size");
      await reopened.close();
      await tab.bringToFront();
      if (await tab.getByRole("dialog").count()) await button("Spil videre").click();

      await button("Menu").click();
      await button("Dagens opgave").click();
      await tab.reload();
      assert(await tab.locator("#main.home").count() === 1, "Choosing the home screen must survive refresh too");
      if (mode !== "daily") {
        await button(`Fortsæt frit spil · ${mode}`).click();
        assert(JSON.stringify(await boardOf(tab)) === JSON.stringify(before), "The home shortcut must reopen the saved free game");
      }
      assert(errors.length === 0, errors.join("\n"));
      results.push(`${mode}: passed`);
    } finally { await context.close(); }
  }

  const legacy = await page.evaluate(async () => {
    const { copyBoard, createPuzzle } = await import(new URL("./puzzle.mjs", location.href));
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
    { name: "legacy free game left on home", key: legacy.key, raw: "null", practice: true, saved: legacy, playing: true },
    { name: "completed game", key: legacy.key, saved: { ...legacy, won: true }, playing: false },
    { name: "missing save", key: "fri-missing", playing: false },
    { name: "malformed JSON", raw: "{broken", playing: false },
    { name: "invalid board", key: legacy.key, saved: { ...legacy, board: [] }, playing: false },
  ];
  for (const item of cases) {
    const storage = [{ name: "potu.v1.activeGame", value: item.raw ?? JSON.stringify(item.key) }];
    if (item.practice) storage.push({ name: "potu.v1.practice", value: JSON.stringify({ key: item.key, level: item.saved.level }) });
    if (item.saved) storage.push({ name: `potu.v1.game.${item.key}`, value: JSON.stringify(item.saved) });
    const context = await page.context().browser().newContext({
      storageState: { cookies: [], origins: [{ origin, localStorage: storage }] },
    });
    try {
      const tab = await context.newPage();
      const errors = [];
      tab.on("pageerror", (error) => errors.push(error.message));
      await tab.goto(appUrl);
      await tab.locator(item.playing ? "#main.game" : "#main.home").waitFor({ timeout: 3000 });
      if (item.playing) {
        assert(await tab.getByRole("gridcell").count() === 16, "Version 1 expert saves must retain their 4×4 board");
        assert(await tab.getByRole("button", { name: "Fortryd", exact: true }).isEnabled(), "Legacy undo history is retained");
      }
      assert(errors.length === 0, errors.join("\n"));
      results.push(`${item.name}: passed`);
    } finally { await context.close(); }
  }

  // A player who left for the home screen before upgrading only has a dated save.
  const sunday = await page.evaluate(async () => {
    const { copyBoard, createPuzzle } = await import(new URL("./puzzle.mjs", location.href));
    const key = "2026-12-13", level = 3;
    const puzzle = createPuzzle(key, level, 1);
    const board = copyBoard(puzzle.solution);
    const cell = puzzle.givens.findIndex((pair) => pair.includes(0));
    board[cell][puzzle.givens[cell].indexOf(0)] = 0;
    return { key, level, board, history: [], ms: 123000, won: false, hints: 0 };
  });
  const context = await page.context().browser().newContext({
    timezoneId: "UTC",
    storageState: { cookies: [], origins: [{ origin, localStorage: [
      { name: `potu.v1.game.${sunday.key}`, value: JSON.stringify(sunday) },
      { name: "potu.v1.activeGame", value: "null" },
    ] }] },
  });
  try {
    const tab = await context.newPage();
    const button = (name) => tab.getByRole("button", { name, exact: true });
    const previousDay = tab.getByRole("button", { name: /^Fortsæt søndag/ });
    await tab.clock.install({ time: "2026-12-13T23:59:00Z" });
    await tab.goto(appUrl);
    await button("Fortsæt").waitFor();
    await tab.clock.fastForward(61000);
    await button("Start").waitFor({ timeout: 3000 });
    assert(await previousDay.isVisible(), "Sunday must still be reachable when the home screen rolls over to Monday");
    await tab.reload();
    assert(JSON.stringify(await boardOf(tab)) === JSON.stringify(sunday.board),
      "A new Monday visit must reopen Sunday's unfinished board from an older save");
    await button("Menu").click();
    await button("Dagens opgave").click();
    await button("Start").click();
    assert(await tab.getByRole("heading", { name: /mandag/ }).isVisible(), "Monday's new board must open independently");
    await button("Menu").click();
    await button("Dagens opgave").click();
    await previousDay.click({ timeout: 3000 });
    assert(JSON.stringify(await boardOf(tab)) === JSON.stringify(sunday.board), "Resuming Sunday must show its saved moves");
    await button("Hint").click();
    await button("Vis").click();
    await tab.getByRole("dialog").getByRole("button", { name: "Til forsiden" }).click();
    await button("Menu").click();
    await button("Dagens opgave").click();
    assert(!await previousDay.count(), "Solved boards must leave the list of unfinished games");
    results.push("unfinished Sunday after week change: passed");
  } finally { await context.close(); }
  return results;
}
