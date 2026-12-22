import React, { useState } from 'react'
import { Box, render, Text, useApp, useInput } from 'ink'

import { Hint, isEnter, Menu } from '../release/ui'

interface SelectOption<T extends string> {
  value: T
  label: string
}

function SelectPrompt<T extends string>({
  title,
  options,
  finish,
}: {
  title: string
  options: readonly SelectOption<T>[]
  finish: (value: T) => void
}) {
  const { exit } = useApp()
  const [index, setIndex] = useState(0)
  useInput((input, key) => {
    const nextIndex = key.upArrow
      ? (index - 1 + options.length) % options.length
      : key.downArrow
        ? (index + 1) % options.length
        : index
    if (isEnter(input, key)) {
      finish(options[nextIndex].value)
      exit()
    } else if (key.upArrow || key.downArrow) {
      setIndex(nextIndex)
    } else if (key.escape) {
      exit()
    }
  })
  return (
    <Box flexDirection="column">
      <Text bold>{title}</Text>
      <Menu
        items={options.map((option) => ({ key: option.value, label: option.label }))}
        index={index}
      />
      <Hint>↑/↓ · Enter selects · Esc cancels</Hint>
    </Box>
  )
}

export async function selectPrompt<T extends string>(
  title: string,
  options: readonly SelectOption<T>[],
): Promise<T> {
  let selected: T | undefined
  const instance = render(
    <SelectPrompt title={title} options={options} finish={(value) => (selected = value)} />,
  )
  await instance.waitUntilExit()
  instance.clear()
  instance.unmount()
  if (selected === undefined) throw new Error('Selection cancelled')
  return selected
}

interface ChecklistOption<T extends string> extends SelectOption<T> {
  unchecked: string
}

function ChecklistPrompt<T extends string>({
  title,
  options,
  finish,
}: {
  title: string
  options: readonly ChecklistOption<T>[]
  finish: (values: T[]) => void
}) {
  const { exit } = useApp()
  const [index, setIndex] = useState(0)
  const [checked, setChecked] = useState<ReadonlySet<T>>(
    () => new Set(options.map((option) => option.value)),
  )
  useInput((input, key) => {
    if (isEnter(input, key)) {
      finish(options.map((option) => option.value).filter((value) => checked.has(value)))
      exit()
    } else if (key.upArrow) {
      setIndex((current) => (current - 1 + options.length) % options.length)
    } else if (key.downArrow) {
      setIndex((current) => (current + 1) % options.length)
    } else if (input === ' ') {
      const next = new Set(checked)
      if (!next.delete(options[index].value)) next.add(options[index].value)
      setChecked(next)
    } else if (key.escape) {
      exit()
    }
  })
  return (
    <Box flexDirection="column">
      <Text bold>{title}</Text>
      <Menu
        items={options.map((option) => ({
          key: option.value,
          label: `${checked.has(option.value) ? '[x]' : '[ ]'} ${option.label}`,
          detail: checked.has(option.value) ? undefined : option.unchecked,
        }))}
        index={index}
      />
      <Hint>↑/↓ · Space toggles · Enter continues · Esc cancels</Hint>
    </Box>
  )
}

export async function checklistPrompt<T extends string>(
  title: string,
  options: readonly ChecklistOption<T>[],
): Promise<T[]> {
  let selected: T[] | undefined
  const instance = render(
    <ChecklistPrompt title={title} options={options} finish={(values) => (selected = values)} />,
  )
  await instance.waitUntilExit()
  instance.clear()
  instance.unmount()
  if (selected === undefined) throw new Error('Selection cancelled')
  return selected
}

function TextPrompt({ title, finish }: { title: string; finish: (value: string | null) => void }) {
  const { exit } = useApp()
  const [value, setValue] = useState('')
  useInput((input, key) => {
    if (isEnter(input, key) && value.trim()) {
      finish(value.trim())
      exit()
    } else if (key.escape) {
      finish(null)
      exit()
    } else if (key.backspace || key.delete) {
      setValue((current) => current.slice(0, -1))
    } else if (input && !key.ctrl && !key.meta) {
      setValue((current) => current + input)
    }
  })
  return (
    <Box flexDirection="column">
      <Text bold>{title}</Text>
      <Text>
        › <Text color="cyan">{value || ' '}</Text>
      </Text>
      <Text dimColor>Enter submits · Esc cancels</Text>
    </Box>
  )
}

export async function textPrompt(title: string): Promise<string | null> {
  let result: string | null | undefined
  const instance = render(<TextPrompt title={title} finish={(value) => (result = value)} />)
  await instance.waitUntilExit()
  instance.clear()
  instance.unmount()
  return result ?? null
}
