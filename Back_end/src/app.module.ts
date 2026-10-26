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
import { ChecklistTemplatesModule } from "./checklist-templates/checklist-templates.module";
import { ClientesModule } from "./clientes/clientes.module";
import { ContratosModule } from "./contratos/contratos.module";
import { CrmModule } from "./crm/crm.module";
import { EquipeModule } from "./equipe/equipe.module";
import { JornadaModule } from "./jornada/jornada.module";
import { LogosClientesModule } from "./logos-clientes/logos-clientes.module";
import { MarcaModule } from "./marca/marca.module";
import { MeuDiaModule } from "./meu-dia/meu-dia.module";
import { ModelosContratoModule } from "./modelos-contrato/modelos-contrato.module";
import { MonitoramentoModule } from "./monitoramento/monitoramento.module";
import { NotificacoesModule } from "./notificacoes/notificacoes.module";
import { ObservabilidadeModule } from "./observabilidade/observabilidade.module";
import { OnboardingModule } from "./onboarding/onboarding.module";
import { PapeisModule } from "./papeis/papeis.module";
import { PlanejamentosModule } from "./planejamentos/planejamentos.module";
import { PrecificaModule } from "./precifica/precifica.module";
import { ProjetosModule } from "./projetos/projetos.module";
import { PropostasModule } from "./propostas/propostas.module";
import { ReunioesModule } from "./reunioes/reunioes.module";
import { TarefasModule } from "./tarefas/tarefas.module";
import { TemplatesModule } from "./templates/templates.module";
import { AuthGuard } from "./platform/auth.guard";
import { HealthController } from "./platform/health.controller";
import { HttpErrorFilter } from "./platform/http-error.filter";
import { requestContextMiddleware } from "./platform/request-context.middleware";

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
    OnboardingModule,
    ModelosContratoModule,
    ContratosModule,
    ProjetosModule,
    PropostasModule,
    PrecificaModule,
    ClientesModule,
    CrmModule,
    PlanejamentosModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: HttpErrorFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(requestContextMiddleware).forRoutes("*");
  }
}
