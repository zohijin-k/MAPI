import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";

const base =
  "http://127.0.0.1:" + Number(process.env.MAPI_DEMO_PORT || 18083) + "/";
const dir = "../build/browser/dropdowns";
await mkdir(dir, { recursive: true });
assert.equal((await (await fetch(base + "api/catalog")).json()).demo, true);
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ locale: "ko-KR" });
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) =>
    route.request().method() === "GET" && route.request().url().startsWith(base)
      ? route.continue()
      : route.abort(),
  );
  const shot = (width, view) =>
    page.screenshot({ path: dir + "/" + width + "-" + view + ".png" });
  const recent = page.getByRole("button", { name: "최근 등록 API" });
  const menu = page.locator("#recent-apis");
  const sizes = [
    [1280, 720],
    [768, 1024],
    [390, 844],
    [375, 667],
    [320, 844],
  ];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    for (const [route, names] of [
      ["dashboard", ["조회 기간", "API 필터", "최근 호출 범위"]],
      ["new/kma", ["요청 방식", "엔드포인트", "응답 형식"]],
      ["history", ["정렬"]],
    ]) {
      await page.goto(base + "?width=" + width + "#" + route);
      for (const label of names) {
        const field = page.getByLabel(label);
        const before = await field.inputValue();
        await field.click();
        await page.locator("select:open").waitFor();
        const fit = await field.evaluate((el) => {
          const current = el.selectedOptions[0].getBoundingClientRect();
          return (
            getComputedStyle(el).textAlign === "center" &&
            getComputedStyle(el.selectedOptions[0]).textAlign === "center" &&
            getComputedStyle(el.selectedOptions[0]).justifyContent ===
              "center" &&
            current.width > 0 &&
            current.top >= 0 &&
            current.bottom <= innerHeight &&
            [...el.options].every((option) => {
              const item = option.getBoundingClientRect();
              return item.left >= 0 && item.right <= innerWidth;
            }) &&
            document.documentElement.scrollHeight <= innerHeight &&
            document.documentElement.scrollWidth <= innerWidth
          );
        });
        assert.ok(fit, width + " " + label);
        if (label === "엔드포인트" || label === "API 필터")
          await shot(width, label === "엔드포인트" ? "target" : "api");
        await page.keyboard.press("Escape");
        assert.equal(await field.inputValue(), before);
        await page.locator("select:open").waitFor({ state: "hidden" });
      }
      if (route === "dashboard") {
        await recent.press("ArrowDown");
        await menu.waitFor();
        const links = menu.locator("a");
        assert.equal(
          await links.first().evaluate((a) => getComputedStyle(a).textAlign),
          "center",
        );
        assert.ok(await links.first().evaluate((el) => el.matches(":focus")));
        await page.keyboard.press("End");
        assert.ok(await links.last().evaluate((el) => el.matches(":focus")));
        await page.keyboard.press("Escape");
        await menu.waitFor({ state: "hidden" });
        await recent.click();
        await menu.waitFor();
        await page.mouse.click(3, height - 4);
        await menu.waitFor({ state: "hidden" });
        await recent.click();
        const first = await links.first().getAttribute("href");
        await links.first().click();
        await page.waitForURL((url) => url.hash === first);
        await page.locator(".api-info").waitFor();
      }
      if (route === "new/kma") {
        const target = page.getByLabel("엔드포인트");
        await target.click();
        await page.keyboard.press("ArrowUp");
        await page.keyboard.press("Enter");
        assert.equal(await target.inputValue(), "tago");
        const format = page.getByLabel("응답 형식");
        await format.click();
        await page.keyboard.press("End");
        await page.keyboard.press("Enter");
        assert.equal(await format.inputValue(), "xml");
      }
    }
    console.log(
      "PASS",
      width + "x" + height,
      "7 select popups + recent API, keyboard, Escape, outside click, navigation",
    );
  }
  const longName = "관측소".repeat(32);
  await page.route("**/api/executions?*", async (route) => {
    const response = await route.fetch();
    const runs = await response.json();
    for (const r of runs) r.observation.apiName = longName;
    await route.fulfill({ response, json: runs });
  });
  await page.goto(base + "?long#dashboard");
  const api = page.getByLabel("API 필터");
  await api.selectOption({ index: 1 });
  await api.click();
  await page.locator("select:open").waitFor();
  assert.ok(
    await api.evaluate((el) => {
      const selected = el.selectedOptions[0],
        box = selected.getBoundingClientRect();
      return (
        selected.text.includes("관측소".repeat(32)) &&
        selected.scrollWidth <= selected.clientWidth + 1 &&
        box.left >= 0 &&
        box.right <= innerWidth &&
        document.documentElement.scrollWidth <= innerWidth &&
        document.documentElement.scrollHeight <= innerHeight
      );
    }),
  );
  await shot(320, "long");
  await page.keyboard.press("Escape");
  await shot(320, "long-closed");
  console.log("PASS long API label");
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
