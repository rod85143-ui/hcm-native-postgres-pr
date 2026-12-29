import type { Metadata } from "next"
import EssDashboard from "@/components/EssDashboard"
import { getDashboardData } from "@/lib/data"

export const metadata: Metadata = {
  title: "ESS Dashboard · Premium BPO HCM",
}

export default async function DashboardPage() {
  const data = await getDashboardData()

  return (
    <EssDashboard
      data={data}
      referenceDate={new Date().toISOString().slice(0, 10)}
    />
  )
}
