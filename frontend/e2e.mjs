import { check, get } from "./browser.mjs";
import assert from "node:assert/strict";
await check(
  async ({ page, go, shot, button, link }) => {
    async function inspectTemperature() {
      const field = page.getByText("temperature", { exact: true });
      await page.locator(".node").first().waitFor();
      for (let i = 0; i < 12 && !(await field.count()); i++)
        await page.locator(".tree-foot").getByText("다음").click();
      await field.click();
      await page
        .locator(".inspector")
        .getByText("temperature", { exact: false })
        .waitFor();
    }
    const before = await get("dashboard");
    const title = "관측소별 기상 정보";
    await go("test", ".workspacePanel");
    assert.deepEqual(await page.locator(".statusTabs a").allTextContents(), [
      "테스트",
      "등록 API",
      "테스트 기록",
    ]);
    await link("등록 API");
    await link("API 등록");
    await page.getByLabel("API 이름").fill(title);
    const endpoint = page.getByLabel("엔드포인트", { exact: true });
    await endpoint.selectOption("ok");
    assert.equal(await page.locator(".queryFields").count(), 0);
    await endpoint.selectOption("stations");
    const number = page.getByLabel("pageNo", { exact: true });
    await number.fill("0");
    assert.equal(await number.evaluate((e) => e.validity.rangeUnderflow), true);
    await number.fill("1");
    await shot("register");
    await button("저장");
    await page.waitForURL("**/#library");
    const row = page.locator(".apiRow").filter({ hasText: title });
    await row.waitFor();
    const id = Number(
      (await row.locator(".apiName").getAttribute("href")).split("/")[1],
    );
    await page.reload();
    await page.getByLabel("API 검색").fill(title);
    assert.equal(await page.locator(".apiName").count(), 1);
    await link("모니터");
    await page.locator(".boardPage").waitFor();
    await link("API 테스트");
    assert.equal(await page.getByLabel("API 검색").inputValue(), title);
    await page.getByLabel("API 검색").fill("해당 항목 없음");
    await button("검색어 지우기");
    assert.equal(await page.getByLabel("API 검색").inputValue(), "");
    await page.getByLabel("API 검색").fill(title);
    await button(title + " 관리");
    await link("수정");
    await page.getByLabel("설명 (선택)").fill("관측값 조회");
    await button("저장");
    await page.waitForURL("**/#library");
    await row.waitFor();
    assert.equal((await get("apis/" + id)).description, "관측값 조회");
    await row.getByText("테스트", { exact: true }).click();
    for (const n of [1, 2]) {
      await number.fill(String(n));
      await button("요청 전송");
      await page.locator(".codeView").waitFor();
      await button("복사");
      await page.getByText("복사됨", { exact: true }).waitFor();
      const payload = JSON.parse(
        await page.evaluate(() => navigator.clipboard.readText()),
      );
      assert.equal(payload.response.body.pageNo, n);
      await shot("workspace");
      await button("헤더");
      await page.getByText("Content-Type", { exact: true }).waitFor();
      await shot("headers");
      await page.locator(".responseStatus").waitFor();
      await button("구조");
      await inspectTemperature();
      await shot("structure");
    }
    await link("테스트 기록");
    const boxes = page.locator(".runRow input");
    await boxes.first().check();
    assert.ok(await boxes.nth(2).isDisabled());
    await boxes.nth(1).check();
    await button("비교 2 / 2");
    for (const label of ["타입 변경", "미관찰", "추가"])
      await page.getByText(label, { exact: true }).first().waitFor();
    await shot("comparison");
    await buttonOrLinkReverse();
    async function buttonOrLinkReverse() {
      const old = page.url().split("/").slice(-2);
      await link("순서 바꾸기");
      await page.waitForURL("**/#compare/" + old[1] + "/" + old[0]);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.locator(".diff").waitFor();
    await shot("mobile-comparison");
    await go("execute/" + id, ".requestArea");
    await button("요청 전송");
    await page.locator(".responseStatus").waitFor();
    await button("구조");
    await inspectTemperature();
    await shot("mobile-structure");
    for (const [target, error] of [
      ["slow", "TIMEOUT"],
      ["large", "BODY_TOO_LARGE"],
    ]) {
      await go("edit/" + id, ".apiDialog");
      await endpoint.selectOption(target);
      await button("저장");
      await page.waitForURL("**/#library");
      await row.waitFor();
      await row.getByText("테스트", { exact: true }).click();
      await button("요청 전송");
      if (target === "slow") {
        await page.getByText("응답 대기 중…").waitFor();
        assert.ok(
          await page.getByRole("button", { name: "전송 중…" }).isDisabled(),
        );
      }
      await page.getByText(error, { exact: true }).waitFor();
      await shot(target);
    }
    await link("등록 API");
    await button(title + " 관리");
    await button("삭제");
    await page.getByRole("dialog").getByText("삭제", { exact: true }).click();
    await row.waitFor({ state: "detached" });
    const after = await get("dashboard");
    assert.equal(after.calls, before.calls + 5);
    assert.equal(after.succeeded, before.succeeded + 3);
    assert.equal(after.registered, before.registered);
    const [archived] = await get("executions");
    assert.equal(archived.apiId, id);
    await go("result/" + archived.id, ".recordPanel");
    await page.getByText("삭제된 API").waitFor();
    assert.equal(await page.getByText("다시 테스트").count(), 0);
    console.log(
      "PASS API CRUD, reload, supported parameters, POST execution, protected copy, headers, structure, comparison, timeout, partial response, archive",
    );
  },
  { video: process.argv.includes("--record") },
);
