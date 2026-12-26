import Foundation

// Only read the fields needed by the menu. Never request a monitored URL.
struct Dashboard: Decodable {
    struct Route: Decodable {
        let environment, origin, path, kind: String
        let automatic: Bool
    }
    struct Project: Decodable {
        let name, environment, origin: String
        var projectId: Int? = nil
    }
    struct Service: Decodable {
        let project: Project
        let state: String
        let automatic: Bool
        let endpoints: [Endpoint]
    }
    struct Endpoint: Decodable {
        let id, minutes: Int
        let kind, path: String
        let verified: Bool
        let latest: Run?
        let failureSince: String?
        var due: String? = nil
        var awaitingAutomatic: Bool? = nil
        var automaticFailureSince: String? = nil
        var latencyCheckPending: Bool? = nil
        var failureCheckPending: Bool? = nil
        var failureRecheckAt: String? = nil
        // Paths that failed for one likely cause share the first one's run ID.
        var event: Int? = nil
    }
    struct Run: Decodable {
        let id, ms: Int
        let at: String
        let automatic: Bool
        let failure: String?
        let status: Int?
        var runState: String? = nil
        var asleep: Bool? = nil
    }
    struct Watch: Decodable {
        let name, state: String
    }
    let paused: Bool
    let services: [Service]
    let routes: [Route]
    var sourceFaults: [String:String]? = nil
    var watches: [Watch]? = nil

    // Mirrors handsOff in frontend/src/monitor/outage.ts: MAPI is still rechecking,
    // the Mac's sleep cut the check off, or the provider itself returned an error.
    // None of them needs a person.
    private func waiver(_ project: Project, _ endpoint: Endpoint) -> Reading.Waiver? {
        guard let failure = endpoint.latest?.failure else { return nil }
        if endpoint.latest?.asleep == true { return .asleep }
        if endpoint.failureCheckPending == true || endpoint.failureRecheckAt != nil { return .checking }
        // Ports are fixed in OPERATIONS.md.
        let port = project.origin.hasPrefix("http://127.0.0.1:") ? Int(project.origin.dropFirst(17)) ?? 0 : 0
        let probe = (18701...18704).contains(port) ? "stepnav" : (18711...18715).contains(port) ? "eaai" : nil
        if let probe, ["NETWORK_ERROR", "TIMEOUT"].contains(failure),
           watches?.contains(where: { $0.name == probe && ["SUSPECT", "RESTARTING"].contains($0.state) }) == true {
            return .checking
        }
        if failure == "UNHEALTHY", project.environment == "Local", endpoint.kind == "HEALTH",
           endpoint.path == "/api/health", sourceFaults?[project.origin] == "HTTP" { return .agency }
        return nil
    }

    func readings(at now: Date, pending: Set<Int> = []) -> [Reading] {
        guard !paused else { return [] }
        var results = [Reading]()
        for service in services where service.state == "ACTIVE" && service.automatic {
            let project = service.project
            for endpoint in service.endpoints where endpoint.verified && endpoint.minutes > 0 {
                guard routes.contains(where: {
                    $0.automatic && $0.environment == project.environment && $0.origin == project.origin
                        && $0.path == endpoint.path && $0.kind == endpoint.kind
                }) else { continue }
                var reading = Reading(name: project.name, projectID: project.projectId, endpoint: endpoint, now: now, pending: pending.contains(endpoint.id))
                if reading.state == .failed { reading.waiver = waiver(project, endpoint) }
                results.append(reading)
            }
        }
        return results.sorted { ($0.state.rawValue, $0.endpoint.id) < ($1.state.rawValue, $1.endpoint.id) }
    }
}

struct Reading {
    enum State: Int { case failed, pending, unknown, partial, slow, healthy }
    enum Waiver { case checking, asleep, agency }
    let projectID: Int?
    let projectName: String
    let kindLabel: String
    var name: String { projectName + " · " + kindLabel }
    let endpoint: Dashboard.Endpoint
    let state: State
    let detail: String
    // Set only on a failure that needs no person yet. It only decides the colour.
    var waiver: Waiver?
    var checkingLatency: Bool { state == .slow && endpoint.latencyCheckPending == true }
    var checkingFailure: Bool { state == .failed && endpoint.failureCheckPending == true }

    private static let seconds = ISO8601DateFormatter()
    private static let fractional: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()
    static func date(_ value: String) -> Date? {
        fractional.date(from: value) ?? seconds.date(from: value)
    }

    init(name: String, projectID: Int? = nil, endpoint: Dashboard.Endpoint, now: Date, pending: Bool = false) {
        self.projectID = projectID
        self.endpoint = endpoint
        let label = ["WEB":"웹", "HEALTH":"상태 API", "JSON":"공개 데이터", "API_JSON":"JSON API"]
        projectName = name
        kindLabel = label[endpoint.kind] ?? "API"
        guard let run = endpoint.latest, let date = Self.date(run.at),
              (-60...Double(endpoint.minutes) * 120).contains(now.timeIntervalSince(date)) else {
            state = .unknown
            detail = "미확인"
            return
        }
        if run.runState == "UNKNOWN" {
            state = .unknown
            detail = "결과 미확인"
            return
        }
        let goal = ["WEB", "JSON"].contains(endpoint.kind) ? 500 : 1000
        if run.failure == "BODY_TOO_LARGE" {
            state = .partial
            detail = "부분 수신"
        } else if let failure = run.failure {
            state = .failed
            let reasons = ["TIMEOUT":"시간 초과", "UNHEALTHY":"상태 이상",
                           "INVALID_HTML":"HTML 오류", "INVALID_JSON":"JSON 오류"]
            if let status = run.status, status >= 400 { detail = "HTTP \(status)" }
            else { detail = reasons[failure] ?? "관측 실패" }
        } else {
            if (endpoint.awaitingAutomatic ?? pending) && !run.automatic {
                state = .pending
                let due = endpoint.due.flatMap(Self.date).map { $0.formatted(date: .omitted, time: .shortened) }
                detail = "수동 정상 · 자동 재확인 " + (due ?? "대기")
                return
            }
            state = run.ms > goal ? .slow : .healthy
            detail = (state == .slow ? "지연 " : "") + "\(run.ms) ms"
        }
    }
}

struct Notice {
    let title: String
    let body: String
    let record: Int?
    var sound = true
    // A later path with the same cause replaces the first alert instead of adding one.
    var event: Int? = nil
    var identifier: String { (event ?? record).map { "observation-\($0)" } ?? title }
}

// Keep identifiers, timestamps and local status only. Never store project names, URLs or responses.
struct Incidents: Codable {
    // Paths that failed for one likely cause, by the first run of the incident.
    struct Group: Codable, Equatable {
        var since: String
        var members: [Int]
    }

    var open = [Int:String]()
    var groups: [Int:Group]? = nil
    var disconnected = false
    var checkedAt: Date?
    var seen: [Int:Int]?
    var gapNote: String?

    mutating func connection(failures: Int) -> [Notice] {
        if failures >= 3 && !disconnected {
            disconnected = true
            return [Notice(title: "MAPI 연결 확인 필요", body: "로컬 서버를 세 번 연속 조회하지 못했습니다. 서비스 상태는 미확인입니다.", record: nil)]
        }
        if failures == 0 && disconnected {
            disconnected = false
            return [Notice(title: "MAPI 연결 복구", body: "로컬 서버에서 관측 결과를 다시 읽을 수 있습니다.", record: nil, sound: false)]
        }
        return []
    }

    // Returns how many other paths are still down for the same cause.
    private mutating func join(_ id: Int, event: Int, since: String) -> Int {
        var all = groups ?? [:]
        for key in all.keys where key != event { all[key]!.members.removeAll { $0 == id } }
        var group = all[event] ?? Group(since: since, members: [])
        let others = group.members.filter { $0 != id && open[$0] != nil }.count
        // Everyone had recovered, so this is a new alert.
        if others == 0 { group = Group(since: since, members: []) }
        if !group.members.contains(id) { group.members.append(id) }
        all[event] = group
        open[id] = since
        groups = all
        prune()
        return others
    }

    // Returns the incident once its last path has recovered.
    private mutating func leave(_ id: Int, since: String) -> Group? {
        open.removeValue(forKey: id)
        guard let (key, group) = groups?.first(where: { $0.value.members.contains(id) }) else {
            return Group(since: since, members: [id])
        }
        guard !group.members.contains(where: { open[$0] != nil }) else { return nil }
        groups?.removeValue(forKey: key)
        return group
    }

    private mutating func prune() {
        let down = open
        groups = groups?.filter { $0.value.members.contains { down[$0] != nil } }
    }

    // Try one failed delivery again without replaying the others.
    mutating func restore(_ id: Int, from old: Incidents) {
        open[id] = old.open[id]
        for key in (groups ?? [:]).keys { groups![key]!.members.removeAll { $0 == id } }
        if let (key, group) = old.groups?.first(where: { $0.value.members.contains(id) }) {
            var all = groups ?? [:]
            all[key] = group
            groups = all
        }
        prune()
    }

    mutating func update(_ readings: [Reading]) -> [Notice] {
        let active = Set(readings.map { $0.endpoint.id })
        open = open.filter { active.contains($0.key) }
        prune()
        // Name the incident after the path that failed first.
        func name(_ members: [Int], or reading: Reading) -> String {
            guard members.count > 1 else { return reading.name }
            let first = readings.first { $0.endpoint.id == members[0] } ?? reading
            return first.projectName + " 외 \(members.count - 1)곳"
        }
        var notices = [Notice]()
        for reading in readings {
            let endpoint = reading.endpoint
            guard let run = endpoint.latest, run.automatic else { continue }
            switch reading.state {
            case .failed:
                // The server clears these flags once a check fails while the Mac is awake,
                // or no recheck is left, so an outage still alerts.
                if (reading.checkingFailure || run.asleep == true) && open[endpoint.id] == nil { continue }
                let since = endpoint.automaticFailureSince ?? endpoint.failureSince ?? open[endpoint.id] ?? run.at
                guard open[endpoint.id] != since else { continue }
                let event = endpoint.event ?? run.id
                let others = join(endpoint.id, event: event, since: since)
                let retry = run.status == 429 ? " · 요청 제한" : ""
                let shared = others > 0 ? "같은 원인으로 추정 · " + reading.projectName + " " : ""
                notices.append(Notice(title: name(groups?[event]?.members ?? [], or: reading) + " 실패",
                                      body: shared + reading.detail + retry + " · 관측 기록 보기",
                                      record: run.id, sound: others == 0, event: event))
            case .slow, .healthy:
                guard let since = open[endpoint.id], let group = leave(endpoint.id, since: since),
                      let start = Reading.date(group.since), let end = Reading.date(run.at), end >= start else { continue }
                let elapsed = Int(end.timeIntervalSince(start) / 60)
                let duration = elapsed > 0 ? "최초 감지 후 \(elapsed)분" : "최초 감지 후 1분 미만"
                notices.append(Notice(title: name(group.members, or: reading) + " 응답 복구", body: reading.detail + " · " + duration,
                                      record: run.id, sound: false))
            case .pending, .partial, .unknown:
                break
            }
        }
        return notices
    }
}

// A gap can cover both a failure and its recovery. Only replay automatic runs
// that belonged to tracked endpoints at both ends of the gap.
struct HistoryWindow {
    var items: [Item] = []
    var truncated = false
    // Opening run of each incident to the first run of its group.
    var events: [Int:Int] = [:]

    struct Item: Decodable {
        let id, endpoint: Int
        let at: String
        let automatic: Bool
        let failure: String?
        var runState: String? = nil
        var asleep: Bool? = nil
    }
}

extension Incidents {
    mutating func checkpoint(_ readings: [Reading], at now: Date) {
        checkedAt = now
        seen = Dictionary(uniqueKeysWithValues: readings.map { ($0.endpoint.id, $0.endpoint.latest?.id ?? 0) })
    }

    mutating func replay(_ window: HistoryWindow, for readings: [Reading], at now: Date) -> Notice? {
        guard let start = checkedAt, let seen else { return nil }
        let active = Dictionary(uniqueKeysWithValues: readings.map { ($0.endpoint.id, $0.endpoint) })
        let events = window.items.filter {
            guard $0.automatic, let previous = seen[$0.endpoint],
                  let last = active[$0.endpoint]?.latest else { return false }
            return $0.id > previous && $0.id <= last.id
        }.sorted { $0.id < $1.id }
        var failed = 0, recovered = 0
        var record: Int?
        var lastTime = [Int:Date]()
        var gaps = Set<Int>()
        for event in events {
            let id = event.endpoint
            guard let time = Reading.date(event.at), let endpoint = active[id] else { continue }
            if time.timeIntervalSince(lastTime[id] ?? start) > Double(endpoint.minutes * 60 + 90) {
                gaps.insert(id)
            }
            lastTime[id] = time
            if event.runState == "UNKNOWN" {
                gaps.insert(id)
                continue
            }
            if event.failure == "BODY_TOO_LARGE" { continue }
            if event.failure != nil {
                if event.asleep == true { continue }
                if open[id] == nil {
                    if endpoint.failureCheckPending == true && event.id == endpoint.latest?.id { continue }
                    if join(id, event: window.events[event.id] ?? event.id, since: event.at) == 0 { failed += 1 }
                    record = event.id
                }
            } else if let since = open[id] {
                if leave(id, since: since) != nil { recovered += 1 }
                record = event.id
            }
        }
        for (id, endpoint) in active where seen[id] != nil {
            if now.timeIntervalSince(lastTime[id] ?? start) > Double(endpoint.minutes * 60 + 90) {
                gaps.insert(id)
            }
        }
        // First event in a truncated window may be the middle of the same failure streak.
        for (id, endpoint) in active {
            if let since = endpoint.automaticFailureSince, open[id] != nil { open[id] = since }
        }
        gapNote = window.truncated ? "일부 기록만 확인 · 관측 기록 보기" :
            gaps.isEmpty ? nil : "미관측 구간 · 경로 \(gaps.count)개 · 관측 기록 보기"
        checkpoint(readings, at: now)
        guard failed + recovered > 0 else { return nil }
        let minutes = max(1, Int(now.timeIntervalSince(start) / 60))
        let prefix = window.truncated ? "최근 일부 기록" : "지난 \(minutes)분"
        return Notice(title: "MAPI 자동 관측 요약", body: "\(prefix) · 장애 \(failed)건 · 복구 \(recovered)건",
                      record: record, sound: !open.isEmpty)
    }
}
