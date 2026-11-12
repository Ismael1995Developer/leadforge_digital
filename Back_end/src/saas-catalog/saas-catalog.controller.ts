/**
 * Catálogo SaaS no painel. Administrador Master em todas as rotas.
 * O relógio do direito é o do servidor. Leitura (GET) e, desde a 018.3,
 * concessão de pacote e de complemento (POST) — registros simulados, sem
 * cobrança — e, desde a 018.4, leitura e publicação de nova versão da oferta
 * (preço e cotas). Publicar é inerte: não libera nem migra ninguém.
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from "@nestjs/common";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { SaasCatalogError } from "@backend/lib/saas-catalog/publication";
import {
  adminAssignPackage,
  adminGrantAddon,
} from "@backend/lib/saas-catalog/admin-grants";
import {
  getOfferDraft,
  publishNextOfferVersion,
} from "@backend/lib/saas-catalog/offer-editing";
import {
  listOrganizationHistory,
  listOrganizationMembers,
} from "@backend/lib/saas-catalog/admin-org";
import { loadSaasMetrics } from "@backend/lib/saas-metrics/load";
import { listOrganizationRisks } from "@backend/lib/saas-risk/repository";
import { listSupportRequestsAdmin } from "@backend/lib/saas-support/admin";
import { getSaasAdminOverview } from "@backend/lib/saas-catalog/admin-overview";
import {
  getSignupAccess,
  setSignupAccess,
} from "@backend/lib/saas-catalog/signup-access";
import { syncOrganizationDealSafe } from "@backend/lib/saas-crm/sync";
import {
  getOrganizationAdminView,
  listCatalog,
  listOrganizations,
} from "@backend/lib/saas-catalog/repository";
import {
  adminAddonBodySchema,
  adminPackageBodySchema,
  offerPatchBodySchema,
  offerProductKeySchema,
  organizationIdSchema,
  organizationListQuerySchema,
  signupAccessBodySchema,
} from "@backend/lib/saas-catalog/validation";

@Controller("api/painel/saas")
export class SaasCatalogController {
  /** Métricas financeiras do SaaS (020.2): MRR, ARR, churn, inadimplência. Só Master. */
  @Get("financeiro")
  async financeiro() {
    await requireMasterAdmin();
    return loadSaasMetrics(prisma);
  }

  /** Chamados abertos pelos clientes do SaaS (019.8). Só leitura, só Master. */
  @Get("chamados")
  async chamados() {
    await requireMasterAdmin();
    return { items: await listSupportRequestsAdmin(prisma) };
  }

  /** Risco de cancelamento por organização (021.4). Só leitura, só Master. */
  @Get("risco")
  async risco() {
    await requireMasterAdmin();
    return { items: await listOrganizationRisks(prisma) };
  }

  /** Visão geral da Gestão SaaS (019.2): só contagens e estado do cadastro. */
  @Get("resumo")
  async resumo() {
    await requireMasterAdmin();
    return getSaasAdminOverview(prisma);
  }

  @Get("catalogo")
  async catalogo() {
    await requireMasterAdmin();
    return listCatalog(prisma);
  }

  @Get("organizacoes")
  async organizacoes(@Query() query: Record<string, unknown>) {
    await requireMasterAdmin();
    const parsed = organizationListQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestError("parâmetros inválidos");
    }
    return listOrganizations(prisma, parsed.data);
  }

  @Get("organizacoes/:id")
  async detalhe(@Param("id") id: string) {
    await requireMasterAdmin();
    const parsed = organizationIdSchema.safeParse(id);
    if (!parsed.success) {
      throw new NotFoundError("organização inexistente");
    }
    try {
      return await getOrganizationAdminView(prisma, parsed.data, new Date());
    } catch (error) {
      if (error instanceof SaasCatalogError && error.code === "NOT_FOUND") {
        throw new NotFoundError("organização inexistente");
      }
      throw error;
    }
  }

  /** Membros da organização (nome, e-mail, papel, situação). Só Master. */
  @Get("organizacoes/:id/membros")
  async membros(@Param("id") id: string) {
    await requireMasterAdmin();
    const organizationId = organizationIdOr404(id);
    return listOrganizationMembers(prisma, organizationId).catch(
      mapCatalogError,
    );
  }

  /** Histórico (concessões e cobrança), do mais novo ao mais antigo. */
  @Get("organizacoes/:id/historico")
  async historico(@Param("id") id: string, @Query("page") page?: string) {
    await requireMasterAdmin();
    const organizationId = organizationIdOr404(id);
    const n = Number(page ?? 1);
    if (!Number.isInteger(n) || n < 1 || n > 500) {
      throw new BadRequestError("parâmetros inválidos");
    }
    return listOrganizationHistory(prisma, organizationId, n).catch(
      mapCatalogError,
    );
  }

  /**
   * Concede ou encerra um pacote (registro simulado, sem cobrança). Idempotente:
   * repetir o mesmo pedido não cria linha nova. Recusa (409) quem já tem
   * assinatura paga em vigor.
   */
  @Post("organizacoes/:id/pacote")
  @HttpCode(200)
  async pacote(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const organizationId = organizationIdOr404(id);
    const parsed = adminPackageBodySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const result = await adminAssignPackage({
      organizationId,
      actorId: actor.id,
      ...parsed.data,
    }).catch(mapCatalogError);
    // O CRM "SaaS Gestão" reflete a mudança agora; falha dele nunca desfaz a concessão.
    if (result.created) await syncOrganizationDealSafe(organizationId);
    return { ok: true, created: result.created };
  }

  /**
   * Concede um módulo ou soma cota. A chave de idempotência vem do formulário;
   * o módulo é lido da versão vinculada à organização, nunca do corpo.
   */
  @Post("organizacoes/:id/complemento")
  @HttpCode(200)
  async complemento(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const organizationId = organizationIdOr404(id);
    const parsed = adminAddonBodySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const { metric, amount, ...rest } = parsed.data;
    const result = await adminGrantAddon({
      organizationId,
      actorId: actor.id,
      ...rest,
      metric: metric ?? null,
      amount: amount ?? null,
    }).catch(mapCatalogError);
    if (result.created) await syncOrganizationDealSafe(organizationId);
    return { ok: true, created: result.created };
  }

  /** Preço e cotas da última versão publicada: o que a tela edita. Só Master. */
  @Get("ofertas/:productKey/atual")
  async ofertaAtual(@Param("productKey") productKey: string) {
    await requireMasterAdmin();
    const key = offerProductKeySchema.safeParse(productKey);
    if (!key.success) throw new NotFoundError("produto inexistente");
    return getOfferDraft(key.data).catch(mapCatalogError);
  }

  /** Estado do cadastro Free do produto (019.4). Só leitura, só Master. */
  @Get("ofertas/:productKey/cadastro")
  async cadastro(@Param("productKey") productKey: string) {
    await requireMasterAdmin();
    const key = offerProductKeySchema.safeParse(productKey);
    if (!key.success) throw new NotFoundError("produto inexistente");
    return getSignupAccess(prisma, key.data).catch(mapCatalogError);
  }

  /**
   * Liga ou desliga o cadastro Free (libera a última versão publicada ou
   * retira a liberação). Só afeta cadastros novos; idempotente. A chave
   * `SAAS_PUBLIC_SIGNUP` do servidor continua mandando.
   */
  @Post("ofertas/:productKey/cadastro")
  @HttpCode(200)
  async alterarCadastro(
    @Param("productKey") productKey: string,
    @Body() body: unknown,
  ) {
    const actor = await requireMasterAdmin();
    const key = offerProductKeySchema.safeParse(productKey);
    if (!key.success) throw new NotFoundError("produto inexistente");
    const parsed = signupAccessBodySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const result = await setSignupAccess({
      productKey: key.data,
      actorId: actor.id,
      ...parsed.data,
    }).catch(mapCatalogError);
    return { ok: true, ...result };
  }

  /**
   * Publica uma NOVA versão da oferta (preço de Plus/Premium e cotas já
   * existentes). A versão antiga e quem a contratou não mudam. Preço sempre
   * `internal_test` (D6). Inerte: liberar e migrar seguem em outro fluxo.
   */
  @Post("ofertas/:productKey/versoes")
  @HttpCode(200)
  async publicarVersao(
    @Param("productKey") productKey: string,
    @Body() body: unknown,
  ) {
    const actor = await requireMasterAdmin();
    const key = offerProductKeySchema.safeParse(productKey);
    if (!key.success) throw new NotFoundError("produto inexistente");
    const parsed = offerPatchBodySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const { baseVersionId, reason, ...patch } = parsed.data;
    const published = await publishNextOfferVersion({
      productKey: key.data,
      actorId: actor.id,
      baseVersionId,
      reason,
      patch,
    }).catch(mapCatalogError);
    return { ok: true, ...published };
  }
}

/** Id da organização na URL: formato inválido vira 404, sem pista. */
function organizationIdOr404(id: string): string {
  const parsed = organizationIdSchema.safeParse(id);
  if (!parsed.success) throw new NotFoundError("organização inexistente");
  return parsed.data;
}

/** Erro de regra do catálogo → resposta HTTP; o resto sobe como está. */
function mapCatalogError(error: unknown): never {
  if (error instanceof SaasCatalogError) {
    if (error.code === "NOT_FOUND") {
      throw new NotFoundError("organização inexistente");
    }
    throw new BadRequestError(error.message);
  }
  throw error;
}
