import { useRouter } from 'expo-router'
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  NotePencilIcon,
  PackageIcon,
  PaperPlaneTiltIcon,
  WarningCircleIcon,
} from 'phosphor-react-native'
import { useEffect, useRef } from 'react'
import {
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  type ScrollView,
  StyleSheet,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { Button } from '@/components/base/Button'
import { PageScrollView } from '@/components/base/PageScrollView'
import { Text } from '@/components/base/Text'
import { WizardProgress, type WizardProgressStep } from '@/components/base/WizardProgress'
import { theme } from '@/constants/theme'
import { DetailsStep } from '@/screens/report-problem/DetailsStep'
import { IncludeStep } from '@/screens/report-problem/IncludeStep'
import { ProblemStep } from '@/screens/report-problem/ProblemStep'
import { ReportStatusView } from '@/screens/report-problem/ReportStatusView'
import { useProblemReport, type ReportStep } from '@/screens/report-problem/useProblemReport'

const STEPS: WizardProgressStep[] = [
  { key: 'problem', label: 'Problem', icon: WarningCircleIcon, color: theme.palette.orange.color },
  { key: 'details', label: 'Details', icon: NotePencilIcon, color: theme.palette.sky.color },
  { key: 'include', label: 'Include', icon: PackageIcon, color: theme.palette.violet.color },
  { key: 'send', label: 'Send', icon: PaperPlaneTiltIcon, color: theme.palette.green.color },
]

const STEP_COPY: Record<ReportStep, { title: string; lead: string | null; blocked: string }> = {
  0: {
    title: "What's the problem?",
    lead: null,
    blocked: 'Pick the area closest to your problem.',
  },
  1: { title: 'Tell us what happened', lead: null, blocked: 'Describe what happened to continue.' },
  2: {
    title: 'What should we include?',
    lead: 'These help us see what your phone and board were doing. You can send without them.',
    blocked: '',
  },
}

export function ReportProblemScreen() {
  const router = useRouter()
  const report = useProblemReport()
  const scrollRef = useRef<ScrollView>(null)
  const { step, setStep, phase, cancel, backToForm } = report
  const copy = STEP_COPY[step]
  const canContinue =
    step === 0 ? report.category != null : step === 1 ? report.message.trim() !== '' : true

  useEffect(() => {
    scrollRef.current?.scrollTo({ y: 0, animated: false })
  }, [step, phase.kind])

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (phase.kind === 'uploading') {
        cancel()
        return true
      }
      if (phase.kind === 'error') {
        backToForm()
        return true
      }
      if (phase.kind === 'form' && step > 0) {
        setStep((step - 1) as ReportStep)
        return true
      }
      return false
    })
    return () => subscription.remove()
  }, [backToForm, cancel, phase.kind, setStep, step])

  const next = () => {
    if (!canContinue) return
    if (step < 2) setStep((step + 1) as ReportStep)
    else void report.send()
  }

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <SafeAreaView style={styles.flex} edges={['bottom']}>
        <PageScrollView
          ref={scrollRef}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          <WizardProgress steps={STEPS} step={phase.kind === 'form' ? step : STEPS.length - 1} />
          {phase.kind === 'form' ? (
            <>
              <View style={styles.heading}>
                <Text style={styles.title}>{copy.title}</Text>
                {copy.lead ? <Text style={styles.lead}>{copy.lead}</Text> : null}
              </View>
              {step === 0 ? <ProblemStep report={report} /> : null}
              {step === 1 ? <DetailsStep report={report} /> : null}
              {step === 2 ? <IncludeStep report={report} /> : null}
            </>
          ) : (
            <ReportStatusView
              phase={phase}
              onCancel={report.cancel}
              onRetry={() => void report.send()}
              onBackToForm={report.backToForm}
              onDone={() => router.back()}
            />
          )}
        </PageScrollView>
        {phase.kind === 'form' ? (
          <View style={styles.footer}>
            {!canContinue ? <Text style={styles.hint}>{copy.blocked}</Text> : null}
            <View style={styles.footerRow}>
              {step > 0 ? (
                <Button
                  label="Back"
                  icon={ArrowLeftIcon}
                  variant="secondary"
                  size="lg"
                  onPress={() => setStep((step - 1) as ReportStep)}
                />
              ) : null}
              <Button
                testID="report-next"
                label={step === 2 ? 'Send report' : 'Next'}
                icon={step === 2 ? PaperPlaneTiltIcon : ArrowRightIcon}
                iconPosition={step === 2 ? 'left' : 'right'}
                accent={theme.palette.cyan.color}
                size="lg"
                disabled={!canContinue}
                onPress={next}
                style={styles.footerButton}
              />
            </View>
          </View>
        ) : null}
      </SafeAreaView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
    backgroundColor: theme.neutral.bg,
  },
  content: {
    padding: 16,
    gap: 16,
  },
  heading: {
    gap: 6,
  },
  title: {
    color: theme.neutral.textPrimary,
    fontSize: 22,
    fontWeight: '800',
  },
  lead: {
    color: theme.neutral.textSecondary,
    fontSize: 14,
    lineHeight: 20,
  },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 12,
    gap: 8,
  },
  hint: {
    color: theme.neutral.textMuted,
    fontSize: 12,
    textAlign: 'center',
  },
  footerRow: {
    flexDirection: 'row',
    gap: 10,
  },
  footerButton: {
    flex: 1,
  },
})
