import { check, get } from "./browser.mjs";
import assert from "node:assert/strict";
await check(
  async ({ page, go, shot }) => {
    const api = (await get("apis?size=100")).find(
      (a) => a.target === "stations" && a.name === "지역 기상 관측",
    );
    for (const width of [1280, 768, 390, 375, 320]) {
      await page.setViewportSize({ width, height: width < 500 ? 740 : 880 });
      for (const [hash, selector] of [
        ["execute/" + api.id, ".requestArea"],
        ["edit/" + api.id, ".apiDialog"],
        ["history", ".testHistory"],
      ]) {
        await go(hash, selector);
        const selects = page.locator(selector + " select");
        for (const el of await selects.all()) {
          const before = await el.inputValue();
          await el.click();
          await page.keyboard.press("ArrowDown");
          await page.keyboard.press("Escape");
          assert.equal(await el.inputValue(), before);
          assert.ok(
            await el.evaluate(
              (el) => el.getBoundingClientRect().right <= innerWidth + 1,
            ),
          );
        }
      }
      await go("library", ".apiName");
      const menu = page.locator(".apiMenu:popover-open");
      await page.locator(".apiRow button[popovertarget]").first().click();
      await menu.waitFor();
      assert.ok(
        await menu.evaluate((el) => {
          const b = el.getBoundingClientRect();
          return (
            b.left >= 0 &&
            b.top >= 0 &&
            b.right <= innerWidth &&
            b.bottom <= innerHeight
          );
        }),
      );
      await shot("actions-" + width);
      await page.mouse.click(1, 1);
      assert.equal(await menu.count(), 0);
      console.log(
        "PASS " +
          width +
          " endpoint, API load, format, history filters, menu and keyboard dismissal",
      );
    }
  },
  { readonly: true },
);
