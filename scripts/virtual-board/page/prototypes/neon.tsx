import './neon.css'

import { AnatomyPrototype } from './neon-anatomy.tsx'
import { WorldPrototype } from './neon-world.tsx'
import type { PrototypeVariant } from './types.ts'

export const VARIANTS: PrototypeVariant[] = [
  { key: 'N1', name: 'Proving Ground', Component: WorldPrototype },
  { key: 'N2', name: 'Exploded Anatomy', Component: AnatomyPrototype },
]
