import { chromium } from "playwright";
import { base as demo } from "./browser.mjs";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const dir = "../build/browser/v2.1";
await mkdir(dir, { recursive: true });
const liveOnly = process.argv.includes("--live");
const record = process.argv.includes("--record");
const live = "http://127.0.0.1:8083/";
if (
  process.argv
    .slice(2)
    .some((x) => !["--mock", "--live", "--record"].includes(x)) ||
  (liveOnly && process.argv.length !== 3) ||
  (!liveOnly && demo === live)
)
  throw new Error(
    "Use an isolated demo port. --live is a separate, read-only capture.",
  );
let n = 0;
const mock = createServer((req, res) => {
  assert.equal(req.method, "GET");
  assert.ok(!req.headers.authorization && !req.headers.cookie);
  const fail = req.url === "/error";
  res.writeHead(fail ? 503 : 200, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify(
      fail
        ? { error: "temporary" }
        : ++n === 1
          ? { status: "ok", version: 1, count: 4 }
          : { status: "ok", version: "2", items: [] },
    ),
  );
});
const browser = await chromium.launch({ channel: "chrome" });
const errors = [];
const setup = async (page, base) => {
  page.setDefaultTimeout(6000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (r) =>
    r.request().url().startsWith(base) &&
    (!liveOnly || r.request().method() === "GET")
      ? r.continue()
      : r.abort(),
  );
};
async function shot(page, name, save = true) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(160);
  const excess = await page.evaluate(
    () => document.documentElement.scrollWidth - innerWidth,
  );
  if (save)
    await page.screenshot({
      path: dir + "/" + name + ".png",
      fullPage: page.viewportSize().width > 900,
    });
  assert.equal(excess, 0, name);
}
async function checkHistoryPage(page) {
  const rows = page.locator(".runRow a");
  const ids = () => rows.evaluateAll((links) => links.map((link) => link.hash));
  const first = await ids();
  const filters = page.locator(".filterToggle");
  assert.match(
    await page.locator(".periodChoice").textContent(),
    /최근 24시간/,
  );
  assert.match(
    await page.locator(".historyListHead span").innerText(),
    /결과 [\d,]+건/,
  );
  assert.equal(
    await page.locator(".historyListHead select").inputValue(),
    "false",
  );
  assert.equal(await page.locator(".opFilters").isVisible(), false);
  const fits = await page.evaluate(() => {
    const controls = [
      ...document.querySelectorAll(
        ".historyTools > :is(button,.resultChoices),.projectChoice select",
      ),
    ];
    const last = document
      .querySelector(".runRow:last-child")
      .getBoundingClientRect();
    const pager = document
      .querySelector(".historyPages")
      .getBoundingClientRect();
    return (
      controls.length === 4 &&
      controls.every((el) => el.offsetHeight === controls[0].offsetHeight) &&
      last.bottom <= pager.top &&
      pager.bottom <= innerHeight &&
      document.documentElement.scrollHeight <= innerHeight
    );
  });
  assert.ok(fits, "History controls, rows and pager must fit the viewport");
  const pager = page.locator(".historyPages");
  const label = await pager.locator("span").textContent();
  assert.match(label, /^1 \/ \d+$/);
  const pages = Number(label.split("/")[1]);
  assert.ok(pages > 1);
  assert.ok(
    await pager.getByRole("button", { name: "이전 페이지" }).isDisabled(),
  );
  await page.getByRole("button", { name: "기록 비교" }).click();
  const checkbox = page.locator(".runRow input").first();
  await checkbox.check();
  await pager.getByRole("button", { name: "다음" }).click();
  await pager.getByText("2 / " + pages, { exact: true }).waitFor();
  await rows.first().waitFor();
  assert.ok((await ids()).every((id) => !first.includes(id)));
  await pager.getByRole("button", { name: "이전" }).click();
  await pager.getByText("1 / " + pages, { exact: true }).waitFor();
  await rows.first().waitFor();
  assert.deepEqual(await ids(), first);
  assert.ok(await checkbox.isChecked());
  await checkbox.uncheck();
  await page.getByRole("button", { name: "비교 취소" }).click();
  await filters.click();
  const panel = page.locator(".opFilters");
  await panel.waitFor();
  assert.deepEqual(await ids(), first);
  assert.ok(
    await panel.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return (
        box.left >= 0 &&
        box.top >= 0 &&
        box.right <= innerWidth + 1 &&
        box.bottom <= innerHeight + 1
      );
    }),
  );
}
async function liveScreens() {
  const page = await browser.newPage({ locale: "ko-KR" });
  await setup(page, live);
  const d = await (await fetch(live + "api/monitor")).json();
  const step = d.services.find((s) => s.project.name === "StepNav");
  const json = step.endpoints.find((e) => e.kind === "JSON");
  const local = d.services.find((s) => s.project.name === "MAPI");
  const health = local.endpoints.find((e) => e.kind === "HEALTH");
  const projectCount = new Set(d.services.map((s) => s.project.projectId)).size;
  const targets = d.services.flatMap((s) => s.endpoints);
  const scheduled = d.services.flatMap((s) =>
    s.endpoints.filter(
      (e) => s.state === "ACTIVE" && s.automatic && e.verified && e.minutes,
    ),
  );
  // Exercise the error view without requiring a production outage or a saved failure.
  const fixtureId = 999999999;
  await page.route(live + "api/monitor/history/" + fixtureId, (route) =>
    route.fulfill({
      json: {
        run: {
          ...health.latest,
          id: fixtureId,
          endpoint: health.id,
          status: null,
          failure: "TIMEOUT",
          ms: 3000,
          bytes: 0,
          complete: false,
          nextDue: null,
        },
        shape: null,
      },
    }),
  );
  const web = step.endpoints.find((e) => e.kind === "WEB");
  const aqua = d.services.find((s) => s.project.name === "Aquadex");
  await page.goto(live + "#overview");
  await page.locator(".trafficBoard").waitFor();
  assert.deepEqual(
    await page
      .locator(".rail nav a")
      .evaluateAll((links) => links.map((a) => a.getAttribute("aria-label"))),
    ["모니터", "프로젝트 관리", "API 테스트"],
  );
  const tabs = page.getByRole("navigation", { name: "모니터 보기" });
  await tabs.getByRole("link", { name: "관측 기록" }).click();
  await page.locator(".runRow").first().waitFor();
  const kinds = page.getByRole("group", { name: "관측 기록 유형" });
  const panel = page.getByRole("dialog", { name: "관측 상세" });
  await kinds.getByText("웹 접근").click();
  const rows = page.locator(".runRow a");
  await rows.first().click();
  await panel.waitFor();
  assert.equal(await panel.getByText("응답 구조").count(), 0);
  const second = rows.nth(1);
  const nextTitle = await second.locator("b").innerText();
  await second.click();
  assert.equal(await panel.locator("h2").innerText(), nextTitle);
  assert.equal(await second.getAttribute("aria-current"), "true");
  assert.ok(
    await panel.evaluate(
      (el) =>
        el.getBoundingClientRect().left >=
        document.querySelector(".runRow").getBoundingClientRect().right,
    ),
  );
  await page.keyboard.press("Escape");
  await kinds.getByText("공개 데이터").click();
  await rows.first().click();
  await panel.getByText("응답 구조", { exact: true }).click();
  await panel.locator(".treegrid").waitFor();
  await panel.getByText("변경 사항").click();
  await panel.locator(".opList,.opEmpty").first().waitFor();
  await panel.getByRole("button", { name: "관측 상세 닫기" }).click();
  assert.equal(
    await kinds.getByText("공개 데이터").getAttribute("aria-pressed"),
    "true",
  );
  await tabs.getByRole("link", { name: "현재 상태" }).click();
  await page.locator(".trafficBoard").waitFor();
  assert.ok(
    (await page.locator(".boardControl").innerText()).includes(
      targets.length > scheduled.length
        ? "수동 점검"
        : `프로젝트 ${projectCount}개`,
    ),
  );
  await page
    .getByRole("button", { name: `자동 관측 ${scheduled.length}개` })
    .click();
  const schedule = page.locator(".scheduleList a");
  assert.equal(await schedule.count(), scheduled.length);
  for (const [kind, label] of [
    ["WEB", "웹 접근"],
    ["JSON", "공개 데이터"],
    ["HEALTH", "상태 API"],
  ]) {
    assert.equal(
      await schedule.filter({ hasText: label }).count(),
      scheduled.filter((e) => e.kind === kind).length,
    );
  }
  assert.equal(await schedule.filter({ hasText: "EAAI" }).count(), 1);
  const localHealth = schedule
    .filter({ hasText: local.project.name })
    .filter({ hasText: "상태 API" });
  assert.match(await localHealth.innerText(), /15분/);
  await localHealth.click();
  await page.waitForURL(live + "#service/" + local.id);
  await page.goto(live + "#overview");
  await page.locator(".trafficBoard").waitFor();
  await page
    .locator(".trafficTabs button")
    .filter({ hasText: "웹 접근" })
    .click();
  assert.equal(
    await page.locator(".traffic").count(),
    new Set(
      d.services
        .filter((s) =>
          s.endpoints.some((e) => scheduled.includes(e) && e.kind === "WEB"),
        )
        .map((s) => s.project.projectId),
    ).size,
  );
  for (const name of ["Aquadex", "StepNav", "Simbly"])
    assert.doesNotMatch(
      await page.locator(".traffic").filter({ hasText: name }).innerText(),
      /API|Preview/,
    );
  await page
    .locator(".trafficTabs button")
    .filter({ hasText: "상태 API" })
    .click();
  assert.equal(
    await page.locator(".traffic").count(),
    new Set(
      d.services
        .filter((s) =>
          s.endpoints.some((e) => scheduled.includes(e) && e.kind === "HEALTH"),
        )
        .map((s) => s.project.projectId),
    ).size,
  );
  assert.doesNotMatch(
    await page.locator(".trafficGrid").innerText(),
    /Aquadex|StepNav|Simbly/,
  );
  await page
    .locator(".trafficTabs button")
    .filter({ hasText: "공개 데이터" })
    .click();
  assert.deepEqual(
    (await page.locator(".traffic strong").allTextContents()).sort(),
    ["Simbly", "StepNav"],
  );
  await page.goto(live + "#service/" + aqua.id);
  await page.locator(".opEndpoint").first().waitFor();
  assert.doesNotMatch(
    await page.locator("main").innerText(),
    /API Endpoints|Preview/,
  );
  await page.goto(live + "#observations");
  const toggle = page.locator(".filterToggle");
  await toggle.click();
  await page.locator(".opFilters").waitFor();
  assert.doesNotMatch(
    await page.getByLabel("실행 환경").textContent(),
    /Preview/,
  );
  await page.getByLabel("실행 환경").selectOption("Local");
  await page.getByLabel("관측 유형").selectOption("HEALTH");
  await page.keyboard.press("Escape");
  await page.locator(".runRow").first().waitFor();
  assert.match(await toggle.textContent(), /필터\s*2/);
  assert.equal(await page.locator(".historyChips > div button").count(), 2);
  assert.ok(
    (await page.locator(".runSummary p").allTextContents()).every((s) =>
      s.includes("상태 API"),
    ),
  );
  await shot(page, "active-filters");
  await page.getByRole("button", { name: "환경 조건 삭제" }).click();
  assert.match(await toggle.textContent(), /필터\s*1/);
  await page.getByText("모두 지우기").click();
  assert.equal(await page.locator(".historyChips").count(), 0);
  await page.locator(".periodChoice").click();
  await page.getByLabel("시작일").fill("2000-01-01");
  await page.getByLabel("종료일").fill("2000-01-02");
  await page.keyboard.press("Escape");
  await page.getByText("결과 0건").waitFor();
  await page.getByRole("button", { name: "날짜 조건 삭제" }).click();
  await page.locator(".periodChoice").click();
  await page.getByRole("button", { name: "최근 24시간", exact: true }).click();
  await page.getByLabel("정렬").selectOption("true");
  await page.locator(".runRow").first().waitFor();
  const times = await page.locator(".runRow time").allTextContents();
  assert.deepEqual(times, [...times].sort());
  await page.getByLabel("정렬").selectOption("false");
  await page
    .getByLabel("프로젝트", { exact: true })
    .selectOption(String(step.project.projectId));
  await toggle.click();
  await page.getByLabel("관측 유형").selectOption("Deployment");
  await page.getByLabel("실행 환경").selectOption("Production");
  await page.getByLabel("엔드포인트").selectOption(String(web.id));
  assert.equal(
    await page.getByLabel("엔드포인트").getAttribute("title"),
    step.project.origin + web.path,
  );
  await page.locator(".runRow").first().waitFor();
  assert.doesNotMatch(
    (await rows.allInnerTexts()).join("\n"),
    /공개 데이터|상태 API|Preview/,
  );
  await page.goto(live + "#observation/" + web.latest.id);
  await page.locator(".facts").waitFor();
  assert.doesNotMatch(
    await page.locator("main").innerText(),
    /응답 구조|Java|구조 차이/,
  );
  console.log(
    "PASS active projects, deployment only, no phantom Preview, combined filters, HTML access only",
  );
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(live + "#services");
  await page.locator(".projectFoot .pager").waitFor();
  const names = () => page.locator(".projectName strong").allTextContents();
  const firstPage = await names();
  await page.getByRole("button", { name: "다음 페이지" }).click();
  assert.equal(new Set([...firstPage, ...(await names())]).size, projectCount);
  await page.getByRole("button", { name: "이전 페이지" }).click();
  assert.deepEqual(await names(), firstPage);
  await page.setViewportSize({ width: 1440, height: 960 });
  await page
    .getByText(`프로젝트 ${projectCount}개 · 관측 대상 ${targets.length}개`)
    .waitFor();
  const cards = page.locator(".serviceCard");
  await cards.nth(projectCount - 1).waitFor();
  assert.equal(
    await cards.filter({ hasText: "EAAI" }).locator(".autoCount").innerText(),
    "1 / 2개",
  );
  assert.deepEqual(
    await cards
      .filter({ hasText: "Aquadex" })
      .locator(".kindLabel")
      .allInnerTexts(),
    ["웹 접근"],
  );
  await cards.filter({ hasText: "EAAI" }).getByTitle("EAAI 설정").click();
  await page.getByText("수동 전용", { exact: true }).waitFor();
  assert.equal(await page.getByRole("switch").count(), 1);
  console.log(
    "PASS project totals, paging, single deployment, manual-only health policy",
  );
  let count = 0;
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width === 1440 ? 960 : 844 });
    for (const theme of ["light", "dark"]) {
      await page.goto(live + "#overview");
      await page.locator(".trafficBoard").waitFor();
      if ((await page.locator("html").getAttribute("data-theme")) !== theme) {
        await page.locator(".rail button").click();
        await page
          .getByRole("button", {
            name: theme === "dark" ? "다크 모드" : "라이트 모드",
          })
          .click();
        await page.locator('html[data-theme="' + theme + '"]').waitFor();
      }
      let overviewHeader;
      for (const [hash, sel, title] of [
        ["overview", ".trafficBoard", "overview"],
        ["services", ".serviceCard", "services"],
        ["register", ".opForm", "register"],
        ["service/" + step.id, ".opEndpoint", "detail"],
        ["service/" + local.id, ".opEndpoint", "combined"],
        ["service/" + aqua.id, ".opEndpoint", "deployment-only"],
        ["observation/" + web.latest.id, ".facts", "access"],
        ["observations", ".runRow", "history"],
        ["observation/" + json.latest.id, ".treegrid", "explorer"],
        ["observation/" + fixtureId, ".opError", "failure-fixture"],
        ["test", ".workspacePanel", "api-test"],
      ]) {
        await page.goto(live + "#" + hash);
        await page.locator(sel).first().waitFor();
        await shot(
          page,
          title + "-" + width + "-" + theme,
          width !== 1024 && width !== 320,
        );
        const pinned = await page.locator(".rail").evaluate((rail) => {
          const links = [...rail.querySelectorAll("nav a")];
          const visible = () =>
            links.every((link) => {
              const r = link.getBoundingClientRect();
              return (
                r.left >= 0 &&
                r.right <= rail.offsetWidth &&
                r.top >= 0 &&
                r.bottom <= innerHeight &&
                link.contains(
                  document.elementFromPoint(r.left + 10, r.top + 10),
                )
              );
            });
          const before = visible();
          window.scrollTo(0, document.documentElement.scrollHeight);
          const after = visible();
          window.scrollTo(0, 0);
          return (
            links.length === 3 &&
            links.every((link) => link.offsetTop === links[0].offsetTop) &&
            links[0].offsetLeft < links[1].offsetLeft &&
            links[1].offsetLeft < links[2].offsetLeft &&
            before &&
            after &&
            rail.getBoundingClientRect().left === 0
          );
        });
        assert.ok(pinned, width + " " + hash + " top navigation");
        if (hash === "services") {
          assert.ok(
            await cards.evaluateAll(
              (rows) =>
                rows.length > 0 &&
                rows.every((row) => {
                  const icon = row.querySelector(
                    '.manageLink[aria-label="설정"] svg',
                  );
                  return (
                    icon?.getBoundingClientRect().width >= 18 &&
                    row.querySelectorAll("svg").length === 1 &&
                    !row.innerText.includes("설정")
                  );
                }),
            ),
          );
          assert.equal(
            await cards
              .locator(".kindLabel")
              .first()
              .evaluate((el) => getComputedStyle(el, "::before").content),
            "none",
          );
          assert.ok(
            await page.evaluate(
              () => document.documentElement.scrollHeight <= innerHeight,
            ),
            "project list fits",
          );
        }
        if (title === "detail") {
          assert.deepEqual(
            await page.locator(".targetTitle h3").allTextContents(),
            ["웹 접근", "공개 데이터"],
          );
          assert.equal(
            await page.getByRole("switch", { checked: true }).count(),
            2,
          );
          await page.getByRole("button", { name: "기본 설정" }).click();
          await page.locator(".originSettings").waitFor();
          if (width === 1440 && theme === "light")
            await shot(page, "settings-1440-light");
          await page
            .getByRole("button", { name: "관측 대상", exact: true })
            .click();
        }
        if (hash === "overview" || hash === "observations") {
          assert.equal(
            await tabs.locator("[aria-current]").innerText(),
            hash === "overview" ? "현재 상태" : "관측 기록",
          );
        }
        if (hash.startsWith("observation")) {
          assert.equal(
            await page.locator(".rail [aria-current]").getAttribute("href"),
            "#overview",
          );
        }
        if (hash === "overview" || hash === "services") {
          assert.equal(
            await page.locator('a[href="#register"]').count(),
            Number(hash === "services"),
          );
          await page.locator(".scheduleToggle").click();
          const panel = page.locator("#schedule:popover-open");
          await panel.waitFor();
          assert.ok(
            await panel.evaluate((el) => {
              const b = el.getBoundingClientRect();
              return (
                b.left >= 0 &&
                b.top >= 0 &&
                b.right <= innerWidth &&
                b.bottom <= innerHeight &&
                [
                  ...el.querySelectorAll(".scheduleList, .scheduleList a"),
                ].every((x) => x.scrollWidth <= x.clientWidth + 1)
              );
            }),
          );
          if (
            hash === "overview" &&
            ((width === 1440 && theme === "light") ||
              (width === 390 && theme === "dark"))
          )
            await shot(page, "schedule-" + width + "-" + theme);
          await page.keyboard.press("Escape");
          assert.equal(await panel.count(), 0);
        }
        if (hash === "observations") {
          assert.ok(
            await kinds.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
          );
          await rows.first().click();
          await panel.waitFor();
          assert.ok(
            await panel.evaluate(
              (el) =>
                el.scrollWidth <= el.clientWidth + 1 &&
                el.getBoundingClientRect().right <= innerWidth + 1,
            ),
          );
          if (
            (width === 1440 && theme === "light") ||
            (width === 390 && theme === "dark")
          )
            await shot(page, "record-panel-" + width + "-" + theme);
          await page.keyboard.press("Escape");
          await panel.waitFor({ state: "hidden" });
          await rows.first().waitFor();
          await checkHistoryPage(page);
          if (width === 1440 && theme === "light")
            await shot(page, "filters-1440-light");
          const field = page.getByLabel("엔드포인트");
          await field.click();
          await page.locator("select:open").waitFor();
          const fits = await field.evaluate((el) =>
            [...el.options].every((option) => {
              const box = option.getBoundingClientRect();
              return (
                box.left >= 0 &&
                box.right <= innerWidth &&
                option.scrollWidth <= option.clientWidth + 1
              );
            }),
          );
          assert.ok(fits, width + " " + theme + " endpoint menu");
          if (width === 390 && theme === "dark")
            await shot(page, "endpoints-390-dark");
          await page.keyboard.press("Escape");
          assert.equal(await field.inputValue(), "");
        }
        if (["overview", "services", "observations", "test"].includes(hash)) {
          assert.equal(await page.locator("main h1").count(), 1);
          assert.equal(
            await page.locator("main h1").innerText(),
            await page
              .locator(".rail [aria-current]")
              .getAttribute("aria-label"),
          );
          const bounds = await page
            .locator(".pageFrame > .opHead")
            .evaluate((el) => {
              const { left, top, width } = el.getBoundingClientRect();
              return { left, top, width };
            });
          if (hash === "overview") overviewHeader = bounds;
          assert.deepEqual(bounds, overviewHeader, hash + " header alignment");
        }
        if (hash === "test") {
          assert.equal(
            await page
              .locator(".rail [aria-current]")
              .getAttribute("aria-label"),
            "API 테스트",
          );
          assert.equal(await page.locator(".opHead .statusTabs a").count(), 3);
          assert.equal(
            await page.locator(".statusTabs [aria-current]").innerText(),
            "테스트",
          );
        }
        count++;
      }
    }
  }
  console.log(
    "Live UI",
    count,
    "viewport checks, stored services",
    d.services.length,
  );
  await page.close();
}
async function localFlow() {
  assert.equal((await (await fetch(demo + "api/catalog")).json()).demo, true);
  const d = await (await fetch(demo + "api/monitor")).json();
  assert.equal(d.services.length, 0, "Use an empty demo");
  assert.ok(d.routes.some((r) => r.origin === "http://127.0.0.1:18191"));
  await new Promise((resolve, reject) =>
    mock.on("error", reject).listen(18191, "127.0.0.1", resolve),
  );
  const viewport = { width: 1366, height: 880 };
  const ctx = await browser.newContext({
    locale: "ko-KR",
    viewport,
    ...(record && { recordVideo: { dir, size: viewport } }),
  });
  const page = await ctx.newPage();
  await setup(page, demo);
  const wait = (ms) => page.waitForTimeout(record ? ms : Math.min(120, ms));
  const click = async (role, name) => {
    await page.getByRole(role, { name, exact: true }).click();
    await wait(650);
  };
  const button = (name) => click("button", name),
    link = (name) => click("link", name);
  await page.goto(demo);
  await page.locator(".opEmpty").waitFor();
  await shot(page, "empty");
  await wait(900);
  await link("프로젝트 관리");
  await link("프로젝트 등록");
  await page.getByLabel("프로젝트명").fill("카탈로그 실습");
  await page.getByLabel("프로젝트 유형").fill("모의 서버");
  await page.locator("[name=route]").selectOption("1");
  await wait(1000);
  await button("등록");
  await button("프로젝트 수정");
  await page.getByLabel("프로젝트명").fill("카탈로그 실습 2");
  await button("저장");
  await page.getByRole("heading", { name: "카탈로그 실습 2" }).waitFor();
  await button("관측 대상");
  for (let i = 0; i < 2; i++) {
    await button("관측 대상 추가");
    await button("경로 추가");
    assert.equal(await page.locator(".opEndpoint").count(), i + 1);
  }
  assert.equal(await page.getByRole("switch").count(), 0);
  await page
    .locator(".opEndpoint")
    .first()
    .getByText("지금 관측", { exact: true })
    .click();
  await page.getByRole("switch").waitFor();
  // The server rejects duplicate observations for two seconds.
  const nextAllowed = Date.now() + 2100;
  await wait(900);
  await link("모니터");
  await page.locator(".traffic[data-state=미확인]").first().waitFor();
  await shot(page, "partial");
  await wait(900);
  await page.locator(".traffic").first().click();
  await link("프로젝트 상세");
  await page.waitForTimeout(Math.max(0, nextAllowed - Date.now()));
  await page
    .locator(".opEndpoint")
    .first()
    .getByText("지금 관측", { exact: true })
    .click();
  await page
    .getByText(/구조 변화/)
    .first()
    .waitFor();
  await page.waitForTimeout(800);
  await page
    .locator(".opEndpoint")
    .last()
    .getByText("지금 관측", { exact: true })
    .click();
  await page.locator(".opError").waitFor();
  await page.waitForTimeout(1200);
  await shot(page, "partial-error");
  await button("수정");
  await page.locator(".opEndpoint").first().getByText("응답 분석").click();
  await page.locator(".treegrid").waitFor();
  await wait(1100);
  await page.getByText("version", { exact: true }).click();
  await page.waitForTimeout(1200);
  await link("이전 성공 응답과 비교");
  await page.getByText("타입 변경").waitFor();
  await shot(page, "comparison");
  await wait(1700);
  await link("모니터");
  await link("관측 기록");
  const success = page
    .locator(".resultChoices")
    .getByRole("button", { name: "성공" });
  await success.click();
  await page.getByText("결과 2건").waitFor();
  assert.equal(await success.getAttribute("aria-pressed"), "true");
  await page.locator(".historyPages").getByText("1 / 1").waitFor();
  assert.equal(await page.locator(".historyPages button:disabled").count(), 2);
  await page
    .locator(".resultChoices")
    .getByRole("button", { name: "실패" })
    .click();
  await page.getByText("결과 1건").waitFor();
  await success.click();
  await page.getByText("결과 2건").waitFor();
  assert.equal(await page.locator(".runRow input").count(), 0);
  await button("기록 비교");
  await page.locator(".runRow input").first().check();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".runRow input").count(), 0);
  await button("기록 비교");
  await page.locator(".runRow input").first().check();
  await page.locator(".runRow input").last().check();
  await wait(900);
  await link("두 실행 비교");
  await page.getByText("미관찰").waitFor();
  await wait(900);
  await link("모니터");
  await button("화면 모드");
  await button("다크 모드");
  await wait(900);
  await page.locator(".traffic").first().click();
  await link("프로젝트 상세");
  await page.getByLabel("자동 주기").selectOption("5");
  await page.getByText(/경로 288.*한도 초과/).waitFor();
  await page.getByLabel("자동 주기").selectOption("60");
  const toggle = page.getByRole("switch", { name: "자동 관측" });
  await toggle.click();
  await page.getByText(/다음 확인/).waitFor();
  assert.equal(await toggle.getAttribute("aria-checked"), "true");
  await button("수정");
  await page.locator('input[name="minutes"]').fill("90");
  await button("저장");
  assert.equal(await page.getByLabel("자동 주기").inputValue(), "90");
  await toggle.click();
  await page.locator("[role=switch][aria-checked=false]").waitFor();
  await toggle.click();
  await page.getByText(/다음 확인/).waitFor();
  await link("프로젝트 관리");
  await button("전체 일시중지");
  await button("자동 관측 1개 중지됨");
  await page.locator(".scheduleList").getByText("일시중지").waitFor();
  assert.equal(await page.locator(".scheduleList time").count(), 0);
  await page.reload();
  await button("전체 재개");
  await button("자동 관측 1개");
  await page.locator(".scheduleList time").waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".serviceCard").click();
  await page.getByText(/다음 확인/).waitFor();
  await button("기본 설정");
  await button("일시중지");
  await page.getByText("자동 관측 · 끔").waitFor();
  await page.getByText("관측 재개").waitFor();
  await wait(1000);
  await button("프로젝트 삭제");
  const dialog = page.getByRole("dialog", { name: "프로젝트 삭제" });
  await dialog.getByText(/기존 관측 기록/).waitFor();
  await shot(page, "delete-confirm-dark");
  await button("취소");
  assert.equal(
    (await (await fetch(demo + "api/monitor")).json()).services.length,
    1,
  );
  await button("화면 모드");
  await button("라이트 모드");
  await button("프로젝트 삭제");
  await shot(page, "delete-confirm");
  await dialog.getByRole("button", { name: "삭제", exact: true }).click();
  await page.waitForURL(demo + "#services");
  await page.reload();
  await page.locator(".opEmpty").waitFor();
  assert.equal(
    (await (await fetch(demo + "api/monitor")).json()).services.length,
    0,
  );
  await link("모니터");
  await link("관측 기록");
  await page
    .locator(".runRow a")
    .first()
    .getByText(/삭제됨/)
    .waitFor();
  assert.equal(await page.locator(".projectChoice option").count(), 1);
  assert.equal(await page.locator(".endpointFilter option").count(), 1);
  await page.locator(".runRow a").first().click();
  await page.locator(".recordPanel").waitFor();
  await page.keyboard.press("Escape");
  console.log(
    "PASS project removal, cancellation, reload, retained observation history and details",
  );
  await link("API 테스트");
  await page.locator(".workspacePanel").waitFor();
  await link("등록 API");
  await page.getByText("등록한 API가 없습니다.").waitFor();
  await link("테스트 기록");
  await page.getByText("조건에 맞는 테스트 기록이 없습니다.").waitFor();
  await link("테스트");
  await wait(1800);
  await ctx.close();
  if (record) await page.video().saveAs(dir + "/MAPI-v2.1.webm");
  console.log(
    "Mock registration, partial success, 503, comparison, pause and API tests PASS",
  );
}
try {
  if (liveOnly) await liveScreens();
  else await localFlow();
  assert.deepEqual(errors, []);
} finally {
  mock.close();
  await browser.close();
}
