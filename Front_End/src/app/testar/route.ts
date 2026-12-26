import { NextRequest, NextResponse } from "next/server";

import { authorizedRedirectOrigin } from "@backend/lib/public-origin";
import { resolveSignupProduct } from "@backend/lib/saas-signup/products";
import { TRIAL_HOME_PATH } from "@backend/lib/saas-signup/destination";
import {
  AGREEMENT_COOKIE,
  agreementCookieOptions,
} from "@backend/lib/saas-agreements/cookie";
import { normalizeAgreementCode } from "@backend/lib/saas-agreements/validation";
import { trackReferralClick } from "@backend/lib/saas-referral/click";
import {
  REFERRAL_COOKIE,
  referralCookieOptions,
} from "@backend/lib/saas-referral/cookie";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /testar?produto=erp_juridico (Feature-074.3).
 *
 * ROTA PÚBLICA POR DECISÃO, irmã de `/assinar`: só redireciona. O botão
 * "Testar grátis por 7 dias" da landing do LegisPro (outro domínio) aponta
 * para cá. Leva à tela do teste (`/checkout?intencao=teste`). Não concede
 * nada: a intenção só vale quando o servidor confere a política do teste no
 * cadastro e de novo na concessão. Plano, ciclo, preço e qualquer outro
 * parâmetro são descartados; o `?ref=` segue a mesma regra do `/assinar`.
 * Feature-078: `?convenio=CODIGO` vira o cookie `lf_convenio` (só o formato é
 * conferido aqui; vazio ou inválido apaga o anterior). Sem o parâmetro, o
 * cookie fica como está.
 * Só o LegisPro tem o teste enxuto; outro produto cai na página dele.
 */
export async function GET(req: NextRequest) {
  const origin = authorizedRedirectOrigin(req.headers.get("host"));
  if (!origin) return new NextResponse(null, { status: 404 });

  const params = req.nextUrl.searchParams;
  const product = resolveSignupProduct(params.get("produto") ?? "erp_juridico");
  if (!product.ok || product.productKey !== "erp_juridico") {
    return new NextResponse(null, { status: 404 });
  }

  const ref = await trackReferralClick(params.get("ref"));
  const response = NextResponse.redirect(new URL(TRIAL_HOME_PATH, origin), 307);
  if (ref) {
    response.cookies.set(
      REFERRAL_COOKIE,
      ref,
      referralCookieOptions(origin.startsWith("https://")),
    );
  }
  const convenio = params.get("convenio");
  if (convenio !== null) {
    const code = normalizeAgreementCode(convenio);
    response.cookies.set(
      AGREEMENT_COOKIE,
      code ?? "",
      agreementCookieOptions(origin.startsWith("https://"), code === null),
    );
  }
  return response;
}
