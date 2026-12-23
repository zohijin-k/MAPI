import { check, get, base } from "./browser.mjs";
import assert from "node:assert/strict";
await check(
  async ({ page, go, shot, button }) => {
    const station = (await get("apis?size=100")).find(
      (a) => a.target === "stations" && a.name === "지역 기상 관측",
    );
    const logs = (await get("executions/search?size=100&api=" + station.id))
      .items;
    const first = logs.find((r) =>
      r.observation.requestUrl.includes("pageNo=1"),
    );
    const second = logs.find((r) =>
      r.observation.requestUrl.includes("pageNo=2"),
    );
    for (const [width, height] of [
      [1440, 960],
      [1366, 768],
      [1280, 720],
      [1024, 768],
      [768, 1024],
      [390, 844],
      [375, 667],
      [320, 844],
    ]) {
      await page.setViewportSize({ width, height });
      for (const theme of ["light", "dark"]) {
        await go("test", ".workspacePanel");
        if ((await page.locator("html").getAttribute("data-theme")) !== theme) {
          await page.locator(".rail button").click();
          await page
            .getByRole("button", {
              name: theme === "dark" ? "다크 모드" : "라이트 모드",
            })
            .click();
          await page.locator('html[data-theme="' + theme + '"]').waitFor();
        }
        for (const [view, hash, selector] of [
          ["test", "test", ".workspacePanel"],
          ["registered", "library", ".apiName"],
          ["edit", "edit/" + station.id, ".apiDialog"],
          ["request", "execute/" + station.id, ".requestArea"],
          ["records", "history", ".runRow"],
          ["details", "result/" + first.id, ".recordPanel"],
          ["comparison", "compare/" + first.id + "/" + second.id, ".changes"],
        ]) {
          await go(hash, selector);
          const layout = await page.evaluate(() => ({
            width: document.documentElement.scrollWidth - innerWidth,
            height: document.documentElement.scrollHeight - innerHeight,
            broken: [...document.images].some((i) => !i.naturalWidth),
            over: [
              ...document.querySelectorAll(
                ".apiDialog[open],.recordPanel,.apiRow,.runRow,.requestArea,.projectFoot,.apiToolbar,.scroll,.changes",
              ),
            ]
              .filter((el) => el.scrollWidth > el.clientWidth + 2)
              .map((el) => el.className),
          }));
          assert.deepEqual(
            layout,
            { width: 0, height: 0, broken: false, over: [] },
            width + " " + view + " " + JSON.stringify(layout),
          );
          if ([1440, 390, 768].includes(width))
            await shot(view + "-" + width + "-" + theme);
        }
      }
      console.log("PASS " + width + "x" + height + " 7 screens in both themes");
    }
    await page.route("**/api/apis/*/executions*", (r) =>
      r.fulfill({
        status: 500,
        json: {
          code: "EXECUTION_SAVE_FAILED",
          message: "synthetic-internal-detail",
        },
      }),
    );
    await go("execute/" + station.id, ".requestArea");
    await button("요청 전송");
    const alert = await page.getByRole("alert").innerText();
    assert.match(alert, /이력 저장/);
    assert.doesNotMatch(alert, /synthetic-internal/);
    await page.route("**/api/catalog", async (r) => {
      await page.waitForTimeout(400);
      await r.continue();
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("status").waitFor();
    await page.locator(".requestArea").waitFor();
    for (const route of ["guide", "dashboard"]) {
      await page.goto(base + "#" + route);
      await page.locator(".boardPage").waitFor();
    }
    console.log(
      "PASS synthetic save fault, delayed catalog, retired pages unavailable",
    );
  },
  { readonly: true },
);
