/**
 * Módulo raiz do backend NestJS (docs/arquitetura-pastas.md).
 *
 * Os módulos de domínio entram aqui um por vez (PR 5.1 em diante), sempre
 * como controllers finos sobre `Back_end/src/lib/<dominio>` — a regra de
 * negócio não é reescrita.
 */

import {
  type MiddlewareConsumer,
  Module,
  type NestModule,
} from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { AcessosModule } from "./acessos/acessos.module";
import { ArquivosModule } from "./arquivos/arquivos.module";
import { CanaisModule } from "./canais/canais.module";
import { ChecklistTemplatesModule } from "./checklist-templates/checklist-templates.module";
import { ClientesModule } from "./clientes/clientes.module";
import { ContratosModule } from "./contratos/contratos.module";
import { CrmModule } from "./crm/crm.module";
import { CronModule } from "./cron/cron.module";
import { EquipeModule } from "./equipe/equipe.module";
import { FinanceiroModule } from "./financeiro/financeiro.module";
import { JornadaModule } from "./jornada/jornada.module";
import { LogosClientesModule } from "./logos-clientes/logos-clientes.module";
import { MarcaModule } from "./marca/marca.module";
import { MeuDiaModule } from "./meu-dia/meu-dia.module";
import { ModelosContratoModule } from "./modelos-contrato/modelos-contrato.module";
import { MonitoramentoModule } from "./monitoramento/monitoramento.module";
import { NotificacoesModule } from "./notificacoes/notificacoes.module";
import { ObservabilidadeModule } from "./observabilidade/observabilidade.module";
import { SaasCouponsModule } from "./saas-coupons/saas-coupons.module";
import { SaasAgreementsModule } from "./saas-agreements/saas-agreements.module";
import { SaasAnnouncementsModule } from "./saas-announcements/saas-announcements.module";
import { SaasHelpModule } from "./saas-help/saas-help.module";
import { SaasIdeasModule } from "./saas-ideas/saas-ideas.module";
import { SaasOnboardingModule } from "./saas-onboarding/saas-onboarding.module";
import { SaasComunicadosModule } from "./saas-comunicados/saas-comunicados.module";
import { SaasPesquisasModule } from "./saas-pesquisas/saas-pesquisas.module";
import { SaasListaEsperaModule } from "./saas-lista-espera/saas-lista-espera.module";
import { SaasFidelidadeModule } from "./saas-fidelidade/saas-fidelidade.module";
import { SaasExperienciaModule } from "./saas-experiencia/saas-experiencia.module";
import { SaasReferralModule } from "./saas-referral/saas-referral.module";
import { SaasChatModule } from "./saas-chat/saas-chat.module";
import { SaasCatalogModule } from "./saas-catalog/saas-catalog.module";
import { OnboardingModule } from "./onboarding/onboarding.module";
import { PagamentosModule } from "./pagamentos/pagamentos.module";
import { PapeisModule } from "./papeis/papeis.module";
import { PlanejamentosModule } from "./planejamentos/planejamentos.module";
import { PrecificaModule } from "./precifica/precifica.module";
import { ProjetosModule } from "./projetos/projetos.module";
import { PropostasModule } from "./propostas/propostas.module";
import { ProspectModule } from "./prospect/prospect.module";
import { ReunioesModule } from "./reunioes/reunioes.module";
import { TarefasModule } from "./tarefas/tarefas.module";
import { TemplatesModule } from "./templates/templates.module";
import { TicketsModule } from "./tickets/tickets.module";
import { WebhooksModule } from "./webhooks/webhooks.module";
import { WhatsappModule } from "./whatsapp/whatsapp.module";
import { AuthGuard } from "./platform/auth.guard";
import { HealthController } from "./platform/health.controller";
import { HttpErrorFilter } from "./platform/http-error.filter";
import { requestContextMiddleware } from "./platform/request-context.middleware";
import { slowRequestMiddleware } from "./platform/slow-request.middleware";

@Module({
  imports: [
    NotificacoesModule,
    ChecklistTemplatesModule,
    TemplatesModule,
    MarcaModule,
    LogosClientesModule,
    PapeisModule,
    EquipeModule,
    ArquivosModule,
    AcessosModule,
    MonitoramentoModule,
    ReunioesModule,
    JornadaModule,
    MeuDiaModule,
    TarefasModule,
    ObservabilidadeModule,
    SaasCatalogModule,
    SaasAnnouncementsModule,
    SaasHelpModule,
    SaasIdeasModule,
    SaasOnboardingModule,
    SaasComunicadosModule,
    SaasPesquisasModule,
    SaasListaEsperaModule,
    SaasFidelidadeModule,
    SaasExperienciaModule,
    SaasReferralModule,
    SaasChatModule,
    SaasCouponsModule,
    SaasAgreementsModule,
    OnboardingModule,
    ModelosContratoModule,
    ContratosModule,
    ProjetosModule,
    PropostasModule,
    PrecificaModule,
    ClientesModule,
    CrmModule,
    PlanejamentosModule,
    // Fase 9
    FinanceiroModule,
    PagamentosModule,
    WhatsappModule,
    // Feature-010: canais de atendimento além do WhatsApp (Telegram via QR).
    CanaisModule,
    TicketsModule,
    ProspectModule,
    WebhooksModule,
    CronModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: HttpErrorFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(slowRequestMiddleware, requestContextMiddleware)
      .forRoutes("*");
  }
}
