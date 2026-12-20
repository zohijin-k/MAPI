import Foundation

final class LocalAPI: NSObject, URLSessionTaskDelegate {
    let base: URL

    init(port: UInt16) {
        base = URL(string: "http://127.0.0.1:\(port)/")!
    }

    func link(_ record: Int?) -> URL {
        let route = record.map { "observation/\($0)" } ?? "overview"
        return URL(string: "#" + route, relativeTo: base)!.absoluteURL
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 5
        config.timeoutIntervalForResource = 8
        config.connectionProxyDictionary = [:]
        config.httpShouldSetCookies = false
        config.urlCache = nil
        return URLSession(configuration: config)
    }()

    func read() async throws -> Dashboard {
        let (data, response) = try await Self.session.data(from: base.appendingPathComponent("api/monitor"), delegate: self)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return try JSONDecoder().decode(Dashboard.self, from: data)
    }
}

extension LocalAPI {
    // Freeze pagination at the dashboard snapshot. Cap local catch-up work
    // after long absences and explicitly label an incomplete summary.
    func history(since date: Date, through maxID: Int) async throws -> HistoryWindow {
        struct Page: Decodable { let items: [HistoryWindow.Item]; let total: Int }
        var window = HistoryWindow()
        let stamp = ISO8601DateFormatter().string(from: date.addingTimeInterval(-300))
        for page in 0..<10 {
            var request = URLComponents(url: base.appendingPathComponent("api/monitor/history"), resolvingAgainstBaseURL: false)!
            request.queryItems = [URLQueryItem(name: "from", value: stamp),
                                  URLQueryItem(name: "maxId", value: String(maxID)),
                                  URLQueryItem(name: "size", value: "30"),
                                  URLQueryItem(name: "page", value: String(page)),
                                  URLQueryItem(name: "withTotal", value: "true")]
            let (data, response) = try await Self.session.data(from: request.url!, delegate: self)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
            let chunk = try JSONDecoder().decode(Page.self, from: data)
            window.items += chunk.items
            if window.items.count >= chunk.total { return window }
        }
        window.truncated = true
        return window
    }
}
