import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BookOpen,
  ChevronRight,
  Database,
  History as HistoryIcon,
  Layers,
  LayoutDashboard,
  PanelLeft,
  RefreshCw,
  SquareCode,
} from "lucide-react";
import { type Api, type Catalog, useData } from "./model";
import { Dashboard } from "./Dashboard";
import { ApiPage, Editor, Library } from "./Library";
import { Comparison, History } from "./History";
import { Explorer } from "./Explorer";
import { Title, Wait } from "./shared";
import mark from "./mark.svg?no-inline";
import "./style.css";
import "./dashboard.css";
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
function Guide() {
  return (
    <>
      <Title
        title="학습 가이드"
        sub="로컬 학습 서버에서 요청부터 저장까지 따라가 보세요."
      />
      <section className="pad stack guide">
        <h2>01　요청 만들기</h2>
        <p>
          <a href="#new" className="link">
            API 등록
          </a>
          에서 GET과 기상 관측 대상을 고르고 pageNo에 1을 입력합니다. 이름을
          정해 저장하고 실행 준비를 누르세요.
        </p>
        <h2>02　두 HTTP 상태 구분하기</h2>
        <p>
          요청 전송을 누르면 브라우저는 MAPI에 POST하고, MAPI는 모의 서버로
          GET을 보냅니다. 실행이 저장되면 POST는 201입니다. 화면의 상태는 GET
          결과입니다. 429와 업무 오류 대상도 등록해 확인해 보세요.
        </p>
        <h2>03　데이터 구조 읽기</h2>
        <p>
          응답 탐색기에서 temperature를 선택하고 JSON 경로와 Java 타입 후보를
          확인합니다. 헤더 탭에서 서버의 Content-Length와 읽은 바이트 수를
          대조하세요.
        </p>
        <h2>04　구조 변화 비교하기</h2>
        <p>
          같은 API에서 pageNo만 2로 바꿔 전송합니다. 상세 화면에서 두 이력을
          선택하고 응답 비교를 눌러 삭제된 필드와 바뀐 타입을 찾아보세요.
        </p>
        <h2>05　공공데이터 규격 읽기</h2>
        <p>
          국토교통부 또는 기상청을 등록하고 페이지당 2건으로 JSON과 XML을 각각
          실행하세요. 결과 코드 00과 총 3건을 확인하고, 4페이지에서 요청 형식과
          실제 오류 형식이 어떻게 달라지는지 살펴보세요. 실습 안내는
          docs/PHASE3.md에 있습니다.
        </p>
        <hr />
        <p>
          기관 실습의 전체 시간에는 재시도 대기와 분석, 한도 갱신이 포함됩니다.
          기존 모의 실습의 응답 시간은 HTTP 클라이언트 시작부터 본문 수신 종료
          또는 중단까지입니다. 분석과 DB 저장 시간은 제외합니다. 코드 추적과
          실습은 프로젝트의 docs/LEARNING_GUIDE.md에서 이어집니다.
        </p>
      </section>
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
      return <Editor catalog={catalog} />;
    case "edit":
    case "execute":
    case "api":
      return <ApiPage page={page} id={id} catalog={catalog} />;
    case "result":
      return <Explorer id={id} />;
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
      return <Guide />;
    default:
      return <Dashboard />;
  }
}
function Workspace({ route }: { route: string }) {
  const [page, id, other] = route.split("/");
  const catalog = useData<Catalog>("catalog"),
    apis = useData<Api[]>("apis?size=5");
  const [open, toggle] = useState(window.innerWidth >= 960);
  const nav = [
    ["dashboard", LayoutDashboard],
    ["library", Layers],
    ["history", HistoryIcon],
    ["guide", BookOpen],
  ] as const;
  const section = ["api", "new", "edit", "execute"].includes(page)
    ? "library"
    : ["result", "compare"].includes(page)
      ? "history"
      : page;
  if (!catalog.data) return <Wait error={catalog.error} />;
  return (
    <div className={"app " + (open ? "open" : "")}>
      {open && (
        <>
          <button
            className="scrim"
            aria-label="메뉴 닫기"
            onClick={() => toggle(false)}
          />
          <aside className="sidebar">
            <a className="brand" href="#dashboard">
              <img src={mark} alt="" />
              MAPI
            </a>
            <small>WORKSPACE</small>
            <nav>
              {nav.map(([key, Icon]) => (
                <a
                  key={key}
                  className={key === section ? "active" : ""}
                  href={"#" + key}
                >
                  <Icon />
                  {pages[key]}
                </a>
              ))}
            </nav>
            {!!apis.data?.length && (
              <>
                <hr />
                <small>최근 등록 API</small>
                <nav className="shortcuts">
                  {apis.data.map((a) => (
                    <a key={a.id} href={"#api/" + a.id}>
                      <SquareCode />
                      <span>{a.name}</span>
                    </a>
                  ))}
                </nav>
              </>
            )}
            <div className="local">
              <Database />
              <div>
                <b>로컬 워크스페이스</b>
                <p>{catalog.data.demo ? "임시 PostgreSQL" : "PostgreSQL"}</p>
              </div>
            </div>
          </aside>
        </>
      )}
      <div className="shell">
        <div className="top">
          <button
            className="icon"
            aria-label="메뉴 전환"
            aria-expanded={open}
            onClick={() => toggle(!open)}
          >
            <PanelLeft />
          </button>
          <span className="crumb">
            워크스페이스 <ChevronRight />
          </span>
          <b>{pages[page]}</b>
          <span className="mode">
            <i />
            {catalog.data.demo ? "학습용 가상 데이터" : "로컬 전용"}
          </span>
          <button
            className="icon"
            aria-label="새로고침"
            onClick={() => location.reload()}
          >
            <RefreshCw />
          </button>
        </div>
        <main>
          <Screen page={page} id={id} other={other} catalog={catalog.data} />
        </main>
      </div>
    </div>
  );
}
function App() {
  function read() {
    const hash = location.hash.slice(1);
    return /^(dashboard|library|new|guide|history|(api|edit|execute|result)\/\d+|compare\/\d+\/\d+)$/.test(
      hash,
    )
      ? hash
      : "dashboard";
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
  return <Workspace route={route} key={route} />;
}
createRoot(document.getElementById("root")!).render(<App />);
