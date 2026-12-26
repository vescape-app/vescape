import type { TextStyle } from 'react-native'

import type { FontWeight } from '@/constants/theme'

export type TextVariantStyle = Omit<TextStyle, 'fontWeight'> & {
  fontSize: number
  fontWeight: FontWeight
}

export const textVariants = {
  hero: { fontSize: 28, fontWeight: '700' },
  title: { fontSize: 20, fontWeight: '700' },
  heading: { fontSize: 16, fontWeight: '700' },
  label: { fontSize: 15, fontWeight: '600' },
  body: { fontSize: 14, fontWeight: '500' },
  detail: { fontSize: 13, fontWeight: '500' },
  paragraph: { fontSize: 13, fontWeight: '500', lineHeight: 19 },
  hint: { fontSize: 12, fontWeight: '500' },
  note: { fontSize: 12, fontWeight: '500', lineHeight: 17 },
  caption: { fontSize: 11, fontWeight: '500' },
  micro: { fontSize: 10, fontWeight: '600' },
  section: {
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
} as const satisfies Record<string, TextVariantStyle>

export type TextVariant = keyof typeof textVariants
