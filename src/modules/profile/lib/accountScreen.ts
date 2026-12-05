export type AccountScreenView = 'loading' | 'account' | 'signed-out'

export function accountScreenView({
  clerkLoaded,
  clerkSignedIn,
  deviceLinked,
}: {
  clerkLoaded: boolean
  clerkSignedIn: boolean
  deviceLinked: boolean
}): AccountScreenView {
  if (deviceLinked || clerkSignedIn) return 'account'
  return clerkLoaded ? 'signed-out' : 'loading'
}
