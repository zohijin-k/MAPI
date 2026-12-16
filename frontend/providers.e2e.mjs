import { check } from "./browser.mjs";
import assert from "node:assert/strict";
await check(async ({ page, go, shot, button }) => {
  for (const target of ["tago", "kma"]) {
    await go("new", ".apiDialog");
    await page
      .getByLabel("API 이름")
      .fill(target === "tago" ? "주변 정류소 조회" : "초단기실황 조회");
    await page.getByLabel("엔드포인트").selectOption(target);
    await page.getByLabel("numOfRows").fill("2");
    await button("저장");
    await page.locator(".apiDialog").waitFor({ state: "detached" });
    await page.locator(".apiRow .button").first().click();
    for (const n of target === "tago" ? [1, 2, 4] : [1, 5, 6]) {
      await page.getByLabel("pageNo").fill(String(n));
      await page
        .locator('select[name="type"]')
        .selectOption(n === 2 ? "xml" : "json");
      await button("요청 전송");
      await page.locator(".responseStatus").waitFor();
      if (n === 2 || n === 4)
        assert.match(
          await page.locator(".codeView").innerText(),
          /<response>|<OpenAPI_ServiceResponse>/,
        );
      if (n === 2) await shot("xml");
      await button("기관 정보");
      const panel = page.locator(".provider-panel");
      await panel.waitFor();
      const content = await panel.innerText();
      if (n === 1) assert.match(content, /다음 페이지 있음/);
      if (n === 2) assert.match(content, /다음 페이지 없음/);
      if (n === 4) assert.match(content, /등록되지 않은 인증키/);
      if (n === 5) assert.match(content, /전송 2회/);
      if (n === 6) assert.match(content, /대기 종료 예정/);

      await shot(target + "-" + n);
      if (n === 2 || n === 6) {
        await page.setViewportSize({ width: 390, height: 844 });

        await panel.waitFor();
        await shot(target + "-" + n + "-mobile");
        await page.setViewportSize({ width: 1440, height: 960 });
      }
    }
  }
  console.log("PASS TAGO JSON/XML, gateway, KMA, retry, 429, 390px and 1440px");
});
