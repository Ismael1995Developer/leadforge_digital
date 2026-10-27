/**
 * Módulo NestJS do domínio financeiro (Fase 9).
 *
 * Dois controllers: `financeiro` (lançamentos, pagar, adiar, cobrança,
 * recorrentes, distribuição de lucro) e `faturamento-horas` (fechamentos,
 * configuração, prévia, projetos, relatórios, exportações, relatório ao
 * cliente). Rotas Next em `api/painel/financeiro/**` ficam como reserva.
 * `API_NEST_PREFIXOS=/api/painel/financeiro` ativa o Nest.
 *
 * Ordem: o controller de faturamento-horas tem prefixo mais específico e
 * não colide com `:id` do base — mas ambos registram estáticas antes de `:id`.
 */

import { Module } from "@nestjs/common";
import { FinanceiroController } from "./financeiro.controller";
import { FaturamentoHorasController } from "./faturamento-horas.controller";

@Module({
  controllers: [FinanceiroController, FaturamentoHorasController],
})
export class FinanceiroModule {}
