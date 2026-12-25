import { useRef } from "react";
import { Icon } from "../Records";
import { categories } from "./guidance";

function ColorKey() {
  return (
    <span className="lightKey">
      <span data-tone="ok">정상</span>
      <span data-tone="warn">주의</span>
      <span data-tone="bad">실패</span>
      <span data-tone="off">미확인</span>
    </span>
  );
}

export function SignalGuide({
  category,
}: {
  category: (typeof categories)[number];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { title, goal } = category;
  const example = goal + 120;
  return (
    <>
      <button
        type="button"
        className="signalKey"
        aria-haspopup="dialog"
        aria-label="신호등 안내"
        aria-describedby="signal-order signal-colors"
        onClick={() => dialog.current?.showModal()}
      >
        <span className="visuallyHidden" id="signal-order">
          위부터 HTTP · 응답 시간(ms) · 본문
        </span>
        <span id="signal-colors">
          <ColorKey />
          <b>목표 {goal} ms</b>
        </span>
        <span className="keyHelp">
          <span aria-hidden="true">?</span>신호등 안내
        </span>
      </button>
      <dialog
        className="overviewDetail signalGuide"
        ref={dialog}
        aria-labelledby="signal-heading"
      >
        <form method="dialog">
          <button className="closeButton" aria-label="닫기">
            <Icon name="close" />
          </button>
        </form>
        <h2 id="signal-heading">신호등 읽는 법</h2>
        <ColorKey />
        <div className="signalExample">
          <div className="housing" aria-hidden="true">
            <span data-tone="ok" />
            <span data-tone="warn" />
            <span data-tone="ok" />
          </div>
          <dl>
            <div>
              <dt>
                위 · HTTP 상태 <b>200</b>
              </dt>
              <dd>
                200은 성공, 404는 경로 없음, 503은 서비스 이용 불가입니다.
              </dd>
            </div>
            <div>
              <dt>
                가운데 · 응답 시간 <b data-delayed>{example} ms</b>
              </dt>
              <dd>
                {title} 목표는 {goal} ms입니다. 예시는 {example} ms로 목표를
                120 ms 넘겼습니다.
              </dd>
            </div>
            <div>
              <dt>
                아래 · 본문 검사 <b>정상</b>
              </dt>
              <dd>
                응답 내용이 예상한 형식과 상태인지 확인합니다. HTTP 200이어도
                본문은 실패할 수 있습니다.
              </dd>
            </div>
          </dl>
        </div>
        <h3>노란불이면 기다려도 되나요?</h3>
        <ul>
          <li>
            <b>자동 재확인 대기</b> 요청은 실패했지만 MAPI가 다시 확인하는
            중이에요. 끝까지 실패하면 빨간불로 바뀝니다.
          </li>
          <li>
            <b>기관 장애</b> 기관 서버가 오류를 반환했어요. 직접 고칠 수 없으니
            복구를 기다리세요.
          </li>
          <li>
            <b>맥 절전</b> 맥이 잠들면서 점검이 끊긴 것으로 보여요. 장애로 세지
            않고, 깨어 있을 때도 실패하면 빨간불로 바뀝니다.
          </li>
          <li>
            <b>응답 지연</b> 자동 재확인 대기 중엔 직접 누르지 않아도 돼요. 최근
            5회 중 3회 이상 느리면 해당 시간대의 서버 로그를 확인하세요.
          </li>
          <li>
            <b>부분 수신</b> 응답의 일부만 받았습니다. 전체 내용이 필요하면 원본
            페이지를 확인하세요.
          </li>
          <li>
            <b>재확인 대기</b> 수동 확인은 성공했습니다. 다음 자동 관측까지
            기다리세요.
          </li>
        </ul>
        <p>
          <b>결과 미확인</b> 점검이 중단돼 응답을 확인하지 못한 경우예요. 자동
          관측 중이면 직접 다시 보낼 필요 없이 다음 예약을 기다리세요.
        </p>
        <p>
          자동 관측이 꺼져 있다면 필요할 때만 직접 확인하세요. 빨간불은 직접
          확인이 필요한 실패예요. 해당 신호등을 눌러 원인과 가능한 조치를
          확인하세요.
        </p>
        <p>
          맥 메뉴 막대의 점은 자동 관측 경로 중 가장 주의가 필요한 상태를
          표시합니다. 확인할 서비스는 메뉴를 열면 보입니다. 노란 점은 미확인
          상태도 포함합니다.
        </p>
      </dialog>
    </>
  );
}
