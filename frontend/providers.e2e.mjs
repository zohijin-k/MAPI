import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";

const base =
  "http://127.0.0.1:" + Number(process.env.MAPI_DEMO_PORT || 18083) + "/";
const catalog = await (await fetch(base + "api/catalog")).json();
assert.equal(catalog.demo, true);
assert.ok(catalog.previews.tago);
const output = "../build/browser/phase3/";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    locale: "ko-KR",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.setDefaultTimeout(7000);
  await page.route("**/*", (route) =>
    route.request().url().startsWith(base) ? route.continue() : route.abort(),
  );
  const click = (role, name) =>
    page.getByRole(role, { name, exact: true }).click();
  async function shot(name) {
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    assert.doesNotMatch(
      await page.locator("body").innerText(),
      /private-|servicekey/i,
    );
    await page.screenshot({ path: output + name + ".png", fullPage: true });
  }
  for (const target of ["tago", "kma"]) {
    await page.goto(base + "#new");
    await page
      .getByLabel("서비스명")
      .fill(target === "tago" ? "주변 정류소 실습" : "초단기실황 실습");
    await page.getByLabel("엔드포인트").selectOption(target);
    assert.equal(await page.getByLabel("numOfRows").inputValue(), "2");
    await click("button", "저장");
    for (const n of target === "tago" ? [1, 2, 4] : [1, 5, 6]) {
      await click("link", "실행 준비");
      await page.getByLabel("pageNo").fill(String(n));
      await page.getByLabel("응답 형식").selectOption(n === 2 ? "xml" : "json");
      await click("button", "요청 전송");
      const panel = page.locator(".provider-panel");
      await panel.waitFor();
      const content = await panel.innerText();
      if (n === 1) assert.match(content, /다음 페이지 있음/);
      if (n === 2) assert.match(content, /다음 페이지 없음/);
      if (n === 4) assert.match(content, /등록되지 않은 인증키/);
      if (n === 5) assert.match(content, /전송 2회/);
      if (n === 6) assert.match(content, /대기 종료 예정/);
      if (n === 2 || n === 4)
        await page.getByText("XML 구조 맵", { exact: true }).waitFor();
      await shot(target + "-" + n);
      if (n === 2 || n === 6) {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.reload();
        await panel.waitFor();
        await shot(target + "-" + n + "-mobile");
        await page.setViewportSize({ width: 1440, height: 960 });
      }
      await click("link", "API 상세");
    }
  }
  assert.deepEqual(errors, []);
  console.log(
    "PASS",
    browser.version(),
    "TAGO JSON/XML, gateway, KMA, retry, 429, 390px & 1440px",
  );
} finally {
  await browser.close();
}
