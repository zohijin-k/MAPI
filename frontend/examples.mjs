// Only the test-classpath server may receive these requests.
const base =
  "http://127.0.0.1:" + Number(process.env.MAPI_DEMO_PORT || 18083) + "/api/";
const read = async (path) => (await fetch(base + path)).json();
const post = async (path, body) => {
  const result = await fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (result.status !== 201) throw Error("Expected 201 on " + path);
  return result.json();
};
if (!(await read("catalog")).demo) throw Error("Use the local demo server.");
const stats = await read("dashboard");
if (stats.registered || stats.calls)
  throw Error("Start a fresh demo first. Existing data left untouched.");
const ids = {};
for (const [target, name, description] of [
  ["business", "처리 결과 조회", "HTTP 200 응답 속 업무 오류"],
  ["quota", "호출 한도 확인", "429와 Retry-After 헤더"],
  ["array", "측정 항목 목록", "여러 타입이 섞인 배열"],
  ["delay", "지연 응답 실험", "본문이 도착하기까지 걸리는 시간"],
  ["ok", "회원 목록 조회", "중첩 객체와 null 값"],
  ["stations", "지역 기상 관측", "페이지별 JSON 구조 변화 관찰"],
]) {
  ids[target] = (
    await post("apis", {
      target,
      name,
      description,
      method: "GET",
      parameters:
        target === "stations" ? { pageNo: 1, numOfRows: 10, type: "json" } : {},
    })
  ).id;
}
for (const item of "ok stations delay stations array quota stations revised ok delay revised stations ok business delay ok stations array revised delay quota ok stations revised".split(
  " ",
)) {
  const next = item === "revised";
  const run = await post(
    "apis/" + ids[next ? "stations" : item] + "/executions",
    next ? { pageNo: 2 } : {},
  );
  console.log(
    run.id,
    run.observation.target,
    run.externalStatus,
    run.durationMs,
    run.failure || "OK",
  );
}
console.log(await read("dashboard"));
