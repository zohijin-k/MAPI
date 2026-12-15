import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { type Api, type Catalog, useData } from "./model";
import { Dashboard } from "./Dashboard";
import { ApiPage, Editor, Library } from "./Library";
import { Comparison, History } from "./History";
import { Explorer } from "./Explorer";
import { Title, Wait } from "./shared";
import mark from "./mark.svg?no-inline";
import wordmark from "./wordmark.svg?no-inline";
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
function Guide({ demo }: { demo: boolean }) {
  if (!demo)
    return (
      <>
        <Title title="학습 가이드" sub="저장형 모드" />
        <section className="pad stack guide">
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
        sub="로컬 학습 서버에서 요청부터 저장까지 따라가 보세요."
      />
      <section className="pad stack guide">
        <h2>A　기상 관측의 구조 변화</h2>
        <p>
          <a href="#new" className="link">
            API 등록
          </a>
          에서 이름을 정하고 GET과 ‘기상 관측 · 구조 변경’을 고릅니다. pageNo를
          1로 저장하고 실행 준비 → 요청 전송을 누르세요. 응답 탐색기에서
          temperature의 경로와 Java 타입 후보를 확인합니다.
        </p>
        <p>
          API 상세로 돌아가 pageNo만 2로 바꿔 실행하세요. 상세에서 두 이력을
          선택하고 응답 비교를 누릅니다. 온도의 타입, 습도와 풍속이 관찰된
          페이지를 확인하세요. 한 번 보이지 않은 필드는 다른 표본에서도 확인해야
          합니다.
        </p>
        <h2>B　HTTP 200인데 실패한 이유</h2>
        <p>
          국토교통부 · 주변 버스정류소를 새로 등록하세요. 2건씩 JSON을 선택하고
          4페이지를 실행합니다. 이력 저장(201), 기관 HTTP 응답(200), XML의 인증
          오류(30)를 구분하고 재전송 전에 확인할 설정을 찾아보세요.
        </p>
        <h2>C　실행 한 건과 전송 두 번</h2>
        <p>
          기상청 · 초단기실황을 등록해 5페이지를 실행합니다. 대시보드의 API
          필터에서 해당 API를 고르고 그래프의 점을 누르세요. 503 이후 재시도와
          일일 사용량을 대조합니다. 6페이지에서 429를 받은 뒤에는 대기 종료 예정
          시각을 확인하세요.
        </p>
        <p>
          이 페이지 번호는 로컬 모의 서버 전용입니다. 실제 기관에는 적용되지
          않습니다.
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
      return <Guide demo={catalog.demo} />;
    default:
      return <Dashboard />;
  }
}
function Workspace({ route }: { route: string }) {
  const [page, id, other] = route.split("/");
  const catalog = useData<Catalog>("catalog"),
    apis = useData<Api[]>("apis?size=5");
  const [open, toggle] = useState(window.innerWidth >= 960);
  const nav = ["dashboard", "library", "history", "guide"] as const;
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
              <img src={wordmark} alt="MAPI" />
            </a>
            <small>WORKSPACE</small>
            <nav>
              {nav.map((key) => (
                <a
                  key={key}
                  className={key === section ? "active" : ""}
                  href={"#" + key}
                >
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
                      <span>{a.name}</span>
                    </a>
                  ))}
                </nav>
              </>
            )}
            <div className="local">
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
            className="plain"
            aria-label="메뉴 전환"
            aria-expanded={open}
            onClick={() => toggle(!open)}
          >
            메뉴
          </button>
          {!open && (
            <a className="compact-brand" href="#dashboard">
              <img src={mark} alt="MAPI" />
            </a>
          )}
          <span className="crumb">워크스페이스 /</span>
          <b>{pages[page]}</b>
          <span className="mode">
            {catalog.data.demo ? "학습용 가상 데이터" : "로컬 전용"}
          </span>
          <button
            className="plain"
            aria-label="새로고침"
            onClick={() => location.reload()}
          >
            새로고침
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
