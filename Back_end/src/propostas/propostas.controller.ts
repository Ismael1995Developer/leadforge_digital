/**
 * NestJS do domínio propostas (fase 8).
 *
 * Controllers finos sobre `lib/propostas` — a regra de negócio (motor de
 * preço, máquina de estados, versões congeladas) continua no repositório.
 * Fase 11: reservas Next removidas — Nest é a única borda HTTP deste prefixo.
 * `API_NEST_PREFIXOS=/api/painel/propostas` ativa o Nest.
 *
 * Ordem das rotas: caminhos estáticos (`versoes`, `from-quote`) vêm ANTES
 * dos de `:id`, senão o Nest os interpretaria como um id de proposta.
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
  Query,
  Req,
} from "@nestjs/common";
import type { Request as ExpressRequest } from "express";
import { z } from "zod";
import { getClientIp, NotFoundError } from "@backend/lib/api";
import {
  TooManyRequestsError,
  UnauthorizedError,
} from "@backend/lib/api-errors";
import { requireAdmin } from "@backend/lib/auth-guard";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import {
  approveProposal,
  createProposal,
  createProposalFromQuote,
  getProposalWithBillingStatus,
  listAllProposalVersions,
  getProposalListStats,
  listProposals,
  listProposalVersions,
  registerInCrm,
  renegotiateRejectedProposal,
  sendProposal,
  sendProposalByEmail,
  setProposalAsCurrent,
  softDeleteProposal,
  updateProposal,
  updateProposalActuals,
} from "@backend/lib/propostas/repository";
import type { ProposalStatus } from "@backend/lib/propostas/types";
import {
  createProposalFromQuoteSchema,
  createProposalSchema,
  updateProposalSchema,
} from "@backend/lib/propostas/validation";
import { resendProposalRegistration } from "@backend/lib/propostas/registration";
import { rateLimit } from "@backend/lib/rate-limit";
import { getActiveSpaceId } from "@backend/lib/spaces/server";

const STATUS_VALIDOS: ProposalStatus[] = [
  "DRAFT",
  "SENT",
  "ACCEPTED",
  "REJECTED",
];

// Mesmo parse tolerante da rota Next `[id]/realizado` (vírgula decimal, "" → vazio).
const optNum = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}, z.number().nonnegative().nullable().optional());

const realizadoSchema = z.object({
  realizedHours: optNum,
  realizedCost: optNum,
});

/** Adapta os headers do Express para o `getClientIp` (que lê `Request` web). */
function ipDoCliente(req: ExpressRequest): string {
  const headers = new Headers();
  for (const [nome, valor] of Object.entries(req.headers)) {
    if (valor === undefined) continue;
    headers.set(nome, Array.isArray(valor) ? valor.join(", ") : valor);
  }
  return getClientIp(new Request("http://nest.local", { headers }));
}

@Controller("api/painel/propostas")
export class PropostasController {
  private async usuarioAutenticado() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return user;
  }

  @Get()
  async listar(
    @Query("q") q?: string,
    @Query("dealId") dealId?: string,
    @Query("status") statusParam?: string,
    @Query("page") page?: string,
    @Query("pageSize") pageSize?: string,
  ) {
    await this.usuarioAutenticado();
    const status = STATUS_VALIDOS.includes(statusParam as ProposalStatus)
      ? (statusParam as ProposalStatus)
      : undefined;
    const filters = {
      q: q?.trim() || undefined,
      status,
      dealId: dealId?.trim() || undefined,
    };
    // Feature-045.4: página (padrão 20, teto 100) + indicadores de TODAS as
    // propostas do filtro. `proposals` mantém o nome para os consumidores.
    const [result, stats] = await Promise.all([
      listProposals({
        ...filters,
        page: page ? Number(page) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
      }),
      getProposalListStats(filters),
    ]);
    return {
      proposals: result.items,
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
      stats,
    };
  }

  @Post()
  @HttpCode(201)
  async criar(@Body() body: unknown) {
    const user = await this.usuarioAutenticado();
    const parsed = createProposalSchema.parse(body ?? {});
    const proposal = await createProposal(parsed, user.id);
    return { proposal };
  }

  // ── Caminhos estáticos: antes de `:id` ────────────────────────────────

  /** Histórico global de versões — admin-only (Configurações → Histórico). */
  @Get("versoes")
  async versoesGlobais() {
    await requireAdmin();
    const versions = await listAllProposalVersions();
    return { versions };
  }

  /** Gera a proposta de uma simulação; o preço é recalculado no servidor. */
  @Post("from-quote")
  @HttpCode(201)
  async criarDeSimulacao(@Body() body: unknown) {
    const user = await this.usuarioAutenticado();
    const parsed = createProposalFromQuoteSchema.parse(body ?? {});
    const proposal = await createProposalFromQuote(parsed, user.id);
    return { proposal };
  }

  // ── Por id ────────────────────────────────────────────────────────────

  @Get(":id")
  async ler(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const proposal = await getProposalWithBillingStatus(id);
    if (!proposal) throw new NotFoundError("Proposta não encontrada");
    return { proposal };
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    const user = await this.usuarioAutenticado();
    const parsed = updateProposalSchema.parse(body ?? {});
    const proposal = await updateProposal(id, parsed, user.id);
    return { proposal };
  }

  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await this.usuarioAutenticado();
    await softDeleteProposal(id);
    return { ok: true };
  }

  @Get(":id/versoes")
  async versoes(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const versions = await listProposalVersions(id);
    return { versions };
  }

  /** Libera proposta com margem abaixo da mínima — admin-only. */
  @Post(":id/aprovar")
  @HttpCode(200)
  async aprovar(@Param("id") id: string) {
    const admin = await requireAdmin();
    const proposal = await approveProposal(id, admin.id);
    return { proposal };
  }

  /** DRAFT → SENT explícito, sem e-mail. */
  @Post(":id/enviar")
  @HttpCode(200)
  async enviar(@Param("id") id: string) {
    const user = await this.usuarioAutenticado();
    const proposal = await sendProposal(id, undefined, user.id);
    return { proposal };
  }

  /**
   * Envia/reenvia por e-mail. Falha de SMTP responde 200 com `sent: false`
   * (a proposta continua disponível) — igual ao Next.
   */
  @Post(":id/enviar-email")
  @HttpCode(200)
  async enviarEmail(@Param("id") id: string, @Req() req: ExpressRequest) {
    const user = await this.usuarioAutenticado();
    const limite = rateLimit(
      `proposal-email:${user.id}:${ipDoCliente(req)}`,
      20,
      10 * 60_000,
    );
    if (!limite.ok) {
      throw new TooManyRequestsError(
        `Muitas tentativas seguidas. Tente novamente em ${limite.retryAfterSeconds}s.`,
      );
    }
    const result = await sendProposalByEmail(id, { userId: user.id });
    return {
      proposal: result.proposal,
      sent: result.sent,
      sentTo: result.sentTo,
      error: result.error,
    };
  }

  /** Novo link de cadastro complementar. Só depois do pagamento, sem cliente. */
  @Post(":id/reenviar-cadastro")
  @HttpCode(200)
  async reenviarCadastro(@Param("id") id: string, @Req() req: ExpressRequest) {
    const user = await this.usuarioAutenticado();
    const limite = rateLimit(
      `proposal-registration:${user.id}:${ipDoCliente(req)}`,
      5,
      10 * 60_000,
    );
    if (!limite.ok) {
      throw new TooManyRequestsError(
        `Muitas tentativas seguidas. Tente novamente em ${limite.retryAfterSeconds}s.`,
      );
    }
    const space = await getActiveSpaceId();
    return resendProposalRegistration(id, space);
  }

  /** Cria um negócio no funil a partir da proposta. */
  @Post(":id/crm")
  @HttpCode(201)
  async registrarNoCrm(@Param("id") id: string) {
    await this.usuarioAutenticado();
    return registerInCrm(id);
  }

  /** "Definir como atual" entre propostas do mesmo negócio. */
  @Post(":id/definir-atual")
  @HttpCode(200)
  async definirAtual(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const proposal = await setProposalAsCurrent(id);
    return { proposal };
  }

  /** Horas/custos realizados (rentabilidade real). */
  @Post(":id/realizado")
  @HttpCode(200)
  async realizado(@Param("id") id: string, @Body() body: unknown) {
    await this.usuarioAutenticado();
    const parsed = realizadoSchema.parse(body ?? {});
    const proposal = await updateProposalActuals(id, parsed);
    return { proposal };
  }

  /** Renegociar uma proposta REJECTED. */
  @Post(":id/renegociar")
  @HttpCode(200)
  async renegociar(@Param("id") id: string) {
    const user = await this.usuarioAutenticado();
    return renegotiateRejectedProposal(id, user.id);
  }
}
