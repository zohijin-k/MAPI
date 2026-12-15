import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const base = "http://127.0.0.1:18083/";
const read = async (path) => (await fetch(base + "api/" + path)).json();
assert.equal((await read("catalog")).demo, true);
const out = "../build/browser/acceptance/";
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ locale: "ko-KR" });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (r) =>
    r.request().url().startsWith(base) ? r.continue() : r.abort(),
  );
  const apis = await read("apis?size=100");
  const station = apis.find((a) => a.target === "stations");
  const runs = await read("apis/" + station.id + "/executions");
  const [second, first] = runs;
  const provider = (await read("executions?size=100")).find(
    (r) => r.observation.report?.code === "30",
  );
  const screens = [
    ["dashboard", ".metrics"],
    ["library", "table.library"],
    ["new", "input[name=name]"],
    ["edit/" + station.id, "input[name=name]"],
    ["api/" + station.id, "table.runs"],
    ["execute/" + station.id, "form button"],
    ["result/" + second.id, ".tree"],
    ["history", "table.runs"],
    ["compare/" + first.id + "/" + second.id, "table.changes"],
    ["guide", ".guide"],
    ["result/" + provider.id, ".provider-panel", "business"],
    ["result/99999999", "[role=alert]", "missing"],
  ];
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({
      width,
      height: width === 1440 ? 960 : width === 768 ? 1024 : 844,
    });
    for (const [route, selector, alias] of screens) {
      await page.goto(base + "?width=" + width + "#" + route);
      await page.reload();
      await page.locator(selector).first().waitFor();
      await page.evaluate(() => document.fonts.ready);
      const report = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - innerWidth,
        scroll: [
          ...document.querySelectorAll(
            ".tree,.scroll,.top,.provider-panel,.summary,.stack,.guide,.title,.node,.changes,.metrics,.chart-tools,.actions,.tabs",
          ),
        ]
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => [el.className, el.scrollWidth - el.clientWidth]),
        broken: [...document.images].filter((i) => !i.naturalWidth).length,
      }));
      assert.deepEqual(
        report.scroll,
        [],
        width + " " + route + " internal overflow",
      );
      assert.equal(report.overflow, 0, route);
      assert.equal(report.broken, 0);
      const name = alias || route.split("/")[0];
      await page.screenshot({
        path: out + width + "-" + name + ".png",
        fullPage: true,
      });
      if (name === "compare") {
        const before = await page
          .locator(".changes .ADDED")
          .locator("../..")
          .innerText();
        await page.getByText("순서 바꾸기", { exact: true }).click();
        await page
          .locator(".diff th a")
          .first()
          .and(page.locator(`[href="#result/${second.id}"]`))
          .waitFor();
        const after = await page
          .locator(".changes .REMOVED")
          .locator("../..")
          .innerText();
        assert.equal(before.split('"').at(-2), after.split('"').at(-2));
      }
    }
    console.log("PASS", width, screens.length, "views + reverse order");
  }
  // Fault injection in Chrome only. No request reaches the execution endpoint.
  await page.route("**/api/apis/*/executions", (r) =>
    r.fulfill({
      status: 500,
      json: {
        code: "EXECUTION_SAVE_FAILED",
        message: "synthetic-internal-detail",
      },
    }),
  );
  await page.goto(base + "#execute/" + station.id);
  await page.getByRole("button", { name: "요청 전송" }).click();
  const alert = await page.getByRole("alert").innerText();
  assert.match(alert, /이력 저장/);
  assert.doesNotMatch(alert, /synthetic-internal/);
  await page.route("**/api/catalog", async (r) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await r.continue();
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("status").waitFor();
  await page.locator("form button").waitFor();
  assert.deepEqual(errors, []);
  console.log("PASS synthetic save fault & delayed catalog");
} finally {
  await browser.close();
}
