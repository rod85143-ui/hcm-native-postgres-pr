import type { Metadata } from "next"
import OrgChart from "@/components/OrgChart"
import { getOrgTree } from "@/lib/data"

export const metadata: Metadata = {
  title: "Org Chart · Premium BPO HCM",
  description: "Interactive reporting hierarchy for Premium BPO Solutions.",
}

export default async function OrgChartPage() {
  const roots = await getOrgTree()
  return <OrgChart roots={roots} />
}
