import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/api/ApiResult.kt `ApiResult`
enum ApiResult<T> {
  case ok(T)
  case unauthorized
  case forbidden
  case notFound
  case invalid(String, status: Int = 400, headers: [String: String] = [:])
  case malformed(String)
  case unavailable(String, status: Int? = nil)
  case cancelled
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/api/ApiResult.kt `HttpMethod`
enum HttpMethod: String {
  case get = "GET"
  case post = "POST"
  case patch = "PATCH"
  case put = "PUT"
  case delete = "DELETE"

  var idempotent: Bool { self != .post && self != .patch }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/api/ApiResult.kt `AuthMode`
enum AuthMode {
  case required
  case optional
  case bearer(String)
}

extension AuthMode {
  var rejectsStoredCredential: Bool {
    if case .required = self { return true }
    return false
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/api/ApiResult.kt `ApiRequest`
struct ApiRequest {
  let method: HttpMethod
  let url: String
  let headers: [String: String]
  let body: String?
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/api/ApiResult.kt `ApiResponse`
struct ApiResponse {
  let status: Int
  let body: String
  let headers: [String: String]

  init(status: Int, body: String, headers: [String: String] = [:]) {
    self.status = status
    self.body = body
    self.headers = headers
  }

  func header(_ name: String) -> String? {
    let target = name.lowercased()
    if let direct = headers[target] { return direct }
    return headers.first { $0.key.lowercased() == target }?.value
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/api/ApiResult.kt `ApiTransport`
protocol ApiTransport: Sendable {
  func execute(_ request: ApiRequest) async throws -> ApiResponse
}
