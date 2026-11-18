/**
 * NestJS do domínio contratos (Fase 8).
 *
 * Controllers finos sobre `lib/contratos/*` (+ serviços contratados e
 * reprocessamento de cobrança). Fase 11: reservas Next removidas — Nest é a
 * única borda HTTP deste prefixo.
 *
 * Ordem das rotas: as estáticas (`clausulas`) vêm antes das dinâmicas (`:id`).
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
} from "@nestjs/common";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { UnauthorizedError } from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import { listContractedServicesByContract } from "@backend/lib/clientes/servicos-contratados";
import {
  createClause,
  getClause,
  listClauses,
  softDeleteClause,
  updateClause,
} from "@backend/lib/contratos/clause-repository";
import {
  createClauseSchema,
  updateClauseSchema,
} from "@backend/lib/contratos/clause-validation";
import {
  cancelContract,
  createContract,
  getContract,
  getOrCreateContractLink,
  getContractListStats,
  listContracts,
  sendContract,
  softDeleteContract,
  updateContract,
} from "@backend/lib/contratos/repository";
import type { ContractStatus } from "@backend/lib/contratos/types";
import {
  createContractSchema,
  updateContractSchema,
} from "@backend/lib/contratos/validation";
import { listContractVersions } from "@backend/lib/contratos/versioning";
import { syncInvoicesForSignedContract } from "@backend/lib/propostas/repository";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

const STATUS_VALIDOS: ContractStatus[] = [
  "DRAFT",
  "SENT",
  "SIGNED",
  "CANCELLED",
];

@Controller("api/painel/contratos")
export class ContratosController {
  private async usuarioAutenticado() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return user;
  }

  // ── Contratos (raiz) ──────────────────────────────────────────────────────

  @Get()
  async listar(
    @Query("q") q?: string,
    @Query("status") statusParam?: string,
    @Query("page") page?: string,
    @Query("pageSize") pageSize?: string,
  ) {
    await this.usuarioAutenticado();
    const status = STATUS_VALIDOS.includes(statusParam as ContractStatus)
      ? (statusParam as ContractStatus)
      : undefined;
    const filters = { q: q?.trim() || undefined, status };
    // Feature-045.4: página (padrão 20, teto 100) + indicadores de TODOS os
    // contratos do filtro. `contracts` mantém o nome para os consumidores.
    const [result, stats] = await Promise.all([
      listContracts({
        ...filters,
        page: page ? Number(page) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
      }),
      getContractListStats(filters),
    ]);
    return {
      contracts: result.items,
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
    const parsed = createContractSchema.parse(body ?? {});
    const contract = await createContract(parsed, user.id);
    return { contract };
  }

  // ── Cláusulas (estáticas: antes de :id) ──────────────────────────────────

  @Get("clausulas")
  async listarClausulas() {
    await this.usuarioAutenticado();
    const clauses = await listClauses();
    return { clauses };
  }

  @Post("clausulas")
  @HttpCode(201)
  async criarClausula(@Body() body: unknown) {
    await requireTenantAdmin();
    const parsed = createClauseSchema.parse(body ?? {});
    const clause = await createClause(parsed);
    return { clause };
  }

  @Get("clausulas/:id")
  async lerClausula(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const clause = await getClause(id);
    if (!clause) throw new NotFoundError("Cláusula não encontrada");
    return { clause };
  }

  @Patch("clausulas/:id")
  async atualizarClausula(@Param("id") id: string, @Body() body: unknown) {
    await requireTenantAdmin();
    const parsed = updateClauseSchema.parse(body ?? {});
    const clause = await updateClause(id, parsed);
    return { clause };
  }

  @Delete("clausulas/:id")
  async apagarClausula(@Param("id") id: string) {
    await requireTenantAdmin();
    await softDeleteClause(id);
    return { ok: true };
  }

  // ── Contrato por id ──────────────────────────────────────────────────────

  @Get(":id")
  async ler(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const contract = await getContract(id);
    if (!contract) throw new NotFoundError("Contrato não encontrado");
    return { contract };
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    const user = await this.usuarioAutenticado();
    const parsed = updateContractSchema.parse(body ?? {});
    const contract = await updateContract(id, parsed, user.id);
    return { contract };
  }

  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await this.usuarioAutenticado();
    await softDeleteContract(id);
    return { ok: true };
  }

  @Get(":id/link")
  async link(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const link = await getOrCreateContractLink(id);
    return { link };
  }

  @Get(":id/versoes")
  async versoes(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const versions = await listContractVersions(id);
    return { versions };
  }

  @Get(":id/servicos-contratados")
  async servicosContratados(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const services = await listContractedServicesByContract(id);
    return { services };
  }

  /** Falha de e-mail responde 200 com `sent: false` (igual ao Next). */
  @Post(":id/enviar")
  @HttpCode(200)
  async enviar(@Param("id") id: string, @Query("resend") resendParam?: string) {
    const user = await this.usuarioAutenticado();
    const result = await sendContract(id, {
      resend: resendParam === "1",
      userId: user.id,
    });
    return {
      contract: result.contract,
      sent: result.sent,
      sentTo: result.sentTo,
      error: result.error,
    };
  }

  @Post(":id/cancelar")
  @HttpCode(200)
  async cancelar(@Param("id") id: string) {
    const user = await this.usuarioAutenticado();
    const result = await cancelContract(id, {
      reason: "manual",
      userId: user.id,
    });
    return {
      contract: result.contract,
      cancelledInvoices: result.cancelledInvoices,
      paidInvoices: result.paidInvoices,
    };
  }

  /**
   * Recuperação de faturamento num contrato já ASSINADO. Nada vem do body:
   * `space` é o da sessão; `proposalId` vem do contrato carregado pelo `id`.
   */
  @Post(":id/reprocessar-cobranca")
  @HttpCode(200)
  async reprocessarCobranca(@Param("id") id: string) {
    const user = await this.usuarioAutenticado();
    const space = await getActiveSpaceId();

    const contract = await getContract(id, space);
    if (!contract) throw new NotFoundError("Contrato não encontrado");
    if (contract.status !== "SIGNED") {
      throw new BadRequestError(
        "A cobrança só pode ser reprocessada com o contrato assinado.",
      );
    }
    if (!contract.proposalId) {
      throw new BadRequestError(
        "Este contrato não tem uma proposta de origem vinculada.",
      );
    }

    const created = await syncInvoicesForSignedContract(
      contract.proposalId,
      contract.id,
      space,
      user.id,
    );
    return { created };
  }
}
