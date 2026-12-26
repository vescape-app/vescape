import type { ReactNode } from 'react'

import { Card } from '@/components/base/Card'

export function SettingsCard({ children }: { children: ReactNode }) {
  return <Card divided>{children}</Card>
}
