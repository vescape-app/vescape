import { RadioIndicator } from '@/components/controls/RadioIndicator'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { PROBLEM_REPORT_CATEGORIES } from '@/screens/report-problem/problemReportProtocol'
import { REPORT_CATEGORIES } from '@/screens/report-problem/reportCategories'
import type { ProblemReport } from '@/screens/report-problem/useProblemReport'

export function ProblemStep({ report }: { report: ProblemReport }) {
  return (
    <SettingsCard>
      {PROBLEM_REPORT_CATEGORIES.map((category) => {
        const meta = REPORT_CATEGORIES[category]
        return (
          <SettingsRow
            key={category}
            testID={`report-category-${category}`}
            icon={meta.icon}
            iconColor={meta.color}
            label={meta.label}
            hint={meta.hint}
            onPress={() => report.setCategory(category)}
            right={<RadioIndicator selected={report.category === category} accent={meta.color} />}
          />
        )
      })}
    </SettingsCard>
  )
}
