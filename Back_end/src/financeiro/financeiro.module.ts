/**
 * Módulo NestJS do domínio financeiro (Fase 9).
 *
 * Dois controllers: `financeiro` (lançamentos, pagar, adiar, cobrança,
 * recorrentes, distribuição de lucro) e `faturamento-horas` (fechamentos,
 * configuração, prévia, projetos, relatórios, exportações, relatório ao
 * cliente). Rotas Next em `api/painel/financeiro/**` ficam como reserva.
 * `API_NEST_PREFIXOS=/api/painel/financeiro` ativa o Nest.
 *
 * A ORDEM importa: o Express registra as rotas na ordem dos controllers. O
 * `GET :id` do `FinanceiroController` casa com `/financeiro/faturamento-horas`
 * (id = "faturamento-horas"), então o controller de faturamento-horas vem
 * antes. Invertido, a lista de fechamentos respondia 404 "Lançamento não
 * encontrado" (mesma regra do `CrmModule`).
 */

import { Module } from "@nestjs/common";
import { FinanceiroController } from "./financeiro.controller";
import { FaturamentoHorasController } from "./faturamento-horas.controller";

@Module({
  controllers: [FaturamentoHorasController, FinanceiroController],
})
export class FinanceiroModule {}
