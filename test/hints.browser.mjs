// Run with Playwright MCP browser_run_code_unsafe's filename argument while
// the local app is open. Each scenario uses an isolated browser context.
async (page) => {
  const fixtures = await page.evaluate(async () => {
    const { copyBoard, createPuzzle, PUZZLE_VERSION } = await import("/puzzle.mjs");
    const { hintChanges, nextHint } = await import("/hints.mjs");
    return ["cell", "pair", "error"].map((kind) => {
      const key = `fri-explanation-browser-${kind}`;
      const level = kind === "pair" ? 3 : 1;
      const puzzle = createPuzzle(key, level);
      const board = copyBoard(puzzle.givens);
      let hint = nextHint(board);
      if (kind === "pair") {
        while (hint && hint.step.reason !== "pair") {
          for (const { i, next } of hintChanges(board, hint)) board[i] = next;
          hint = nextHint(board);
        }
        if (!hint) throw new Error("Pair fixture has no pair deduction");
      }
      let expected = copyBoard(board);
      if (kind === "error") {
        const i = board.findIndex((cell) => !cell[0]);
        board[i][0] = puzzle.solution[i][0] % puzzle.size + 1;
      } else {
        for (const { i, next } of hintChanges(board, hint)) expected[i] = next;
      }
      return { kind, expected, game: {
        key, level, puzzleVersion: PUZZLE_VERSION, board,
        history: [], ms: 0, won: false, hints: 0,
      } };
    });
  });
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const results = [];
  for (const fixture of fixtures) {
    const { game, expected, kind } = fixture;
    const context = await page.context().browser().newContext({
      viewport: kind === "pair" ? { width: 320, height: 740 } : { width: 1200, height: 900 },
      storageState: { cookies: [], origins: [{ origin: new URL(page.url()).origin, localStorage: [
        { name: `potu.v1.game.${game.key}`, value: JSON.stringify(game) },
        { name: "potu.v1.practice", value: JSON.stringify({ key: game.key, level: game.level }) },
        { name: "potu.v1.options", value: JSON.stringify({ theme: kind === "pair" ? "dark" : "light", symbols: true }) },
      ] }] },
    });
    try {
      const testPage = await context.newPage();
      const errors = [];
      testPage.on("pageerror", (error) => errors.push(error.message));
      const button = (name) => testPage.getByRole("button", { name, exact: true });
      const board = () => testPage.locator("[data-cell]").evaluateAll((cells) => cells.map((cell) => [
        Number(cell.children[1].textContent), Number(cell.className.match(/\bc(\d)\b/)[1]),
      ]));
      const sameBoard = async (wanted, message) => assert(JSON.stringify(await board()) === JSON.stringify(wanted), message);
      const resume = async () => {
        await button("Menu").click();
        await button("Frit spil").click();
        await button("Fortsæt dit frie spil").click();
      };
      await testPage.goto(page.url());
      await resume();
      await button("Hint").click();
      await sameBoard(game.board, "Requesting a hint must not fill a cell");
      await button(kind === "error" ? "Ret fejl" : "Vis").click();
      await sameBoard(expected, "Reveal must apply the expected move");
      if (kind !== "error") {
        await button("Forklar hvorfor").click();
        await sameBoard(game.board, "Explanation starts with the board before the reveal");
        assert(await button("Tilbage").isDisabled(), "Back is disabled on the first step");
        await testPage.keyboard.press("1");
        await sameBoard(game.board, "Typing during explanation must not edit the game");
        let steps = 1;
        while (await button("Næste").count()) {
          await button("Næste").click();
          if (++steps > 15) throw new Error("Walkthrough does not finish");
        }
        await sameBoard(expected, "Last explanation step shows the answer");
        await button("Tilbage").click();
        await sameBoard(game.board, "Back hides the answer again");
        await button("Næste").click();
        await button("Forstået").click();
        await sameBoard(expected, "Finishing preserves the revealed answer");
        assert(await button("Hint").evaluate((node) => node === document.activeElement), "Focus returns to Hint");
      } else {
        assert(!await button("Forklar hvorfor").count() || !await button("Forklar hvorfor").isVisible(), "Error correction must not offer a deduction");
      }
      await button("Fortryd").click();
      await sameBoard(game.board, "One undo restores the entire reveal, including a pair");
      if (kind !== "error") {
        await button("Hint").click();
        await button("Vis").click();
        await button("Forklar hvorfor").click();
        await testPage.keyboard.press("Escape");
        await sameBoard(expected, "Closing early preserves the actual answer");
        assert(!await testPage.getByRole("dialog").count(), "Escape closes the explanation without pausing");
        await testPage.reload();
        await testPage.locator("#main.game").waitFor();
        await sameBoard(expected, "Reload keeps the reveal, not the walkthrough snapshot");
        await button("Fortryd").click();
        await sameBoard(game.board, "The reveal remains undoable after reload");
        await button("Hint").click();
        await button("Vis").click();
        await button("Forklar hvorfor").click();
        await testPage.keyboard.press("Control+z");
        await sameBoard(game.board, "Undo also works during a walkthrough");
        assert(await button("Hint").evaluate((node) => node === document.activeElement), "Undo returns focus to Hint");
      }
      assert(errors.length === 0, errors.join("\n"));
      assert(await testPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "No horizontal overflow");
      results.push(`${kind}: passed`);
    } finally {
      await context.close();
    }
  }
  return results;
}
