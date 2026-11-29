import './opus.css'

import { ConsoleVariant } from './opus-console.tsx'
import { ToyVariant } from './opus-toy.tsx'
import type { PrototypeVariant } from './types.ts'

export const VARIANTS: PrototypeVariant[] = [
  { key: 'O1', name: 'Console: type to inject, ride when idle', Component: ConsoleVariant },
  { key: 'O2', name: 'Toy box: grab, tilt, drop and snip', Component: ToyVariant },
]
