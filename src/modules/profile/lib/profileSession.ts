interface ProfileSession {
  status: string
  expireAt: Date
  abandonAt: Date
}

export function profileSessionAction(
  opened: ProfileSession | null,
  current: ProfileSession | null | undefined,
  finishing: boolean,
  nowMs: number,
) {
  if (finishing || current !== null) return 'wait'
  if (
    !opened ||
    opened.status === 'expired' ||
    opened.status === 'abandoned' ||
    opened.expireAt.getTime() <= nowMs ||
    opened.abandonAt.getTime() <= nowMs
  )
    return 'leave'
  return 'revoke'
}
