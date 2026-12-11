import type { Metadata } from "next"
import DirectoryClient from "@/components/DirectoryClient"
import { getDirectory } from "@/lib/data"

export const metadata: Metadata = {
  title: "Directory · Premium BPO HCM",
  description: "Search and filter the Premium BPO Solutions employee directory.",
}

export default async function DirectoryPage() {
  const profiles = await getDirectory()
  return <DirectoryClient profiles={profiles} />
}
