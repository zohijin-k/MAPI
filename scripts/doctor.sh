#!/bin/sh
# Read-only first-install checks. No project settings, API calls or credentials.
set -eu
cd "$(dirname "$0")/.."
for tool in java node npm docker openssl; do
  command -v "$tool" >/dev/null || { echo "$tool 설치가 필요합니다."; exit 1; }
done
java_bin=java
if [ -n "${JAVA_HOME:-}" ]; then java_bin="$JAVA_HOME/bin/java"; fi
"$java_bin" -version 2>&1 | grep -q 'version "21[."]' || { echo "JAVA_HOME에 JDK 21을 지정하세요."; exit 1; }
node -e 'process.exit([24,26].includes(+process.versions.node.split(".")[0]) ? 0 : 1)' || { echo "Node.js 24 또는 26이 필요합니다."; exit 1; }
docker compose version >/dev/null
docker info >/dev/null 2>&1 || { echo "Docker를 실행해 주세요."; exit 1; }
node - "${MAPI_PORT:-8083}" "${MAPI_DB_PORT:-55435}" <<'JS'
const ports=process.argv.slice(2).map(Number);
if(new Set(ports).size!==2 || ports.some(p=>!Number.isInteger(p)||p<1024||p>65535)) throw Error("서로 다른 포트 두 개가 필요합니다 (1024–65535).");
for(const port of ports){
 const server=require("node:net").createServer();
 server.once("error",()=>{console.error(port+" 포트 사용 중 · 기존 MAPI가 실행 중인지 확인하세요.");process.exitCode=1});
 server.listen(port,"127.0.0.1",()=>server.close());
}
JS
if [ "$(uname)" = Darwin ]; then
  xcrun --find swiftc >/dev/null 2>&1 || echo '선택 사항 · 맥 메뉴 앱은 Xcode Command Line Tools가 필요합니다.'
fi
echo '기본 실행 환경과 포트 확인 완료'
