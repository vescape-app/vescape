import { withPodTargetExtension } from '@bacons/apple-targets/build/with-pod-target-extension'
import { describe, expect, it } from 'bun:test'

const watch = { name: 'VescapeWatch', podsFile: 'watch/watchos/pods.rb' }
const widget = { name: 'RideWidget', podsFile: 'targets/widget/pods.rb' }

const base = `target 'Vescape' do
  use_expo_modules!
end
`

const globBlock = `# apple-targets-extension-loader -- Dynamic loading of target configurations
Dir.glob(File.join(__dir__, '..', 'targets', '**', 'pods.rb')).each do |target_file|
  target_name = File.basename(File.dirname(target_file))
  target target_name do
    # Create a new binding with access to necessary methods and variables
    target_binding = binding
    target_binding.local_variable_set(:podfile_properties, podfile_properties)

    # Evaluate the target file content in the new binding
    eval(File.read(target_file), target_binding, target_file)
  end
end
`

const after = `
post_integrate do |installer|
  puts installer
end
`

type PodfileMod = (config: object) => Promise<{ modResults: { contents: string } }>

async function podfile(contents: string, podTargets: (typeof watch)[]) {
  const config = withPodTargetExtension({ name: 'Vescape', slug: 'vescape' }, podTargets) as {
    mods?: { ios?: { podfile?: PodfileMod } }
  }
  const mod = config.mods?.ios?.podfile
  if (!mod) throw new Error('No Podfile mod')
  const result = await mod({ ...config, modRequest: {}, modResults: { contents } })
  return result.modResults.contents
}

describe('withPodTargetExtension', () => {
  it('adds one block to a Podfile without it and changes nothing the second time', async () => {
    const added = await podfile(base, [watch])

    expect(added).toStartWith(base)
    expect(added).toContain('"VescapeWatch" => "watch/watchos/pods.rb"')
    expect(await podfile(added, [watch])).toBe(added)
  })

  it('replaces the original glob block in place', async () => {
    const block = (await podfile('', [watch])).trimStart()

    expect(await podfile(`${base}\n\n${globBlock}${after}`, [watch])).toBe(
      `${base}\n\n${block}${after}`,
    )
  })

  it('updates a block that lists other targets', async () => {
    const old = `${await podfile(base, [widget])}${after}`
    const updated = await podfile(old, [widget, watch])

    expect(updated).toBe(`${await podfile(base, [widget, watch])}${after}`)
    expect(updated.match(/apple-targets-extension-loader/g)).toHaveLength(1)
  })

  it('removes either block once no target has pods', async () => {
    const current = await podfile(base, [watch])

    expect(await podfile(`${base}\n\n${globBlock}${after}`, [])).toBe(`${base}\n\n${after}`)
    expect((await podfile(current, [])).trimEnd()).toBe(base.trimEnd())
    expect(await podfile(base, [])).toBe(base)
  })
})
