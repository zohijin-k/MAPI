import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { type Api, type Catalog, useData } from "./model";
import { Dashboard } from "./Dashboard";
import { ApiPage, Editor, Library } from "./Library";
import { Comparison, History } from "./History";
import { Explorer } from "./Explorer";
import { Add, Title, Wait } from "./shared";
import wordmark from "./wordmark.svg?no-inline";
import "./style.css";
import "./dashboard.css";
import "./explorer.css";
import "./compact.css";
import "./dropdowns.css";
import "./studio.css";
import { Operations } from "./Operations";
import "./operations.css";
const pages: Record<string, string> = {
  dashboard: "대시보드",
  library: "API 라이브러리",
  api: "API 상세",
  edit: "API 수정",
  new: "API 등록",
  execute: "API 실행",
  history: "호출 이력",
  result: "응답 탐색기",
  compare: "응답 비교",
  guide: "학습 가이드",
};
function Guide({ demo }: { demo: boolean }) {
  const [lesson, selectLesson] = useState(0);
  if (!demo)
    return (
      <>
        <Title title="학습 가이드" sub="저장형 모드" />
        <section className="stack headers">
          <h2>로컬 실습 시작하기</h2>
          <p>
            프로젝트에서 <code>./gradlew demo</code>를 실행한 뒤{" "}
            <a className="link" href="http://127.0.0.1:18083/#guide">
              학습 서버
            </a>
            를 여세요. 실습용 페이지 번호는 모의 서버에서만 사용하세요.
          </p>
        </section>
      </>
    );
  return (
    <>
      <Title
        title="학습 가이드"
        sub="모의 서버에서 세 가지 상황을 직접 확인해 보세요."
      />
      <div className="lesson-picker tabs">
        {["A", "B", "C"].map((key, i) => (
          <button
            key={key}
            aria-pressed={lesson === i}
            onClick={() => selectLesson(i)}
          >
            실습 {key}
          </button>
        ))}
      </div>
      <section className="guide">
        {[
          [
            "구조 변화 찾기",
            "기상 관측 · 구조 변경",
            "1페이지를 실행한 다음 다시 실행에서 2페이지를 요청하세요.",
            "API 상세에서 두 이력을 선택하고 응답 비교를 누르세요.",
            "temperature의 타입과 humidity, windSpeed가 관찰된 페이지를 비교해 보세요.",
          ],
          [
            "200인데 왜 실패했을까?",
            "국토교통부 · 주변 버스정류소",
            "페이지당 2건, JSON으로 4페이지를 요청하세요.",
            "요청 형식과 받은 형식, 기관 결과 코드를 살펴보세요.",
            "저장 201, HTTP 200, XML 인증 오류 30은 각각 어느 단계의 결과일까요?",
          ],
          [
            "실행과 전송 구분하기",
            "기상청 · 초단기실황",
            "5페이지를 실행하고 대시보드에서 해당 API를 고르세요.",
            "그래프의 점을 눌러 503 이후의 재시도와 사용량을 확인하세요.",
            "6페이지에서 429를 받은 뒤 다음 요청이 가능한 시각을 찾아보세요.",
          ],
        ].map(([title, target, first, second, question], i) => (
          <article key={target} className={lesson === i ? "active" : ""}>
            <b className="lesson-id">실습 {["A", "B", "C"][i]}</b>
            <h2>{title}</h2>
            <p>{target}</p>
            <ol>
              <li>{first}</li>
              <li>{second}</li>
            </ol>
            <p className="question">{question}</p>
            <a
              className="button primary"
              href={"#new/" + ["stations", "tago", "kma"][i]}
            >
              실습 시작
            </a>
          </article>
        ))}
      </section>
      <p className="foot">
        학습용 페이지 번호는 모의 서버에서만 동작합니다. 기관 실습의 총 시간에는
        재시도 대기와 분석, 한도 갱신이 포함됩니다.
      </p>
    </>
  );
}
function Screen({
  page,
  id,
  other,
  catalog,
}: {
  page: string;
  id: string;
  other: string;
  catalog: Catalog;
}) {
  switch (page) {
    case "library":
      return <Library catalog={catalog} />;
    case "new":
      return (
        <Editor catalog={catalog} preset={catalog.demo ? id : undefined} />
      );
    case "edit":
    case "execute":
    case "api":
      return <ApiPage page={page} id={id} catalog={catalog} />;
    case "result":
      return <Explorer id={id} catalog={catalog} />;
    case "compare":
      return <Comparison id={id} other={other} />;
    case "history":
      return (
        <>
          <Title
            title="호출 이력"
            sub="같은 API의 실행 두 건을 선택하면 응답 구조와 성능을 비교할 수 있습니다."
          />
          <History />
        </>
      );
    case "guide":
      return <Guide demo={catalog.demo} />;
    default:
      return <Dashboard demo={catalog.demo} />;
  }
}
function Workspace({ route }: { route: string }) {
  const [page, id, other] = route.split("/");
  const catalog = useData<Catalog>("catalog"),
    apis = useData<Api[]>("apis?size=5");

  const nav = ["dashboard", "library", "history", "guide"] as const;
  const section = ["api", "new", "edit", "execute"].includes(page)
    ? "library"
    : ["result", "compare"].includes(page)
      ? "history"
      : page;
  if (!catalog.data) return <Wait error={catalog.error} />;
  return (
    <div className="app">
      <div className="masthead">
        <div className="top">
          <a className="brand" href="#overview" aria-label="MAPI 홈">
            <img src={wordmark} alt="MAPI" />
          </a>
          <a className="return-home" href="#overview">
            ‹ 운영
          </a>
          {["dashboard", "library", "history"].includes(page) && <Add />}
          <nav aria-label="Playground">
            {nav.map((key) => (
              <a
                key={key}
                href={"#" + key}
                aria-current={key === section ? "page" : undefined}
              >
                {pages[key]}
              </a>
            ))}
          </nav>
          <span className="mode">
            {catalog.data.demo ? "학습용 가상 데이터" : "로컬 전용"}
          </span>
          <button
            className="icon quick"
            aria-label="최근 등록 API"
            title="최근 등록 API"
            popoverTarget="recent-apis"
            onKeyDown={(event) => {
              if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
              event.preventDefault();
              const panel = event.currentTarget.popoverTargetElement;
              if (!panel) return;
              if (!panel.matches(":popover-open")) event.currentTarget.click();
              const links = panel.querySelectorAll("a");
              links[event.key === "ArrowDown" ? 0 : links.length - 1]?.focus();
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2" />
            </svg>
            <span>{catalog.data.demo ? "실습" : "로컬"}</span>
          </button>
          <div
            className="recent-menu"
            id="recent-apis"
            popover="auto"
            aria-label="최근 등록 API"
            onKeyDown={(event) => {
              const links = Array.from(
                event.currentTarget.querySelectorAll("a"),
              );
              const index = links.indexOf(event.target as HTMLAnchorElement);
              const next = {
                ArrowDown: index + 1,
                ArrowUp: index - 1,
                Home: 0,
                End: links.length - 1,
              }[event.key];
              if (next !== undefined && links.length) {
                event.preventDefault();
                links[(next + links.length) % links.length].focus();
              }
            }}
          >
            <b>
              최근 등록 API{" "}
              <small>
                {catalog.data.demo ? "학습용 가상 데이터" : "로컬 전용"}
              </small>
            </b>
            {apis.data?.map((a) => (
              <a
                href={"#api/" + a.id}
                key={a.id}
                aria-current={route === "api/" + a.id ? "page" : undefined}
                onClick={(e) =>
                  e.currentTarget
                    .closest<HTMLElement>("[popover]")
                    ?.hidePopover()
                }
              >
                <span>{a.name}</span>
                <small>#{a.id}</small>
              </a>
            ))}
            {!apis.data?.length && (
              <p>
                {apis.error ||
                  (apis.data ? "등록한 API가 없습니다." : "불러오는 중…")}
              </p>
            )}
          </div>
          <button
            className="icon"
            aria-label="새로고침"
            title="새로고침"
            onClick={() => location.reload()}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20 11a8 8 0 1 0-1.5 5M20 5v6h-6" />
            </svg>
          </button>
        </div>
      </div>
      <main className={"page-" + page}>
        <Screen page={page} id={id} other={other} catalog={catalog.data} />
      </main>
      <footer className="workspace-footer">
        <a className="brand" href="#dashboard">
          MAPI
        </a>
        <a href="#guide" className="link">
          실습 안내
        </a>
        <span>
          {catalog.data.demo
            ? "모든 요청은 로컬 모의 서버로 전송됩니다."
            : "서버에 등록된 대상만 호출할 수 있습니다."}
        </span>
        <a href="#library" className="link">
          API 관리
        </a>
      </footer>
    </div>
  );
}
function App() {
  function read() {
    const hash = location.hash.slice(1);
    if (
      /^(overview|services|register(?:\/\d+)?|service\/\d+|observations(?:\/\d+(?:\/\d+)?)?|observation\/\d+|difference\/\d+\/\d+)$/.test(
        hash,
      )
    )
      return hash;
    return /^(dashboard|library|new(?:\/(?:stations|tago|kma))?|guide|history|(api|edit|execute|result)\/\d+|compare\/\d+\/\d+)$/.test(
      hash,
    )
      ? hash
      : "overview";
  }
  const [route, change] = useState(read);
  useEffect(() => {
    function navigate() {
      change(read());
      scrollTo(0, 0);
    }
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);
  if (
    /^(overview|services?|register|observations?|difference)(\/|$)/.test(route)
  )
    return <Operations route={route} key={route} />;
  return <Workspace route={route} key={route} />;
}
createRoot(document.getElementById("root")!).render(<App />);
