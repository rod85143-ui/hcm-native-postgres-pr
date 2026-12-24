// HCM-T13 test setup.
// Resend reads its API key once at module load time (src/lib/notifications.ts),
// so it must be configured before any test module is imported. This is a fake
// test-only key - never a real secret.
process.env.RESEND_API_KEY = "test-resend-key"
process.env.RESENT_API_KEY = "test-resend-key"
process.env.FROM_EMAIL = "onboarding@resend.dev"
