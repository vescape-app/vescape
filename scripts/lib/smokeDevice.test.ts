import { expect, test } from 'bun:test'
import { companionAssociationId } from './smokeDevice.ts'

const ADDRESS = '02:3E:BB:36:0B:96'

test.each([
  [
    'Association{mId=12, mUserId=0, mPackageName=app.vescape, mDeviceMacAddress=02:3e:bb:36:0b:96}',
    '12',
  ],
  ['app.vescape 02:3e:bb:36:0b:96 1', '1'],
  ['app.vescape 02:3e:bb:36:0b:97 3\napp.vescape 02:3e:bb:36:0b:96 4\n', '4'],
  ['app.vescape 02:3e:bb:36:0b:97 3', null],
])('reads the association id from %s', (list, id) => {
  expect(companionAssociationId(list, ADDRESS)).toBe(id)
})
