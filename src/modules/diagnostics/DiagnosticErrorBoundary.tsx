import * as Sentry from '@sentry/react-native'
import Constants from 'expo-constants'
import * as Updates from 'expo-updates'
import { Component, type ErrorInfo, type PropsWithChildren } from 'react'
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'

import { theme } from '@/constants/theme'
import { crashReportUrl } from '@/modules/diagnostics/lib/crashReportUrl'
import { reportUiError } from '@/modules/diagnostics/uiDiagnostics'

interface BoundaryState {
  error: Error | null
  eventId: string | null
}

function safely<T>(run: () => T): T | undefined {
  try {
    return run()
  } catch {
    return undefined
  }
}

export class DiagnosticErrorBoundary extends Component<PropsWithChildren, BoundaryState> {
  state: BoundaryState = { error: null, eventId: null }

  static getDerivedStateFromError(error: Error): Partial<BoundaryState> {
    return { error }
  }

  componentDidCatch(error: Error, _info: ErrorInfo) {
    safely(() => reportUiError(error, 'root_layout'))
    this.setState({ eventId: safely(() => Sentry.captureException(error)) ?? null })
  }

  private reload = () => {
    Updates.reloadAsync().catch((error: unknown) =>
      safely(() => reportUiError(error, 'crash_fallback_reload')),
    )
  }

  private report = () => {
    const url = crashReportUrl({
      error: this.state.error ? `${this.state.error.name}: ${this.state.error.message}` : '',
      sentryEventId: this.state.eventId,
      appVersion: Constants.expoConfig?.version ?? null,
      platform: Platform.OS,
    })
    Linking.openURL(url).catch((error: unknown) =>
      safely(() => reportUiError(error, 'crash_fallback_report')),
    )
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <View style={styles.container}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.ring}>
            <Text style={styles.ringMark}>!</Text>
          </View>
          <Text style={styles.title}>Vescape ran into a problem</Text>
          <Text style={styles.body}>
            Something broke while loading the app. Reloading usually fixes it. If it keeps
            happening, send a report so we can fix it.
          </Text>
          <View style={styles.code}>
            <Text style={styles.codeText} selectable>
              {`${error.name}: ${error.message}`}
            </Text>
          </View>
          <Pressable style={[styles.button, styles.primary]} onPress={this.reload}>
            <Text style={styles.primaryLabel}>Reload app</Text>
          </Pressable>
          <Pressable style={[styles.button, styles.secondary]} onPress={this.report}>
            <Text style={styles.secondaryLabel}>Report problem</Text>
          </Pressable>
        </ScrollView>
      </View>
    )
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.neutral.bg,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'stretch',
    padding: 24,
    paddingTop: 56,
    paddingBottom: 40,
    gap: 14,
  },
  ring: {
    alignSelf: 'center',
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 3,
    borderColor: theme.palette.red.color,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  ringMark: {
    color: theme.palette.red.color,
    fontSize: 34,
    fontWeight: '800',
  },
  title: {
    color: theme.neutral.textPrimary,
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'center',
  },
  body: {
    color: theme.neutral.textSecondary,
    fontSize: 15,
    lineHeight: 21,
    textAlign: 'center',
  },
  code: {
    backgroundColor: theme.neutral.surface,
    borderColor: theme.neutral.border,
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
  },
  codeText: {
    color: theme.neutral.textSecondary,
    fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
    fontSize: 12,
  },
  button: {
    borderRadius: 999,
    paddingVertical: 14,
    alignItems: 'center',
    borderWidth: 1,
  },
  primary: {
    backgroundColor: theme.palette.cyan.bg,
    borderColor: theme.palette.cyan.border,
  },
  primaryLabel: {
    color: theme.palette.cyan.text,
    fontSize: 16,
    fontWeight: '700',
  },
  secondary: {
    backgroundColor: theme.control.background,
    borderColor: theme.control.border,
  },
  secondaryLabel: {
    color: theme.control.text,
    fontSize: 16,
    fontWeight: '700',
  },
})
