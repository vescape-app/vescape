#!/usr/bin/env bun
import { checkServerContracts } from './serverContracts'

try {
  await checkServerContracts()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
