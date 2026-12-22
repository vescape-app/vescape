/**
 * @parity /modules/vescape-core/ios/appstatus/AppStatusCoordinator.swift `serverBaseUrl`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatusCoordinator.kt `serverBaseUrl`
 */
export const SERVER_URL = process.env.EXPO_PUBLIC_SERVER_URL ?? 'https://api.vescape.app'

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/RideTogetherOnlineGate.kt `webSocketUrl`
 * @parity /modules/vescape-core/ios/ridetogether/RideTogetherOnlineGate.swift `webSocketUrl`
 */
export function toRideTogetherWebSocketUrl(serverUrl: string) {
  return `${serverUrl.replace(/^http/, 'ws').replace(/\/+$/, '')}/ws/ride-together`
}

export const SERVER_WS_URL = toRideTogetherWebSocketUrl(SERVER_URL)
