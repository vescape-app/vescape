export function odometerWheelPosition(steps: number, wheel: number): number {
  'worklet'
  let position = ((steps % 10) + 10) % 10
  for (let k = 1; k <= wheel; k++) {
    const carry = position > 9 ? position - 9 : 0
    position = (Math.floor(steps / 10 ** k) % 10) + carry
  }
  return position
}
