/**
 * Dados públicos do site (pacotes, prova social, vídeos). As páginas de
 * marketing são estáticas; o navegador busca isto depois do HTML. A resposta
 * não leva cookie, e-mail de aviso nem nada de um visitante.
 */

import { NextRequest, NextResponse } from "next/server";
import { produtosDaHome } from "@website/content/produtos";
import {
  cachedClientLogos,
  cachedPlatformVideosConfig,
  cachedPublicSitePackages,
  cachedProvaSocialStats,
  cachedVideoDemoConfig,
} from "@backend/lib/public-site/cached";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function unavailable() {
  return NextResponse.json(
    { error: "indisponivel" },
    { status: 503, headers: NO_STORE },
  );
}

export async function GET(request: NextRequest) {
  const view = request.nextUrl.searchParams.get("view");
  try {
    if (view === "home") {
      const slugs = [
        ...new Set(produtosDaHome().flatMap((produto) => produto.planSlugs)),
      ];
      const [packages, productPlans] = await Promise.all([
        cachedPublicSitePackages({
          placement: "PACKAGES",
          category: "PACOTES_DIGITAIS",
        }),
        slugs.length > 0 ? cachedPublicSitePackages({ slugs }) : [],
      ]);
      return NextResponse.json(
        { packages, productPlans },
        { headers: NO_STORE },
      );
    }

    if (view === "whatsapp") {
      const [packages, videoDemo, platformVideos, stats, logos] =
        await Promise.all([
          cachedPublicSitePackages({
            placement: "WHATSAPP_AI",
            category: "WHATSAPP_IA",
          }),
          cachedVideoDemoConfig(),
          cachedPlatformVideosConfig(),
          cachedProvaSocialStats(),
          cachedClientLogos(),
        ]);
      return NextResponse.json(
        {
          packages,
          videoDemo,
          platformVideos,
          stats: {
            negociosAtendidos: stats.negociosAtendidos,
            leadsProcessados: stats.leadsProcessados,
            tempoRespostaMedio: stats.tempoRespostaMedio,
          },
          logos,
        },
        { headers: NO_STORE },
      );
    }

    if (view === "produto") {
      const slugs = (request.nextUrl.searchParams.get("slugs") ?? "")
        .split(",")
        .map((slug) => slug.trim())
        .filter((slug) => SLUG.test(slug))
        .slice(0, 12);
      const packages =
        slugs.length > 0 ? await cachedPublicSitePackages({ slugs }) : [];
      return NextResponse.json({ packages }, { headers: NO_STORE });
    }
  } catch {
    return unavailable();
  }

  return NextResponse.json(
    { error: "view invalida" },
    { status: 400, headers: NO_STORE },
  );
}
