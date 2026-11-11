/**
 * Módulo NestJS do domínio CRM (fase 8).
 *
 * Vários controllers, um módulo. A ORDEM importa: o Express registra as rotas
 * na ordem dos controllers, então os que têm caminhos estáticos sob
 * `/api/painel/crm` (`pipelines`, `etapas`, `catalogo`, `contatos`, `kpis`,
 * `metas`) vêm antes do `CrmDealsController`, dono de `:id`.
 */

import { Module } from "@nestjs/common";
import { CrmCatalogoController } from "./crm-catalogo.controller";
import { CrmComercialController } from "./crm-comercial.controller";
import { CrmContatosController } from "./crm-contatos.controller";
import { CrmDealsController } from "./crm-deals.controller";
import { CrmNegociosController } from "./crm-negocios.controller";
import { CrmPipelinesController } from "./crm-pipelines.controller";

@Module({
  controllers: [
    CrmPipelinesController,
    CrmCatalogoController,
    CrmContatosController,
    CrmComercialController,
    // 017.3c-2: `negocios` é estático sob /api/painel/crm.
    CrmNegociosController,
    // Por último: `:id` de negócio não pode engolir os caminhos acima.
    CrmDealsController,
  ],
})
export class CrmModule {}
