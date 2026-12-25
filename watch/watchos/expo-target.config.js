/** @type {import('@bacons/apple-targets').Config} */
module.exports = (config) => ({
  type: 'watch',
  name: 'VescapeWatch',
  displayName: 'Vescape',
  bundleIdentifier: '.watchkitapp',
  icon: './icon.png',
  deploymentTarget: '10.0',
  frameworks: [
    'AVFoundation',
    'CoreBluetooth',
    'CoreLocation',
    'HealthKit',
    'WatchConnectivity',
    'WatchKit',
    'WidgetKit',
  ],
  entitlements: {
    'com.apple.developer.healthkit': true,
    'com.apple.security.application-groups': [`group.${config.ios.bundleIdentifier}.watch`],
  },
})
