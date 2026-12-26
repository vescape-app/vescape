import type { ReactNode, Ref } from 'react'
import { View, type ScrollView, type ScrollViewProps } from 'react-native'

import { PageScrollView } from '@/components/base/PageScrollView'
import { PageFooterClearance } from '@/components/base/usePageScroll'
import {
  FLOATING_ACTION_CLEARANCE,
  FLOATING_ACTION_STATUS_CLEARANCE,
  FloatingAction,
  type FloatingActionStatus,
} from '@/components/controls/FloatingAction'
import { theme, type Space } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'

interface PageFrameProps {
  children: ReactNode
  footer?: ReactNode
  footerStatus?: FloatingActionStatus
}

interface ScrollingPageProps extends PageFrameProps, Omit<ScrollViewProps, 'children' | 'style'> {
  scroll?: true
  centered?: boolean
  padding?: Space
  gap?: Space
  ref?: Ref<ScrollView>
}

interface StaticPageProps extends PageFrameProps {
  scroll: false
}

export type PageProps = ScrollingPageProps | StaticPageProps

export function Page(props: PageProps) {
  const styles = useStyles()
  const { footer, footerStatus } = props
  const clearance = footerStatus
    ? FLOATING_ACTION_STATUS_CLEARANCE
    : footer
      ? FLOATING_ACTION_CLEARANCE
      : undefined
  return (
    <View style={styles.page}>
      <PageFooterClearance value={clearance}>
        {props.scroll === false ? props.children : <PageContent {...props} />}
      </PageFooterClearance>
      {footer || footerStatus ? (
        <FloatingAction status={footerStatus}>{footer}</FloatingAction>
      ) : null}
    </View>
  )
}

function PageContent({
  scroll: _scroll,
  centered,
  padding = centered ? 'lg' : 'md',
  gap = 'md',
  footer: _footer,
  footerStatus: _footerStatus,
  contentContainerStyle,
  children,
  ...props
}: ScrollingPageProps) {
  const styles = useStyles()
  return (
    <PageScrollView
      {...props}
      contentContainerStyle={[
        { padding: theme.space[padding], gap: theme.space[gap] },
        centered ? styles.centered : styles.end,
        contentContainerStyle,
      ]}
    >
      {children}
    </PageScrollView>
  )
}

const useStyles = createThemedStyles((t) => ({
  page: {
    flex: 1,
    backgroundColor: t.neutral.bg,
  },
  end: {
    paddingBottom: 40,
  },
  centered: {
    flexGrow: 1,
    justifyContent: 'center',
  },
}))
