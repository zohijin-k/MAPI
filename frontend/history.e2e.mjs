import { check, get } from "./browser.mjs";
import assert from "node:assert/strict";
await check(
  async ({ page, go, shot, button }) => {
    const apis = await get("apis?size=100"),
      station = apis.find(
        (a) => a.target === "stations" && a.name === "지역 기상 관측",
      );
    const all = await get("executions/search?size=100");
    const executions = all.items.filter((r) => r.apiId === station.id);
    const first = executions.find((r) =>
      r.observation.requestUrl.includes("pageNo=1"),
    );
    const second = executions.find((r) =>
      r.observation.requestUrl.includes("pageNo=2"),
    );
    await go("history", ".runRow");
    const select = (field, value) =>
      page.getByLabel(field, { exact: true }).selectOption(value);
    const rows = page.locator(".runRow:not([inert]) a");
    const count = async (n) =>
      page.getByText("전체 " + n + "건", { exact: true }).waitFor();
    await count(all.total);
    await select("API 필터", String(station.id));
    await count(executions.length);
    await select("결과", "false");
    await count(0);
    await page.getByText("조건에 맞는 테스트 기록이 없습니다.").waitFor();
    await select("결과", "true");
    await select("기간", "custom");
    await page.getByLabel("시작일").fill("2010-01-01");
    await page.getByLabel("종료일").fill("2010-01-01");
    await count(0);
    await select("기간", "0");
    await count(executions.length);
    // While sorting, the current table must stay visible but not actionable.
    const beforeSort = await rows.allTextContents();
    assert.ok(beforeSort.length);
    const gate = Promise.withResolvers();
    await page.route(
      "**/api/executions/search?*",
      async (route) => {
        await gate.promise;
        await route.fallback();
      },
      { times: 1 },
    );
    try {
      await select("정렬", "slow");
      const held = page.locator(
        '.testHistory[aria-busy="true"] .runRow[inert] a',
      );
      await held.first().waitFor();
      assert.deepEqual(await held.allTextContents(), beforeSort);
      assert.equal(await page.locator(".testHistory .pagePending").count(), 0);
    } finally {
      gate.resolve();
    }
    await rows.first().waitFor();
    const ms = await page.locator(".testMs").allTextContents();
    assert.deepEqual(
      ms,
      [...ms].sort((a, b) => parseInt(b) - parseInt(a)),
    );
    await select("정렬", "asc");
    await rows.first().waitFor();
    assert.equal(
      await rows.first().getAttribute("href"),
      "#result/" + executions.at(-1).id,
    );
    await select("API 필터", "");
    await select("결과", "");
    await page.setViewportSize({ width: 390, height: 844 });
    await rows.first().waitFor();
    await page.locator(".runRow input").first().check();
    await page.locator(".apiSelection").waitFor();
    await page.locator(".runRow input:checked").waitFor();
    await count(all.total);
    await button("다음 페이지");
    await page.locator(".pager span").filter({ hasText: /^2 \// }).waitFor();
    await rows.first().waitFor();
    await button("이전 페이지");
    await page.locator(".runRow input:checked").waitFor();
    await button("선택 해제");
    await rows.first().click();
    await page.locator(".recordPanel").waitFor();
    await button("헤더");
    await page.getByText("응답 헤더").waitFor();
    await button("구조");
    await page.locator(".treegrid").waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".recordPanel").waitFor({ state: "detached" });
    await go("compare/" + first.id + "/" + second.id, ".diff");
    await page.getByText("순서 바꾸기").click();
    await page
      .locator('.diff th a[href="#result/' + second.id + '"]')
      .waitFor();
    await go("result/" + second.id, ".recordPanel");
    await page.getByText("다시 테스트").click();
    assert.equal(await page.getByLabel("pageNo").inputValue(), "2");
    await shot("rerun");
    console.log(
      "PASS API, time, status, oldest and slowest, empty range, retained comparison, headers, tree, rerun",
    );
  },
  { readonly: true },
);
