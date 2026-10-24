import type { NextRequest } from "next/server";
import { guardAndRun } from "@backend/lib/whatsapp/guard";
import { getInboxMetrics } from "@backend/lib/whatsapp/inbox/metrics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

function date(value: string | null): Date | undefined {
  if (!value) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

export async function GET(req: NextRequest, { params }: Params) {
  const { account } = await params;
  return guardAndRun(account, async ({ account }) => ({
    metrics: await getInboxMetrics({
      space: account,
      from: date(req.nextUrl.searchParams.get("from")),
      to: date(req.nextUrl.searchParams.get("to")),
      page: Number(req.nextUrl.searchParams.get("page")) || 1,
      pageSize: Number(req.nextUrl.searchParams.get("pageSize")) || 8,
    }),
  }));
}
