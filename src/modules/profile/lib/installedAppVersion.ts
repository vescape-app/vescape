import Constants from 'expo-constants'

export function installedAppVersion(): string {
  const version = Constants.expoConfig?.version
  if (!version) throw new Error('Installed app version is unavailable')
  return version
}
