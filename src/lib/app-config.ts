export function isLocalDemoMode(): boolean {
  return process.env.NODE_ENV === "development" && process.env.HCM_DEMO_MODE === "true"
}
