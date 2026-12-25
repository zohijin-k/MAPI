import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { base } from "./browser.mjs";

const browser = await chromium.launch({ channel: "chrome" });
const dir = "../build/browser/report";
await mkdir(dir, { recursive: true });
try {
  const page = await browser.newPage({
    locale: "ko-KR",
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(3500);
  const errors = [],
    periods = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const at = (m) => new Date(Date.now() - m * 60000).toISOString();
  const data = {
    paused: false,
    changes: [],
    routes: [],
    services: [],
    watches: [
      { name: "eaai", state: "OK", events: [] },
      {
        name: "stepnav",
        state: "COOLDOWN",
        events: [{ state: "FAILED", at: Math.floor(Date.now() / 1000) - 600 }],
      },
    ],
  };
  for (const id of [1, 2]) {
    const origin = "https://project" + id + ".example";
    data.routes.push({
      environment: "Production",
      origin,
      kind: "WEB",
      path: "/",
      automatic: true,
      dailyLimit: 50,
    });
    data.services.push({
      id,
      state: "ACTIVE",
      automatic: true,
      project: {
        projectId: id,
        name: "프로젝트 " + id,
        origin,
        environment: "Production",
      },
      endpoints: [
        {
          id,
          kind: "WEB",
          path: "/",
          minutes: 15,
          verified: true,
          used: 2,
          latest: {
            id,
            at: at(id),
            automatic: true,
            status: null,
            failure: "TIMEOUT",
            ms: 1000,
            complete: false,
            attempts: 1,
          },
        },
      ],
    });
  }
  await page.route("**/*", (r) => {
    const url = new URL(r.request().url());
    assert.equal(r.request().method(), "GET");
    if (!url.href.startsWith(base)) return r.abort();
    const p = url.pathname;
    if (p === "/api/monitor") return r.fulfill({ json: data });
    if (p === "/api/monitor/report") {
      const days = Number(url.searchParams.get("days"));
      periods.push(days);
      return r.fulfill({
        json: {
          since: at(1440 * days),
          until: at(0),
          checks: 100,
          passed: days === 1 ? 96 : 99,
          partial: 0,
          incidents: 3,
          asleep: days === 1 ? 2 : 0,
          recovered: 1,
          meanRecoverySeconds: 300,
          recent: [
            {
              id: 1,
              name: "정부24",
              kind: "HEALTH",
              failure: "UNHEALTHY",
              start: at(10),
              end: at(5),
            },
            {
              id: 2,
              name: "가",
              names: ["가", "나", "다", "라"],
              paths: 4,
              kind: "HEALTH",
              failure: "UNHEALTHY",
              start: at(40),
              end: at(20),
            },
            {
              id: 3,
              name: "마",
              names: ["마"],
              paths: 2,
              kind: "WEB",
              failure: "TIMEOUT",
              start: at(60),
              end: null,
            },
          ],
          actions: [
            {
              id: 1,
              name: "정부24",
              firstStatus: 200,
              result: "OK",
              at: at(5),
            },
          ],
        },
      });
    }
    if (p === "/" || /^\/assets\/[\w.-]+$/.test(p))
      return r.fulfill({ path: "dist" + (p === "/" ? "/index.html" : p) });
    return r.abort();
  });
  for (const width of [1280, 375, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(base + "#overview");
    await page.reload();
    await page.locator(".reportToggle").waitFor();
    const setMode = async (name, expected) => {
      await page.getByRole("button", { name: "화면 모드" }).click();
      await page.getByRole("button", { name, exact: true }).click();
      await page.locator('html[data-theme="' + expected + '"]').waitFor();
    };
    if (width === 1280) {
      await page.emulateMedia({ colorScheme: "light" });
      assert.equal(
        await page.locator("html").getAttribute("data-theme"),
        "dark",
      );
      await setMode("시스템 설정", "light");
      await page.emulateMedia({ colorScheme: "dark" });
      await page.locator('html[data-theme="dark"]').waitFor();
      await setMode("라이트 모드", "light");
    }
    if (width === 375) {
      assert.equal(
        await page.locator("html").getAttribute("data-theme"),
        "light",
      );
      await setMode("다크 모드", "dark");
    }
    if (width < 1280) await page.locator('html[data-theme="dark"]').waitFor();
    assert.equal(await page.locator(".rail nav svg").count(), 0);
    if (width < 1280) {
      assert.equal(
        await page
          .locator(".rail")
          .evaluate((el) => getComputedStyle(el).backgroundColor),
        "rgb(16, 16, 17)",
      );
      assert.equal(
        await page.locator('meta[name="theme-color"]').getAttribute("content"),
        "#101011",
      );
    }
    const neutral = await page.locator(".shell").evaluate((shell) => {
      const card = shell.querySelector(".traffic");
      const app = shell.querySelector(".ops");
      const css = getComputedStyle(app);
      return {
        background: getComputedStyle(shell).backgroundImage,
        card: getComputedStyle(card).backgroundColor,
        board: getComputedStyle(shell.querySelector(".trafficBoard"))
          .backgroundColor,
        base: css.backgroundColor,
      };
    });
    assert.equal(neutral.background, "none");
    assert.equal(neutral.board, "rgba(0, 0, 0, 0)");
    assert.equal(
      neutral.card,
      width === 1280 ? "rgb(255, 255, 255)" : "rgb(28, 28, 30)",
    );
    assert.equal(
      neutral.base,
      width === 1280 ? "rgb(245, 245, 247)" : "rgb(16, 16, 17)",
    );
    await page.screenshot({ path: dir + "/" + width + "-home.png" });
    await page.locator(".reportToggle").click();
    const modal = page.getByRole("dialog", { name: "운영 보고서" });
    await modal.getByText("96.00%").waitFor();
    const range = modal.locator(".reportRange");
    assert.equal(
      await modal.evaluate((el) => getComputedStyle(el).backdropFilter),
      "none",
    );
    assert.equal(
      await range.evaluate(
        (el) => getComputedStyle(el, "::before").transitionDuration,
      ),
      "0s",
    );
    assert.equal(
      await range.evaluate((el) => getComputedStyle(el, "::before").transform),
      "none",
    );
    assert.equal(
      await modal.getByText(/여러 프로젝트/).count(),
      width === 1280 ? 1 : 0,
    );
    await modal.getByText(/기관 재점검 · 성공/).waitFor();
    await modal.getByText(/재시작 후에도/).waitFor();
    // Paths that failed for one cause share a line, linked to the first failure.
    const lines = modal.locator("a.reportLine");
    assert.match(await lines.nth(0).innerText(), /정부24 · 상태 API/);
    assert.match(
      await lines.nth(1).innerText(),
      /가 외 3곳[\s\S]*20분 후 복구/,
    );
    assert.equal(await lines.nth(1).getAttribute("href"), "#observation/2");
    assert.match(await lines.nth(2).innerText(), /마 · 경로 2개[\s\S]*미확인/);
    await modal.getByText(/맥 절전으로 끊긴 2건은 장애에서 제외/).waitFor();
    assert.equal(
      await modal.evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
      true,
    );
    await page.screenshot({ path: dir + "/" + width + ".png" });
    await modal.getByRole("button", { name: "최근 7일" }).click();
    await modal.getByText("99.00%").waitFor();
    assert.equal(await modal.getByText(/건은 장애에서 제외/).count(), 0);
    assert.ok(
      await range.evaluate((el) => {
        const style = getComputedStyle(el, "::before");
        return (
          Math.abs(
            new DOMMatrix(style.transform).m41 - parseFloat(style.width),
          ) < 1
        );
      }),
    );
    if (width === 375) {
      assert.equal(
        await page.locator("html").getAttribute("data-theme"),
        "dark",
      );
      const selected = modal.locator("button[aria-pressed=true]");
      assert.equal(
        await selected.evaluate((b) => {
          const style = getComputedStyle(b);
          return style.color !== style.backgroundColor;
        }),
        true,
      );
    }
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "hidden" });
    data.services[1].endpoints[0].latest.automatic = false;
  }
  const rail = page.locator(".rail nav");
  const lens = rail.locator(".lens");
  await rail.locator('a[href="#services"]').click();
  await page.locator(".managePage").waitFor();
  assert.equal(await lens.evaluate((el) => el.getAnimations().length), 0);
  const height = await lens.evaluate((el) => el.offsetHeight);
  assert.ok(height > 30);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await rail.locator('a[href="#overview"]').click();
  await page.locator(".boardPage").waitFor();
  // Interrupt a slide mid-flight. A second input must continue from the
  // rendered capsule and leave all three hit targets in place.
  const slide = await lens.evaluate(async (el) => {
    const group = el.parentElement;
    const positions = () =>
      [...group.querySelectorAll("a")].map(
        (a) => a.getBoundingClientRect().left,
      );
    const before = positions();
    const anim = el.getAnimations()[0];
    if (!anim) throw Error("Missing animated capsule");
    anim.pause();
    anim.currentTime = 157;
    const midway = el.getBoundingClientRect();
    group.querySelector('a[href="#services"]').click();
    for (let i = 0; i < 30 && el.getAnimations()[0] === anim; i++)
      await new Promise(requestAnimationFrame);
    const next = el.getAnimations()[0];
    const from = next.effect.getKeyframes()[0];
    const origin =
      group.getBoundingClientRect().left + new DOMMatrix(from.transform).m41;
    await next.finished;
    const selected = group
      .querySelector("[aria-current]")
      .getBoundingClientRect();
    const end = el.getBoundingClientRect();
    return {
      before,
      after: positions(),
      duration: next.effect.getTiming().duration,
      moved: Math.abs(origin - midway.left),
      resized: Math.abs(parseFloat(from.width) - midway.width),
      miss:
        Math.abs(end.left - selected.left) +
        Math.abs(end.width - selected.width),
    };
  });
  assert.equal(slide.duration, 375);
  assert.deepEqual(slide.before, slide.after);
  assert.ok(
    slide.moved < 1 && slide.resized < 1 && slide.miss < 1,
    JSON.stringify(slide),
  );
  await page.emulateMedia({ contrast: "more" });
  assert.equal(
    await page
      .locator(".rail")
      .evaluate((el) => getComputedStyle(el).backdropFilter),
    "none",
  );
  assert.equal(await lens.evaluate((el) => el.offsetHeight), height);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
  });
  assert.equal(
    await page
      .locator(".rail")
      .evaluate((el) => getComputedStyle(el).backdropFilter),
    "none",
  );
  await cdp.detach();
  assert.deepEqual(errors, []);
  assert.deepEqual(periods, [1, 7, 1, 7, 1, 7]);
  console.log(
    "Report periods, watch alerts, grouped failures, manual exclusion and responsive dialog passed",
  );
} finally {
  await browser.close();
}
