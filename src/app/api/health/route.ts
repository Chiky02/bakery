import { NextResponse } from "next/server";
import { readServerEnv } from "@/lib/server-env";
import { getServiceClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function GET() {
  const env = readServerEnv();
  let database = "not_checked";

  if (env.ok) {
    try {
      const supabase = getServiceClient();
      const { error } = await supabase.from("panaderias").select("id", { head: true }).limit(1);
      database = error ? "unhealthy" : "ok";
    } catch {
      database = "unhealthy";
    }
  }

  const ok = env.ok && database === "ok";
  const status = ok ? 200 : 503;

  return NextResponse.json(
    {
      ok,
      service: "panaderia-sissa",
      timestamp: new Date().toISOString(),
      checks: {
        configuration: env.ok ? "ok" : "missing_or_invalid",
        database,
      },
      ...(env.ok ? {} : { issues: env.issues.map((issue) => issue.field) }),
    },
    { status },
  );
}
