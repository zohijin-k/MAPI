import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { type Api, type Catalog, useData } from "./model";
import { Dashboard } from "./Dashboard";
import { ApiPage, Editor, Library } from "./Library";
import { Comparison, History } from "./History";
import { Explorer } from "./Explorer";
import { Add, PageHeader, Wait } from "./shared";
import "./style.css";
import "./dashboard.css";
import "./explorer.css";
import "./compact.css";
import "./dropdowns.css";
import "./studio.css";
import { Operations, Rail } from "./Operations";
import "./operations.css";
import "./management.css";
const pages: Record<string, string> = {
  dashboard: "대시보드",
  library: "API 라이브러리",
  api: "API 상세",
  edit: "API 수정",
  new: "API 등록",
  execute: "API 실행",
  history: "테스트 기록",
  result: "응답 탐색기",
  compare: "응답 비교",
  guide: "학습 가이드",
};
function Guide({ demo }: { demo: boolean }) {
  const [lesson, selectLesson] = useState(0);
  if (!demo)
    return (
      <>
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
      return <History />;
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
  const mode = catalog.data.demo ? "학습용 가상 데이터" : "로컬 전용";
  const description = {
    dashboard: "API 실행 결과와 테스트 기록",
    library: "API 설정을 관리하고 요청을 실행합니다.",
    history: "같은 API의 응답 두 건을 비교하세요.",
    guide: catalog.data.demo
      ? "모의 서버에서 세 가지 상황을 실습합니다."
      : "로컬 실습 서버를 시작하는 방법입니다.",
  }[page];
  return (
    <div className="app">
      <main className={"pageFrame page-" + page}>
        <PageHeader
          title="API 테스트"
          sub={
            <>
              <span className="workspaceMode">{mode}</span>
              {description && " · " + description}
            </>
          }
        >
          <button
            className="quick"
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
              최근 등록 API <small>{mode}</small>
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
            aria-label="새로고침"
            title="새로고침"
            onClick={() => location.reload()}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20 11a8 8 0 1 0-1.5 5M20 5v6h-6" />
            </svg>
          </button>
          {["dashboard", "library", "history"].includes(page) && <Add />}
        </PageHeader>
        <nav className="playTabs" aria-label="API 테스트">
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
        <Screen page={page} id={id} other={other} catalog={catalog.data} />
      </main>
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
  const operations =
    /^(overview|services?|register|observations?|difference)(\/|$)/.test(route);
  return (
    <div className="shell">
      <Rail page={route.split("/")[0]} />
      {operations ? (
        <Operations route={route} key={route} />
      ) : (
        <Workspace route={route} key={route} />
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
