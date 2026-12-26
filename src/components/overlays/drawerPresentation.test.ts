import { expect, test } from 'bun:test'

import { createDrawerPresentation } from '@/components/overlays/drawerPresentation'

test('a native show event that arrives after the close does not block the next open', () => {
  const presentation = createDrawerPresentation()
  expect(presentation.open()).toBe('mount')
  presentation.closed()
  expect(presentation.nativeShown()).toBe(false)
  expect(presentation.open()).toBe('mount')
  expect(presentation.nativeShown()).toBe(true)
})

test('reopening during the exit resumes the drawer that is still on screen', () => {
  const presentation = createDrawerPresentation()
  presentation.open()
  presentation.nativeShown()
  expect(presentation.open()).toBe('resume')
  expect(presentation.nativeShown()).toBe(false)
})
