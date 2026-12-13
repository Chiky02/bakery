import { z } from "zod";

const serverEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  NEXT_PUBLIC_SITE_URL: z.string().url().optional(),
  NEXT_PUBLIC_VERCEL_PROD_ORIGIN: z.string().url().optional(),
  OCR_ENABLED: z.enum(["true", "false", "1", "0"]).optional(),
  OCR_PROVIDER: z.enum(["openai", "gemini"]).optional(),
  OCR_API_KEY: z.string().optional(),
  OCR_MODEL: z.string().optional(),
});

export function readServerEnv() {
  const parsed = serverEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    return {
      ok: false as const,
      issues: parsed.error.issues.map((issue) => ({
        field: issue.path.join("."),
        message: issue.message,
      })),
    };
  }

  const enabled = parsed.data.OCR_ENABLED === "true" || parsed.data.OCR_ENABLED === "1";
  if (enabled && !parsed.data.OCR_API_KEY) {
    return {
      ok: false as const,
      issues: [{ field: "OCR_API_KEY", message: "Es obligatorio cuando OCR_ENABLED está activo" }],
    };
  }

  return { ok: true as const, env: parsed.data };
}
