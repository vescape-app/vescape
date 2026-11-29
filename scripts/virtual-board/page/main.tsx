import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { CurrentLayout } from './app.tsx'
import { PROTOTYPE_VARIANTS } from './prototypes/index.ts'

const VARIANTS = [
  { key: 'current', name: 'Current layout', Component: CurrentLayout },
  ...PROTOTYPE_VARIANTS,
]

function readVariant(): string {
  return new URLSearchParams(location.search).get('variant') ?? 'current'
}

function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  )
}

function PrototypeSwitcher(props: { current: string; onChange: (key: string) => void }) {
  const index = Math.max(
    0,
    VARIANTS.findIndex((variant) => variant.key === props.current),
  )
  const step = (by: number) =>
    props.onChange(VARIANTS[(index + by + VARIANTS.length) % VARIANTS.length].key)
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (isEditable(event.target) || !event.altKey) return
      if (event.key === 'ArrowLeft') step(-1)
      if (event.key === 'ArrowRight') step(1)
    }
    addEventListener('keydown', down)
    return () => removeEventListener('keydown', down)
  })
  const variant = VARIANTS[index]
  return (
    <div className="prototype-switcher" onMouseDown={(event) => event.preventDefault()}>
      <button
        disabled={VARIANTS.length < 2}
        onClick={() => step(-1)}
        title="Previous variant (Alt+←)"
      >
        ‹
      </button>
      <span>
        <b>{variant.key}</b> — {variant.name}{' '}
        <small>
          {index + 1}/{VARIANTS.length}
        </small>
      </span>
      <button disabled={VARIANTS.length < 2} onClick={() => step(1)} title="Next variant (Alt+→)">
        ›
      </button>
    </div>
  )
}

function Root() {
  const [key, setKey] = useState(readVariant)
  const change = (next: string) => {
    const url = new URL(location.href)
    url.searchParams.set('variant', next)
    history.replaceState(null, '', url)
    setKey(next)
  }
  const variant = VARIANTS.find((candidate) => candidate.key === key) ?? VARIANTS[0]
  const { Component } = variant
  return (
    <>
      <Component key={variant.key} />
      <PrototypeSwitcher current={variant.key} onChange={change} />
    </>
  )
}

createRoot(document.getElementById('root')!).render(<Root />)
