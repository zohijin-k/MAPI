import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
export const base =
  "http://127.0.0.1:" + Number(process.env.MAPI_DEMO_PORT || 18083) + "/";
export const output = "../build/browser/final";
export async function get(path) {
  const r = await fetch(base + "api/" + path);
  assert.equal(r.status, 200, path);
  return r.json();
}
export async function check(fn, { readonly = false, video = false } = {}) {
  assert.equal(
    (await get("catalog")).demo,
    true,
    "Requires isolated test server",
  );
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "chrome",
  });
  try {
    const viewport = { width: 1440, height: 960 };
    const page = await browser.newPage({
      locale: "ko-KR",
      viewport,
      timezoneId: "Asia/Seoul",
      permissions: ["clipboard-read", "clipboard-write"],
      recordVideo: video ? { dir: output, size: viewport } : undefined,
    });
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.setDefaultTimeout(5000);
    await page.route("**/*", (r) => {
      const url = r.request().url();
      if (!url.startsWith(base) || (readonly && r.request().method() !== "GET"))
        return r.abort();
      const path = new URL(url).pathname;
      if (process.env.PREVIEW_DIST && !path.startsWith("/api/"))
        return r.fulfill({
          path: "dist" + (path === "/" ? "/index.html" : path),
        });
      return r.continue();
    });
    const button = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    const link = (name) =>
      page.getByRole("link", { name, exact: true }).click();
    const shot = async (name) => {
      await page.mouse.move(0, 0);
      await page.waitForTimeout(150);
      await page.screenshot({ path: output + "/" + name + ".png" });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        name,
      );
      assert.doesNotMatch(
        await page.locator("body").innerText(),
        /비밀값|private-|servicekey|학습 가이드|실습 시작|대시보드/i,
      );
    };
    const go = async (hash, selector) => {
      await page.goto(base + "#" + hash);
      await page.locator(selector).first().waitFor();
      await page.waitForTimeout(80);
    };
    await fn({ page, button, link, go, shot });
    assert.deepEqual(errors, []);
    if (video) {
      await page.close();
      await page.video().saveAs(output + "/api-test.webm");
    }
  } finally {
    await browser.close();
  }
}
