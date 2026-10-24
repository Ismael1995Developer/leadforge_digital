import { NextRequest, NextResponse } from "next/server";
import { getSpaceLogo } from "@backend/lib/marca/repository";
import { logoServingHeaders } from "@backend/lib/uploads/logo-image";
import { isSpaceId } from "@backend/lib/spaces/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ space: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const { space } = await params;
  if (!isSpaceId(space)) {
    return new NextResponse(null, { status: 404 });
  }

  const dataUri = await getSpaceLogo(space);
  if (!dataUri) {
    return new NextResponse(null, { status: 404 });
  }

  const match = dataUri.match(/^data:(image\/[^;]+);base64,(.+)$/);
  if (!match) {
    return new NextResponse(null, { status: 404 });
  }

  const [, mime, b64] = match;
  const buffer = Buffer.from(b64, "base64");

  return new NextResponse(buffer, {
    status: 200,
    headers: {
      ...logoServingHeaders(mime),
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
    },
  });
}
