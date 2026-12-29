import type { Metadata } from "next"
import OrgChart from "@/components/OrgChart"
import { getDirectory, getOrgTree, getVisibilityScope } from "@/lib/data"

export const metadata: Metadata = {
  title: "Org Chart · Premium BPO HCM",
  description: "Interactive reporting hierarchy for Premium BPO Solutions.",
}

export default async function OrgChartPage() {
  const [roots, scope, directory] = await Promise.all([
    getOrgTree(),
    getVisibilityScope(),
    getDirectory(),
  ])
  return (
    <OrgChart
      roots={roots}
      fullAccess={scope.fullAccess}
      allowedIds={[...scope.allowedIds]}
      isHrAdmin={scope.isHrAdmin}
      employeeOptions={directory.map((p) => ({
        id: p.id,
        label: `${p.employee_code} · ${p.full_name} — ${p.title}`,
      }))}
    />
  )
}
