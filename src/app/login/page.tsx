import type { Metadata } from "next"
import LoginForm from "@/components/LoginForm"
import { isLocalDemoMode } from "@/lib/app-config"

export const metadata: Metadata = {
  title: "Sign in · Premium BPO HCM",
  description: "Sign in to the Premium BPO Solutions HCM platform.",
}

export default function LoginPage() {
  return <LoginForm demoModeEnabled={isLocalDemoMode()} />
}
