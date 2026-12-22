require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'VescapeCore'
  s.version        = package['version']
  s.summary        = 'Device-free Vescape board core'
  s.description    = 'Device-free Vescape board core'
  s.license        = 'MIT'
  s.author         = 'vescape'
  s.homepage       = 'https://github.com/vescape'
  s.platforms      = { :ios => '17.0', :watchos => '10.0' }
  s.swift_version  = '5.9'
  s.source         = { :git => '' }

  s.static_framework = true
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = '**/*.swift'
  s.exclude_files = '**/*Tests.swift'

  s.resource_bundles = {
    'VescapeCoreResources' => ['refloat-field-overlay.json']
  }

  s.test_spec 'Tests' do |test_spec|
    test_spec.source_files = '**/*Tests.swift'
  end
end
