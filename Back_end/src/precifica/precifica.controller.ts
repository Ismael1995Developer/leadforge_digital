/**
 * NestJS do domínio precifica (PR 8.x — fase 8).
 *
 * Controllers finos sobre `lib/precifica` (+ `lib/comercial`,
 * `lib/external-addons` e `lib/auditoria`, os mesmos que o Next importa). Rotas
 * Next em `api/painel/precifica/**` foram removidas na Fase 11.
 * `API_NEST_PREFIXOS=/api/painel/precifica` ativa o Nest.
 *
 * Autorização igual à do Next, rota a rota:
 *  - `requireTenantAdmin` — configuração, catálogo, custo e margem (expõem
 *    custo/remuneração): Master ou dono da conta, nunca chave de API;
 *  - `usuarioAutenticado` (`getRequestPrincipal`) — simular, combos, opções e
 *    dashboard, que o comercial também usa (o `AuthGuard` global já aplicou
 *    `requireAuth`; aqui a identidade é só reconferida, sem recontar uso).
 * Entrada validada com Zod `.parse()`: `ZodError` vira 400 pelo filtro global,
 * no mesmo formato `{ error: "Dados inválidos.", issues }` do Next.
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { clientAbortSignal } from "../platform/client-abort";
import { ServiceUnavailableError } from "@backend/lib/api";
import { UnauthorizedError } from "@backend/lib/api-errors";
import { getTenantAiPolicy } from "@backend/lib/ai/policy";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import { simulateCombo, listServices } from "@backend/lib/comercial/repository";
import { comboSimulationSchema } from "@backend/lib/comercial/validation";
import {
  closeBoltenCompetence,
  getCompetenceReport,
  reconcileBoltenCompetence,
} from "@backend/lib/external-addons/bolten-cost-accrual-repository";
import { getBoltenCostForecast } from "@backend/lib/external-addons/bolten-cost-live";
import { getBoltenMarginReport } from "@backend/lib/external-addons/bolten-margin-repository";
import { listCapacityAddonMetrics } from "@backend/lib/external-addons/capacity-metrics";
import {
  createExternalAddon,
  listExternalAddons,
  updateExternalAddon,
} from "@backend/lib/external-addons/repository";
import {
  createExternalAddonSchema,
  updateExternalAddonSchema,
} from "@backend/lib/external-addons/validation";
import { canSeeFinanceSensitive } from "@backend/lib/financeiro/authz";
import { logError } from "@backend/lib/observability/logger";
import { TECHNICAL_AREAS } from "@backend/lib/precifica/areas-tecnicas";
import {
  componentTemplateSchema,
  createComponentTemplate,
  createSlaProfile,
  deleteComponentTemplate,
  deleteSlaProfile,
  listComponentTemplates,
  listSlaProfiles,
  slaProfileSchema,
  updateComponentTemplate,
  updateSlaProfile,
} from "@backend/lib/precifica/catalogo";
import { SERVICE_CATEGORIES } from "@backend/lib/precifica/categorias-servico";
import { aiConfigured, generateCombos } from "@backend/lib/precifica/combo-ai";
import { COMPLEXITY_PROFILES } from "@backend/lib/precifica/complexidade";
import { redactCostContext } from "@backend/lib/precifica/cost-redaction";
import { getPricingDashboard } from "@backend/lib/precifica/dashboard";
import {
  computeCostPerHour,
  getPricingSettings,
  updatePricingSettings,
} from "@backend/lib/precifica/repository";
import { simulate, simulationSchema } from "@backend/lib/precifica/simulacao";
import { pricingSettingsSchema } from "@backend/lib/precifica/validation";
import {
  listAllPriceVersions,
  recalculateAllPrices,
} from "@backend/lib/precifica/versioning";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

const MAX_PAGE_SIZE = 100;

const competenceSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

const margemQuerySchema = z
  .object({
    competence: competenceSchema.nullable(),
    clientId: z.string().min(1).max(64).nullable(),
    plan: z.string().min(1).max(160).nullable(),
  })
  .strict();

const apuracaoSchema = z
  .object({
    action: z.enum(["close", "reconcile"]),
    competence: competenceSchema,
  })
  .strict();

// Mesmo corpo de `precifica/combos-ia/route.ts` (schema local da rota).
const combosIaSchema = z.object({
  segment: z.string().trim().min(2, "Informe o segmento").max(120),
  audience: z.string().trim().max(200).optional(),
  level: z.enum(["entrada", "intermediario", "completo"]).optional(),
  count: z.number().int().min(1).max(6).optional(),
});

type QueryValor = string | string[] | undefined;

/** `searchParams.get` do Next: o primeiro valor, ou `null` se ausente. */
function primeiro(valor: QueryValor): string | null {
  if (Array.isArray(valor)) return valor[0] ?? null;
  return valor ?? null;
}

@Controller("api/painel/precifica")
export class PrecificaController {
  private async usuarioAutenticado() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return user;
  }

  // ── Configuração (admin) ────────────────────────────────────────────────

  @Get("settings")
  async lerSettings() {
    await requireTenantAdmin();
    const settings = await getPricingSettings();
    return { settings };
  }

  @Put("settings")
  async salvarSettings(@Body() body: unknown) {
    const access = await requireTenantAdmin();
    const parsed = pricingSettingsSchema.parse(body);
    const settings = await updatePricingSettings(parsed, access.user.id);
    // Sincroniza o catálogo com os novos parâmetros. Falha aqui não desfaz o
    // save (os parâmetros já valem); só a falha SISTÊMICA cai no catch e fica
    // visível na Observabilidade (igual ao Next).
    const recalc = await recalculateAllPrices().catch(async (err) => {
      try {
        await logError({
          scope: "financeiro",
          action: "price-recalculation",
          error: err,
          message:
            "Falha sistêmica ao recalcular preços após salvar parâmetros.",
          space: settings.space,
          metadata: { settingsId: settings.id },
        });
      } catch {
        // logError não pode impedir o fallback: os parâmetros já foram salvos.
      }
      return { checked: 0, changed: 0, errors: 0 };
    });
    return { settings, recalc };
  }

  @Get("custo-hora")
  async custoHora() {
    await requireTenantAdmin();
    const cost = await computeCostPerHour();
    return { cost };
  }

  @Get("historico-precos")
  async historicoPrecos(@Query() query: Record<string, QueryValor>) {
    await requireTenantAdmin();
    const page = Math.max(1, Number(primeiro(query.page)) || 1);
    const pageSize = Math.min(
      MAX_PAGE_SIZE,
      Math.max(1, Number(primeiro(query.pageSize)) || 20),
    );
    return listAllPriceVersions(page, pageSize);
  }

  // ── Catálogo: SLA (admin) ───────────────────────────────────────────────

  @Get("sla")
  async listarSla() {
    await requireTenantAdmin();
    const profiles = await listSlaProfiles();
    return { profiles };
  }

  @Post("sla")
  @HttpCode(201)
  async criarSla(@Body() body: unknown) {
    await requireTenantAdmin();
    const parsed = slaProfileSchema.parse(body);
    const profile = await createSlaProfile(parsed);
    return { profile };
  }

  @Put("sla/:id")
  async atualizarSla(@Param("id") id: string, @Body() body: unknown) {
    await requireTenantAdmin();
    const parsed = slaProfileSchema.partial().parse(body);
    const profile = await updateSlaProfile(id, parsed);
    return { profile };
  }

  @Delete("sla/:id")
  async apagarSla(@Param("id") id: string) {
    await requireTenantAdmin();
    await deleteSlaProfile(id);
    return { ok: true };
  }

  // ── Catálogo: modelos de componente (admin) ─────────────────────────────

  @Get("modelos-componente")
  async listarModelos() {
    await requireTenantAdmin();
    const templates = await listComponentTemplates();
    return { templates };
  }

  @Post("modelos-componente")
  @HttpCode(201)
  async criarModelo(@Body() body: unknown) {
    await requireTenantAdmin();
    const parsed = componentTemplateSchema.parse(body);
    const template = await createComponentTemplate(parsed);
    return { template };
  }

  @Put("modelos-componente/:id")
  async atualizarModelo(@Param("id") id: string, @Body() body: unknown) {
    await requireTenantAdmin();
    const parsed = componentTemplateSchema.partial().parse(body);
    const template = await updateComponentTemplate(id, parsed);
    return { template };
  }

  @Delete("modelos-componente/:id")
  async apagarModelo(@Param("id") id: string) {
    await requireTenantAdmin();
    await deleteComponentTemplate(id);
    return { ok: true };
  }

  // ── Uso comercial (autenticado) ─────────────────────────────────────────

  @Get("dashboard")
  async dashboard() {
    await this.usuarioAutenticado();
    const dashboard = await getPricingDashboard();
    return { dashboard };
  }

  @Get("opcoes")
  async opcoes() {
    await this.usuarioAutenticado();
    const [sla, componentTemplates] = await Promise.all([
      listSlaProfiles(),
      listComponentTemplates(),
    ]);
    return {
      technicalAreas: TECHNICAL_AREAS.map((a) => ({
        id: a.id,
        name: a.name,
      })),
      complexityProfiles: COMPLEXITY_PROFILES.map((c) => ({
        id: c.id,
        name: c.name,
        multiplier: c.multiplier,
        scoreMax: c.scoreMax,
      })),
      slaProfiles: sla
        .filter((s) => s.active)
        .map((s) => ({
          id: s.id,
          name: s.name,
          kind: s.kind,
          additionalPct: s.additionalPct,
          requiresApproval: s.requiresApproval,
        })),
      serviceCategories: SERVICE_CATEGORIES.map((c) => ({
        id: c.id,
        name: c.name,
        example: c.example,
      })),
      componentTemplates: componentTemplates
        .filter((c) => c.active)
        .map((c) => ({
          id: c.id,
          name: c.name,
          kind: c.kind,
          hours: c.hours,
          unitPrice: c.unitPrice,
          defaultQuantity: c.defaultQuantity,
          technicalAreaId: c.technicalAreaId,
          consolidatable: c.consolidatable,
        })),
    };
  }

  @Post("simular")
  @HttpCode(200)
  async simular(@Body() body: unknown) {
    await this.usuarioAutenticado();
    const parsed = simulationSchema.parse(body);
    const result = await simulate(parsed);
    // O preço sai inteiro; o custo que o gerou, só para quem pode ver
    // remuneração — ele embute a folha.
    return {
      result: redactCostContext(result, await canSeeFinanceSensitive()),
    };
  }

  @Post("combos/simular")
  @HttpCode(200)
  async simularCombo(@Body() body: unknown) {
    await this.usuarioAutenticado();
    const parsed = comboSimulationSchema.parse(body);
    return simulateCombo({
      items: parsed.items.map((i) => ({
        serviceId: i.serviceId,
        quantity: i.quantity ?? 1,
      })),
      discountType: parsed.discountType,
      discountValue: parsed.discountValue,
      externalAddons: parsed.externalAddons,
    });
  }

  @Post("combos-ia")
  @HttpCode(200)
  async combosIa(
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.usuarioAutenticado();
    // Feature-045.11: "Cancelar" (ou fechar o modal) interrompe a IA.
    const signal = clientAbortSignal(res);
    const aiPolicy = await getTenantAiPolicy();
    if (!aiPolicy.enabled || !aiConfigured()) {
      throw new ServiceUnavailableError(
        "Geração por IA indisponível. Configure ANTHROPIC_API_KEY.",
      );
    }
    const parsed = combosIaSchema.parse(body);
    const services = await listServices({ active: true });
    let suggestions: Awaited<ReturnType<typeof generateCombos>>;
    try {
      suggestions = await generateCombos(
        {
          segment: parsed.segment,
          audience: parsed.audience,
          level: parsed.level,
          count: parsed.count,
          services: services.map((s) => ({
            id: s.id,
            name: s.name,
            description: s.description,
          })),
        },
        signal,
      );
    } catch (erro) {
      // Cancelado pelo usuário: ninguém lê a resposta; não é falha.
      if (signal.aborted) return { suggestions: [], cancelled: true };
      throw erro;
    }
    return { suggestions };
  }

  // ── Add-ons externos (admin) ────────────────────────────────────────────

  @Get("external-addons")
  async listarAddons() {
    await requireTenantAdmin();
    return { addons: await listExternalAddons() };
  }

  @Post("external-addons")
  @HttpCode(201)
  async criarAddon(@Body() body: unknown) {
    const access = await requireTenantAdmin();
    const parsed = createExternalAddonSchema.parse(body);
    const addon = await createExternalAddon(parsed, access.user.id);
    return { addon };
  }

  @Get("external-addons/capacidade")
  async capacidade() {
    await requireTenantAdmin();
    const space = await getActiveSpaceId();
    return { metrics: await listCapacityAddonMetrics(space) };
  }

  @Get("external-addons/custo-previsto")
  async custoPrevisto() {
    const access = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    return {
      forecast: await getBoltenCostForecast({
        tenantId: access.tenantId,
        space,
      }),
    };
  }

  @Get("external-addons/custo-bolten/apuracao")
  async lerApuracao(@Query("competence") competenceRaw?: QueryValor) {
    const access = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const raw = primeiro(competenceRaw);
    const competence = raw ? competenceSchema.parse(raw) : null;
    return {
      report: await getCompetenceReport(
        { tenantId: access.tenantId, space },
        competence,
      ),
    };
  }

  @Post("external-addons/custo-bolten/apuracao")
  @HttpCode(200)
  async executarApuracao(@Body() body: unknown) {
    const access = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const parsed = apuracaoSchema.parse(body ?? {});
    const scope = { tenantId: access.tenantId, space };

    if (parsed.action === "close") {
      return { result: await closeBoltenCompetence(scope, parsed.competence) };
    }
    const result = await reconcileBoltenCompetence(scope, parsed.competence);
    if (!result.alreadyReconciled) {
      await recordActivity({
        tenantId: scope.tenantId,
        userId: access.user.id,
        actorName: access.user.name ?? null,
        space,
        type: "BOLTEN_COST_RECONCILED",
        module: "financeiro",
        entity: "ExternalAddonCostAccrual",
        entityId: result.payableInvoiceId,
        changes: [
          { field: "competencia", from: null, to: result.competence },
          { field: "linhas", from: null, to: result.lines },
        ],
      });
    }
    return { result };
  }

  @Get("external-addons/custo-bolten/margem")
  async margem(@Query() query: Record<string, QueryValor>) {
    const access = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const parsed = margemQuerySchema.parse({
      competence: primeiro(query.competence),
      clientId: primeiro(query.clientId),
      plan: primeiro(query.plan),
    });
    return {
      report: await getBoltenMarginReport(
        { tenantId: access.tenantId, space },
        parsed.competence,
        { clientId: parsed.clientId, planKey: parsed.plan },
      ),
    };
  }

  // Rota com parâmetro por último: `:id` não pode engolir os caminhos fixos
  // acima (só PATCH, mas a ordem documenta a intenção).
  @Patch("external-addons/:id")
  async atualizarAddon(@Param("id") id: string, @Body() body: unknown) {
    const access = await requireTenantAdmin();
    const parsed = updateExternalAddonSchema.parse(body);
    return { addon: await updateExternalAddon(id, parsed, access.user.id) };
  }
}
