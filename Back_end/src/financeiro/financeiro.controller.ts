/**
 * NestJS do domínio financeiro — lançamentos, pagamento, adiamento, cobrança,
 * recorrentes e distribuição de lucro (Fase 9).
 *
 * Controller fino sobre `lib/financeiro/*`, `lib/cobranca`, `lib/vinculos`.
 * Fase 11: reservas Next removidas — Nest é a única borda HTTP deste prefixo.
 *
 * Ordem das rotas: estáticas (`recorrentes`, `distribuicao-lucro`,
 * `gastos-variaveis`, `orcamentos`) ANTES de `:id`.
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
} from "@nestjs/common";
import { z } from "zod";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { assertClientNotBlocked } from "@backend/lib/clientes/blocking";
import {
  createInvoice,
  generateRecurringInvoices,
  getCashBalance,
  getDistributableProfit,
  getFinanceStats,
  getInvoice,
  getRealizedProfit,
  listInvoices,
  listInvoicesPage,
  markPaid,
  postponeInvoice,
  recordInvoiceCreated,
  softDeleteInvoice,
  deleteCancelledInvoiceByKey,
  updateInvoice,
} from "@backend/lib/financeiro/repository";
import {
  requireFinance,
  type FinanceAccess,
  financeScope,
  canDeleteInvoice,
  assertCanDeleteInvoice,
  canViewConsolidatedFinance,
  requireConsolidatedFinance,
} from "@backend/lib/financeiro/authz";
import {
  getConsolidatedFinance,
  getConsolidatedGoals,
} from "@backend/lib/financeiro/consolidated";
import {
  consolidatedQuerySchema,
  createInvoiceSchema,
  payInvoiceSchema,
  updateInvoiceSchema,
  variableExpenseBudgetsSchema,
  variableExpenseMonthSchema,
} from "@backend/lib/financeiro/validation";
import {
  VARIABLE_EXPENSE_TABS,
  findVariableExpenseTab,
} from "@backend/lib/financeiro/gastos-variaveis";
import {
  getVariableExpenseBudgets,
  getVariableExpenseTabs,
  setVariableExpenseBudgets,
} from "@backend/lib/financeiro/orcamentos";
import { COMPANY_HUB_SPACE } from "@backend/lib/spaces/config";
import { sendChargeEmail, getOrCreateChargeLink } from "@backend/lib/cobranca";
import type { InvoiceType, InvoiceStatus } from "@backend/lib/financeiro/types";
import {
  generatePartnerPayouts,
  listTenantPartners,
  type PayoutBase,
} from "@backend/lib/vinculos/repository";
import { getActiveSpaceId } from "@backend/lib/spaces/server";

type Query_ = Record<string, unknown>;

function texto(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

const TYPES: InvoiceType[] = ["RECEIVABLE", "PAYABLE"];
const STATUSES: InvoiceStatus[] = ["PENDING", "PAID", "CANCELLED"];

const postDistSchema = z.object({
  base: z.enum(["month", "accumulated"]).default("month"),
});

function prevMonth(): { year: number; month: number } {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

/** Gastos Variáveis só existe no espaço que o liga; nos outros a rota some. */
function exigirGastosVariaveis(access: FinanceAccess) {
  if (!access.space.showVariableExpenses) {
    throw new NotFoundError("Gastos Variáveis não existe neste espaço.");
  }
}

/** Mês pedido ou o atual (componentes LOCAIS — servidor em America/Sao_Paulo). */
function mesGastos(query: Query_) {
  const input = variableExpenseMonthSchema.parse(query);
  const hoje = new Date();
  return {
    aba: input.aba,
    year: input.year ?? hoje.getFullYear(),
    month: input.month ?? hoje.getMonth() + 1,
  };
}

@Controller("api/painel/financeiro")
export class FinanceiroController {
  // ── Coleção ────────────────────────────────────────────────────────

  @Get()
  async listar(@Query() query: Query_) {
    const access = await requireFinance("read", { apiKey: true });
    const q = texto(query.q)?.trim() || undefined;
    const typeParam = texto(query.type);
    const type = TYPES.includes(typeParam as InvoiceType)
      ? (typeParam as InvoiceType)
      : undefined;
    const statusParam = texto(query.status);
    const status = STATUSES.includes(statusParam as InvoiceStatus)
      ? (statusParam as InvoiceStatus)
      : undefined;
    const overdueOnly = texto(query.overdue) === "1";
    const category = texto(query.category)?.trim() || undefined;
    const monthParam = texto(query.month);
    const month =
      monthParam && /^(0[1-9]|1[0-2])$/.test(monthParam)
        ? monthParam
        : undefined;
    const yearParam = texto(query.year);
    const year = yearParam && /^\d{4}$/.test(yearParam) ? yearParam : undefined;

    const escopo = financeScope(access);
    // Bug-038: mês/ano valem para a lista também (antes só os totais do
    // topo os usavam e a tela, que abre no mês atual, listava todos os meses).
    const filtros = { q, type, status, category, overdueOnly, month, year };
    // Feature-045.5: com `page`, a lista vem paginada (padrão 20, teto 100) —
    // é o que a tela principal pede. Sem `page`, a lista inteira continua
    // (Cobranças, Planejamento de contas e chaves de API dependem dela).
    const pagina = texto(query.page);
    const [lista, stats, canViewConsolidated] = await Promise.all([
      pagina
        ? listInvoicesPage(filtros, escopo, {
            page: pagina,
            pageSize: texto(query.pageSize),
          })
        : listInvoices(filtros, escopo),
      getFinanceStats({ category, month, year }, escopo),
      // Atalho para a visão da empresa: só no espaço hub e só para quem a
      // pode ver. Esconder o atalho não protege — o guard da rota protege.
      access.space.id === COMPANY_HUB_SPACE
        ? canViewConsolidatedFinance()
        : Promise.resolve(false),
    ]);
    const paginacao = Array.isArray(lista)
      ? {}
      : { total: lista.total, page: lista.page, pageSize: lista.pageSize };
    return {
      invoices: Array.isArray(lista) ? lista : lista.items,
      ...paginacao,
      stats,
      canDelete: canDeleteInvoice(access),
      canViewConsolidated,
    };
  }

  /**
   * GET /api/painel/financeiro/consolidado — totais da empresa somando os
   * espaços consolidados, por espaço e no total, com o período anterior.
   * Só dono/Master ou agente com `CONSOLIDATED` (Feature-005).
   */
  @Get("consolidado")
  async consolidado(@Query() query: Query_) {
    const access = await requireConsolidatedFinance();
    const input = consolidatedQuerySchema.parse(query);
    return getConsolidatedFinance(
      { tenantId: access.tenantId, canSeeSensitive: access.canSeeSensitive },
      {
        period: { year: input.year, month: input.month },
        spaces: input.spaces,
      },
    );
  }

  /**
   * GET /api/painel/financeiro/consolidado/metas — a meta da empresa
   * (receita recebida somada dos espaços): o mês corrente e a evolução do
   * ano. Mesmo guard da consolidação.
   */
  @Get("consolidado/metas")
  async consolidadoMetas() {
    const access = await requireConsolidatedFinance();
    return getConsolidatedGoals({ tenantId: access.tenantId });
  }

  @Post()
  @HttpCode(201)
  async criar(@Body() body: unknown) {
    const access = await requireFinance("write", { apiKey: true });
    const parsed = createInvoiceSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestError("Dados inválidos.");
    }
    if (parsed.data.type !== "PAYABLE") {
      await assertClientNotBlocked(parsed.data.clientId ?? null);
    }
    const invoice = await createInvoice(
      parsed.data,
      access.user.id,
      undefined,
      access.tenantId,
    );
    await recordInvoiceCreated(invoice, {
      id: access.user.id,
      name: access.user.name,
    });
    return { invoice };
  }

  // ── Estáticas: ANTES de :id ────────────────────────────────────────

  @Post("recorrentes")
  @HttpCode(200)
  async recorrentes() {
    const access = await requireFinance("write");
    const created = await generateRecurringInvoices(access.user.id);
    return { created };
  }

  @Get("distribuicao-lucro")
  async lerDistribuicaoLucro() {
    const access = await requireFinance("sensitive");
    const tenantId = access.tenantId;
    const space = await getActiveSpaceId();
    const { year, month } = prevMonth();

    const [lucroMes, lucroAcumulado, saldoCaixa, roles] = await Promise.all([
      getRealizedProfit({ space, month, year, tenantId }),
      getDistributableProfit(space, tenantId),
      getCashBalance(space, tenantId),
      listTenantPartners(space, tenantId),
    ]);

    const socios = roles
      .map((r) => ({
        nome: r.user?.name ?? "Sócio",
        percent: r.profitSharePercent ? Number(r.profitSharePercent) : 0,
      }))
      .filter((s) => s.percent > 0);

    return { lucroMes, lucroAcumulado, saldoCaixa, socios, year, month };
  }

  @Post("distribuicao-lucro")
  @HttpCode(200)
  async distribuirLucro(@Body() body: unknown) {
    const { tenantId } = await requireFinance("sensitive");
    const space = await getActiveSpaceId();
    const { base } = postDistSchema.parse(body ?? {});

    const payoutBase: PayoutBase =
      base === "accumulated"
        ? { mode: "accumulated" }
        : { mode: "month", ...prevMonth() };

    const created = await generatePartnerPayouts(space, payoutBase, tenantId);
    return { created, base };
  }

  // ── Gastos Variáveis (Feature-007) ─────────────────────────────────
  // Só leitura e orçamento: criar, editar, pagar e excluir o gasto seguem
  // nas rotas de lançamento — é o mesmo `Invoice` do Financeiro.

  /**
   * GET /api/painel/financeiro/gastos-variaveis?aba=&month=&year= — resumo
   * de todas as abas no mês e os lançamentos da aba pedida (sem cancelados).
   */
  @Get("gastos-variaveis")
  async gastosVariaveis(@Query() query: Query_) {
    const access = await requireFinance("read");
    exigirGastosVariaveis(access);
    const { aba, year, month } = mesGastos(query);
    const tab = findVariableExpenseTab(aba) ?? VARIABLE_EXPENSE_TABS[0];
    const escopo = financeScope(access);

    const [tabs, invoices] = await Promise.all([
      getVariableExpenseTabs(year, month, {
        ...escopo,
        space: access.space.id,
      }),
      listInvoices(
        {
          type: "PAYABLE",
          category: tab.category,
          month: String(month).padStart(2, "0"),
          year: String(year),
        },
        escopo,
      ),
    ]);
    return {
      year,
      month,
      aba: tab.slug,
      tabs,
      invoices: invoices.filter((i) => i.status !== "CANCELLED"),
      canDelete: canDeleteInvoice(access),
      // A página não lê o espaço no servidor (trava de arquitetura): a tela
      // tira cores e categorias daqui, por `getSpace`.
      space: access.space.id,
    };
  }

  /** GET /api/painel/financeiro/orcamentos?month=&year= — orçamento efetivo
   *  de cada aba no mês, com a origem (herdado de outro mês ou não). */
  @Get("orcamentos")
  async lerOrcamentos(@Query() query: Query_) {
    const access = await requireFinance("read");
    exigirGastosVariaveis(access);
    const { year, month } = mesGastos(query);
    const budgets = await getVariableExpenseBudgets(year, month, {
      tenantId: access.tenantId,
      space: access.space.id,
    });
    return { year, month, budgets };
  }

  /** PUT /api/painel/financeiro/orcamentos — grava o orçamento do mês. */
  @Put("orcamentos")
  async gravarOrcamentos(@Body() body: unknown) {
    const access = await requireFinance("write");
    exigirGastosVariaveis(access);
    const input = variableExpenseBudgetsSchema.parse(body);
    const budgets = await setVariableExpenseBudgets(
      input,
      { tenantId: access.tenantId, space: access.space.id },
      { id: access.user.id, name: access.user.name },
    );
    return { year: input.year, month: input.month, budgets };
  }

  // ── Lançamento por :id ─────────────────────────────────────────────

  @Get(":id")
  async ler(@Param("id") id: string) {
    const access = await requireFinance("read", { apiKey: true });
    const invoice = await getInvoice(id, financeScope(access));
    if (!invoice) throw new NotFoundError("Lançamento não encontrado");
    return { invoice };
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    const access = await requireFinance("write", { apiKey: true });
    const parsed = updateInvoiceSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestError("Dados inválidos.");
    }
    const invoice = await updateInvoice(id, parsed.data, financeScope(access), {
      id: access.user.id,
      name: access.user.name,
    });
    return { invoice };
  }

  @Delete(":id")
  async apagar(@Param("id") id: string) {
    const access = await requireFinance("delete", {
      apiKey: true,
      invoiceId: id,
    });
    assertCanDeleteInvoice(access);
    // Chave de agente: caminho estreito, só cancelado e sem pagamento.
    if (access.user.via === "api-key") {
      await deleteCancelledInvoiceByKey(id, financeScope(access), {
        id: access.user.id,
        name: access.user.name,
        apiKeyId: access.user.apiKeyId ?? null,
        space: access.space.id,
      });
      return { ok: true };
    }
    await softDeleteInvoice(id, financeScope(access), {
      id: access.user.id,
      name: access.user.name,
    });
    return { ok: true };
  }

  @Post(":id/pagar")
  @HttpCode(200)
  async pagar(@Param("id") id: string, @Body() body: unknown) {
    const access = await requireFinance("write", { apiKey: true });
    const parsed = payInvoiceSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestError("Dados inválidos.");
    }
    const invoice = await markPaid(id, financeScope(access), access.user.id, {
      payment: parsed.data,
      actorName: access.user.name,
    });
    return { invoice };
  }

  @Post(":id/adiar")
  @HttpCode(200)
  async adiar(@Param("id") id: string) {
    const access = await requireFinance("write");
    const invoice = await postponeInvoice(id, financeScope(access));
    return { invoice };
  }

  @Post(":id/cobranca")
  @HttpCode(200)
  async cobranca(
    @Param("id") id: string,
    @Query("send") sendParam: string | undefined,
    @Body() body: unknown,
  ) {
    await requireFinance("write");
    const bodyObj = (body ?? {}) as Record<string, unknown>;
    const linkOnly = sendParam === "0" || bodyObj.send === false;

    if (linkOnly) {
      const link = await getOrCreateChargeLink(id);
      return { link, sent: false };
    }

    const { link, sentTo } = await sendChargeEmail(id);
    return { link, sentTo, sent: true };
  }
}
