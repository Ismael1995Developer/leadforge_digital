/**
 * Módulo NestJS do domínio clientes (fase 8).
 *
 * Todos os controllers compartilham o prefixo `api/painel/clientes`. A ORDEM
 * importa: o Express casa na ordem de registro, então os que têm segmentos
 * estáticos sob `calendario/` (`ia`, `planejamento`) vêm ANTES do
 * `calendario` (curinga `:postId`). O `clientes` base (`:id`) tem só rotas
 * de um segmento e as de sub-recurso com literal próprio, sem colisão.
 */

import { Module } from "@nestjs/common";
import { ClientesController } from "./clientes.controller";
import { ClientesIaController } from "./clientes-ia.controller";
import { ClientesIntegracoesController } from "./clientes-integracoes.controller";
import { ClientesPlanejamentoController } from "./clientes-planejamento.controller";
import { ClientesCalendarioController } from "./clientes-calendario.controller";

@Module({
  controllers: [
    ClientesController,
    ClientesIntegracoesController,
    ClientesIaController,
    ClientesPlanejamentoController,
    ClientesCalendarioController,
  ],
})
export class ClientesModule {}
