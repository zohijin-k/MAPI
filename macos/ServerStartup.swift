import AppKit

// Run only for an explicit dashboard request. Periodic monitoring never
// launches Docker or restarts containers the user chose to stop.
@MainActor
struct ServerStartup {
    enum Status { case ready, offline, waiting, wrongService }
    var probe: () async -> Status
    var startDocker: () async -> String?
    var pause: () async throws -> Void = { try await Task.sleep(nanoseconds: 1_000_000_000) }
    var timeout: TimeInterval = 90

    static func local(_ api: LocalAPI) -> Self {
        Self(probe: { await api.health() }, startDocker: {
            let id = "com.docker.docker"
            if !NSRunningApplication.runningApplications(withBundleIdentifier: id).isEmpty {
                return nil
            }
            let workspace = NSWorkspace.shared
            guard let url = workspace.urlForApplication(withBundleIdentifier: id) else {
                return "Docker Desktop을 찾을 수 없어요. Docker Desktop을 설치하거나 MAPI 서버를 직접 실행해 주세요."
            }
            let config = NSWorkspace.OpenConfiguration()
            config.activates = false
            config.addsToRecentItems = false
            config.hides = true
            do {
                _ = try await workspace.openApplication(at: url, configuration: config)
                return nil
            } catch {
                return "Docker Desktop을 열지 못했어요. Docker를 직접 열어 안내를 확인한 뒤 다시 시도해 주세요."
            }
        })
    }

    func prepare(progress: (String) -> Void) async -> String? {
        let deadline = ProcessInfo.processInfo.systemUptime + timeout
        var attempted = false
        while !Task.isCancelled {
            switch await probe() {
            case .ready: return nil
            case .wrongService:
                return "이 포트에서 MAPI를 확인하지 못했어요. 서버와 앱의 포트가 같은지 확인해 주세요."
            case .offline where !attempted:
                guard !Task.isCancelled else { return nil }
                attempted = true
                progress("Docker Desktop을 준비하고 있어요.")
                if let error = await startDocker() { return error }
            case .offline, .waiting: break
            }
            progress("MAPI 서버가 준비되면 자동으로 열려요.")
            if ProcessInfo.processInfo.systemUptime >= deadline { break }
            do { try await pause() } catch { return nil }
        }
        return "Docker Desktop에서 mapi-v2의 서버와 DB가 실행 중인지 확인한 뒤 다시 시도해 주세요."
    }
}
