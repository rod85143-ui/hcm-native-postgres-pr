import type { Metadata } from "next"
import LoginForm from "@/components/LoginForm"

export const metadata: Metadata = {
  title: "Sign in · Premium BPO HCM",
  description: "Sign in to the Premium BPO Solutions HCM platform.",
}

export default function LoginPage() {
  return <LoginForm />
}
