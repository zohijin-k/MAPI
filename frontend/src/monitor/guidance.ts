import type { Data, Endpoint, Entry, Run } from "./types";
import { time } from "../model";
import { probeName } from "./outage";

export const categories = [
  { kind: "WEB", title: "웹 접근", goal: 500 },
  { kind: "HEALTH", title: "상태 API", goal: 1000 },
  { kind: "JSON", title: "공개 데이터", goal: 500 },
  { kind: "API_JSON", title: "JSON API", goal: 1000 },
];

export function policyFor(d: Data, s: Entry, e: Endpoint) {
  return d.routes.find(
    (r) =>
      r.origin === s.project.origin &&
      r.environment === s.project.environment &&
      r.path === e.path &&
      r.kind === e.kind,
  );
}

export const stale = (e: Endpoint, s: Entry) =>
  !!e.latest &&
  Date.now() - Date.parse(e.latest.at) >
    (s.automatic && e.minutes ? 2 * e.minutes : 1440) * 60000;

export function verdict(run: Run, goal: number) {
  if (run.runState === "UNKNOWN") return "미확인";
  if (
    run.failure === "BODY_TOO_LARGE" ||
    (!run.failure && run.complete === false)
  )
    return "부분";
  if (run.failure) return "실패";
  return run.ms > goal ? "지연" : "정상";
}

export function checkPolicy(d: Data, s: Entry, e: Endpoint) {
  const route = policyFor(d, s, e);
  const auto =
    s.state === "ACTIVE" &&
    !!route?.automatic &&
    s.automatic &&
    e.minutes > 0 &&
    e.verified;
  const blocked =
    s.blocked && Date.parse(s.blocked) > Date.now() ? s.blocked : null;
  const exhausted = route && e.used >= route.dailyLimit;
  const reason =
    s.state !== "ACTIVE"
      ? "이 주소의 관측이 중지돼 있습니다."
      : !route
        ? "허용 목록에 이 경로가 없습니다."
        : exhausted
          ? "오늘 이 경로의 호출 한도를 모두 썼습니다. 한국 시간 자정 이후 잔여량을 확인하세요."
          : blocked
            ? "이 주소는 " + time(blocked) + " KST까지 호출을 기다려야 합니다."
            : "";
  const schedule = !auto
    ? "자동 관측 꺼짐"
    : d.paused
      ? "자동 관측 일시중지"
      : e.due && Date.parse(e.due) > Date.now()
        ? "다음 자동 관측 " + time(e.due) + " KST"
        : "자동 관측 대기 중";
  return {
    route,
    reason,
    schedule,
    auto: auto && !d.paused,
    blocked,
    exhausted,
  };
}

type Advice = { title: string; action: string; wait?: boolean };
function failureAdvice(r: Run, local: boolean): Advice {
  const code = r.status;
  switch (r.failure) {
    case "TIMEOUT":
      return {
        title: "제한 시간 안에 응답을 다 받지 못했습니다",
        action:
          "같은 경로의 이전 응답 시간과 비교하세요. 반복되면 해당 시각의 서버 로그에서 기동 시간과 DB·외부 API 대기를 확인하세요.",
      };
    case "NETWORK_ERROR":
      return {
        title: code
          ? "응답을 받던 중 연결이 끊겼습니다"
          : "서버에 연결하지 못했습니다",
        action: local
          ? "Docker에서 해당 서비스가 실행 중인지, 점검기와 앱이 같은 네트워크를 쓰는지 확인하세요."
          : "같은 시각에 다른 사이트도 실패했는지 확인하세요. 이 경로만 실패하면 배포 상태와 허용 목록의 고정 IP가 현재 주소와 맞는지 살펴보세요.",
      };
    case "INVALID_JSON":
      return {
        title: "응답을 JSON으로 읽을 수 없습니다",
        action:
          "API 경로가 맞는지 확인하고, 서버 로그에서 빈 응답이나 로그인·오류 HTML을 반환했는지 살펴보세요.",
      };
    case "INVALID_HTML":
      return {
        title: "웹페이지의 HTML을 확인하지 못했습니다",
        action:
          "배포 경로가 맞는지 확인하고 서버가 빈 본문을 보내는지, Content-Type이 text/html인지 살펴보세요.",
      };
    case "UNHEALTHY":
      return {
        title: "요청은 도착했지만 상태 검사를 통과하지 못했습니다",
        action: local
          ? "로컬 점검기의 마지막 갱신 시각과 연결된 서비스의 상태를 확인하세요. 저장된 결과를 읽는 점검기는 다시 눌러도 같은 값을 줄 수 있습니다."
          : "상태 API의 status가 up, ok, healthy 중 하나인지 확인하세요. 값이 비정상이면 같은 시각의 DB·외부 서비스 연결 로그를 살펴보세요.",
      };
    case "HTTP_ERROR":
      if (code === 429)
        return {
          title: "서버에서 호출을 제한했습니다",
          action:
            "재호출을 멈추고 한도와 예약 주기를 확인하세요. 대기 시간이 지난 뒤 한 번만 점검하세요.",
          wait: true,
        };
      if (code === 401 || code === 403)
        return {
          title: "이 경로에 접근할 수 없습니다",
          action:
            "인증 없이 열 수 있는 공개 점검 경로인지 확인하세요. MAPI는 로그인 정보나 인증 헤더를 보내지 않습니다.",
        };
      if (code === 404 || code === 410)
        return {
          title: "등록된 경로를 찾지 못했습니다",
          action:
            "배포된 주소와 경로를 위 URL과 대조하세요. 최근 배포에서 API 접두사나 경로가 바뀌었는지 확인하세요.",
        };
      if (code && code >= 300 && code < 400)
        return {
          title: "다른 주소로 이동하는 응답입니다",
          action:
            "MAPI는 이동을 따라가지 않습니다. 최종 공개 주소를 확인하고 허용 목록과 등록 경로를 대조하세요.",
        };
      if (code && code >= 500)
        return {
          title: "서버가 오류를 반환했습니다",
          action:
            "관측 시각 전후의 배포·서버 로그를 확인하세요. 재시작이나 DB 연결 오류가 반복되는지 살펴보고 조치 후 한 번만 확인하세요.",
        };
      return {
        title: "요청이 정상 처리되지 않았습니다",
        action:
          "응답 코드와 해당 시각의 서버 로그를 대조하고 등록한 경로가 공개 GET을 지원하는지 확인하세요.",
      };
    default:
      return {
        title: "관측에 실패했습니다",
        action:
          "아래 기록에서 오류 유형을 확인하고 같은 경로의 직전 성공 시각과 비교하세요.",
      };
  }
}

// A status older than 150 seconds is UNKNOWN.
function probeRunning(d: Data, origin: string) {
  const name = probeName(origin);
  return d.watches?.some((w) => w.name === name && w.state === "OK") === true;
}

export function advice(
  d: Data,
  s: Entry,
  e: Endpoint,
  recent: Run[],
  goal: number,
): Advice {
  const r = e.latest;
  const policy = checkPolicy(d, s, e);
  if (s.state !== "ACTIVE")
    return {
      title: "관측이 중지된 주소입니다",
      action: "다시 확인하려면 프로젝트 상세에서 주소 상태를 먼저 확인하세요.",
    };
  if (!r)
    return {
      title: "아직 확인한 기록이 없습니다",
      action: "경로를 확인하고 한 번 점검하면 결과가 여기에 표시됩니다.",
    };
  if (r.runState === "UNKNOWN")
    return {
      title: "점검 결과를 확인하지 못했어요",
      action:
        (r.lastConfirmedAt
          ? "마지막 정상 응답은 " + time(r.lastConfirmedAt) + " KST예요. "
          : "이전 정상 기록이 없어요. ") +
        "요청이 전달됐을 수 있어 다시 보내지 않았어요. " +
        (policy.auto
          ? "지금은 조치할 필요가 없어요. 다음 예약에서 확인할게요."
          : d.paused && s.automatic && e.minutes
            ? "전체 일시중지를 해제하면 예약에 따라 다시 확인해요."
            : "수동 점검 경로예요. 필요할 때만 프로젝트에서 확인하세요."),
      wait: true,
    };
  if (stale(e, s))
    return {
      title: "마지막 기록이 오래됐습니다",
      action:
        "현재 상태를 판단하기 어렵습니다. 아래 예약 상태를 확인하고 필요하면 한 번 점검하세요.",
    };
  if (verdict(r, goal) === "부분")
    return {
      title: "응답의 일부만 받았습니다",
      action:
        e.kind === "WEB"
          ? "HTML 앞부분은 확인했습니다. 페이지가 실제로 열리는지 브라우저에서 살펴보세요. 큰 페이지는 다시 점검해도 일부만 수신합니다."
          : "64 KiB 안에서 검사할 수 있는 작은 상태 경로를 사용하세요. 현재 기록으로 전체 JSON의 유효성을 확인할 수 없습니다.",
      wait: true,
    };
  // Simultaneous failures suggest checking the shared probe first, but do
  // not prove a common cause. Only compare fresh readings from active paths.
  if (
    r.failure === "UNHEALTHY" &&
    s.project.environment === "Local" &&
    e.kind === "HEALTH"
  ) {
    const together = d.services
      .filter(
        (service) =>
          service.state === "ACTIVE" && service.project.environment === "Local",
      )
      .flatMap((service) =>
        service.endpoints.filter(
          (endpoint) =>
            endpoint.kind === "HEALTH" &&
            endpoint.latest?.failure === "UNHEALTHY" &&
            !stale(endpoint, service) &&
            Math.abs(Date.parse(endpoint.latest.at) - Date.parse(r.at)) <=
              300000,
        ),
      );
    if (together.length > 1)
      return {
        title:
          "로컬 상태 경로 " +
          together.length +
          "개가 비슷한 시각에 실패했습니다",
        action: probeRunning(d, s.project.origin)
          ? "점검기는 켜져 있습니다. 점검기가 읽는 설정 파일(.env)과 API 키가 그대로 있는지, 마지막 갱신 시각이 최근인지 확인하세요."
          : "HTTP 요청은 도착했지만 본문 상태가 비정상입니다. Docker Desktop에서 공통 점검기가 실행 중인지 확인하고 Logs에서 마지막 갱신 시각과 연결 오류를 살펴보세요.",
        wait: true,
      };
  }
  if (
    r.failure === "HTTP_ERROR" &&
    r.status === 429 &&
    !policy.reason &&
    !policy.auto
  )
    return {
      title: "이전 요청에서 호출 제한이 있었습니다",
      action:
        "등록된 대기 시간이 지났습니다. 서버의 호출 한도를 확인하고 필요한 경우 한 번만 확인하세요.",
    };
  if (r.asleep && policy.auto)
    return {
      title: "맥이 잠들면서 점검이 끊긴 것으로 보여요",
      action:
        "장애로 세지 않고 알림도 보내지 않아요. " +
        (e.failureRecheckAt ? "곧" : "다음 자동 점검에서") +
        " 다시 확인하고, 맥이 깨어 있을 때도 실패하면 장애로 기록해요.",
      wait: true,
    };
  if (e.failureCheckPending && policy.auto)
    return {
      title: "MAPI가 곧 다시 확인할 예정이에요",
      action:
        "잠깐 끊긴 것인지 알아보려고 다시 요청해요. 직접 누를 필요 없이 결과를 자동으로 보여 드려요.",
      wait: true,
    };
  if (r.failure) {
    const failure = failureAdvice(r, s.project.environment === "Local");
    if (!e.recheckedFromFailure) return failure;
    const title = "다시 확인해도 실패했어요 · " + failure.title;
    // A manual read now would replace the remaining automatic rechecks.
    return e.failureRecheckAt && policy.auto
      ? {
          title,
          action:
            "MAPI가 " +
            time(e.failureRecheckAt) +
            " KST 이후 자동으로 한 번 더 확인해요. 계속 실패하면 이렇게 살펴보세요. " +
            failure.action,
          wait: true,
        }
      : { ...failure, title };
  }
  if (e.awaitingAutomatic)
    return {
      title: "수동 점검은 통과했습니다",
      action: policy.auto
        ? "다음 자동 점검을 기다리세요. 자동으로 정상 응답을 확인해야 복구로 처리됩니다."
        : "자동 점검이 멈춰 있습니다. 자동 복구 확인이 필요하면 모니터에서 예약 상태를 확인하세요.",
      wait: true,
    };
  if (e.latencyCheckPending && policy.auto && r.ms > goal)
    return {
      title: "MAPI가 응답 시간을 다시 확인할 예정이에요",
      action:
        "직접 누를 필요 없어요. 정기 점검 한도가 충분하면 한 번 더 측정하고 결과를 자동으로 보여 드려요.",
      wait: true,
    };
  if (e.recheckedFromMs != null) {
    const change = e.recheckedFromMs + " ms → " + r.ms + " ms";
    return r.ms <= goal
      ? {
          title: "자동 재확인 결과 정상이에요",
          action: change + ". 지금은 조치가 필요 없어요.",
          wait: true,
        }
      : {
          title: "다시 확인해도 응답이 느려요",
          action:
            change +
            ". 추가 호출은 멈췄어요. 지연이 계속되면 해당 시각의 서버 로그를 확인하세요.",
          wait: true,
        };
  }
  if (e.recheckedFromFailure && r.ms <= goal)
    return {
      title: "잠깐 끊겼다가 정상으로 돌아왔어요",
      action:
        "직전 점검의 " +
        (e.recheckedFromFailure === "TIMEOUT" ? "시간 초과" : "연결 오류") +
        "는 다시 확인했을 때 나타나지 않았어요. 지금은 조치가 필요 없어요.",
      wait: true,
    };
  if (r.ms > goal) {
    const count = recent.filter((x) => verdict(x, goal) === "지연").length;
    const delta = (r.ms - goal).toLocaleString("ko-KR");
    const title = "응답은 정상이지만 목표보다 " + delta + " ms 늦었습니다";
    if (r.attempts > 1)
      return {
        title,
        action:
          "첫 응답 HTTP " +
          r.firstStatus +
          " 이후 자동 재시도와 대기 시간이 포함됐습니다. 같은 시각의 서버 로그를 먼저 확인하세요.",
      };
    if (count >= 3)
      return {
        title,
        action:
          "최근 " +
          recent.length +
          "회 중 " +
          count +
          "회가 느렸습니다. 느린 시각의 서버 처리 시간과 DB·외부 호출 대기를 비교하세요.",
      };
    return {
      title,
      action: policy.auto
        ? "지금은 다음 자동 관측을 기다려도 됩니다."
        : "자동 관측이 진행되지 않습니다. 한 번 더 측정해 비슷하게 느리면 서버 로그에서 처리 시간을 확인하세요.",
      wait: policy.auto,
    };
  }
  if (r.attempts > 1)
    return {
      title: "재시도 후 정상 응답을 받았습니다",
      action:
        "지금은 추가 호출이 필요 없습니다. 반복되면 첫 응답 코드와 당시 서버 로그를 확인하세요.",
      wait: true,
    };
  if (e.failedAt && Date.parse(e.failedAt) < Date.parse(r.at))
    return {
      title: "최근 점검은 정상입니다",
      action:
        "이전 실패 이후 정상 응답을 확인했습니다. 지금은 추가 조치가 필요 없습니다.",
      wait: true,
    };
  return {
    title: "지금은 조치가 필요 없습니다",
    action:
      "이 경로의 최근 점검에서 응답 시간과 본문 검사를 모두 통과했습니다.",
    wait: true,
  };
}
