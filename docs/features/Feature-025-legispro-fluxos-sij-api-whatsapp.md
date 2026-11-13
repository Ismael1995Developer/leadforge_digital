# Feature-025 — Legispro: fluxos, SIJ, valores do processo, API e WhatsApp por tenant

| Campo        | Valor                                                         |
| ------------ | ------------------------------------------------------------- |
| Status       | Aprovada                                                     |
| Área         | `saas/legispro` (repositório próprio) / infra                 |
| Branch       | `feat/feature-025-legispro-fluxos-sij` (no repositório `saas/legispro`) |
| Criado em    | 2026-11-12                                                    |
| Responsável  | proprietário / Claude                                         |
| Relacionados | Feature-024; `saas/legispro/docs/legispro/PORT_KARINE_PENDENTE.md` |

## 1. Objetivo

Terminar a incorporação do sistema da Karine ao Legispro: workflow e casos,
fluxos (pipelines) por área, publicações do SIJ, valores do processo, chaves de
API de agentes e WhatsApp — todos escopados por escritório (`tenantId`).

## 2. Escopo

- **Entra:** o que a Feature-024 deixou de fora (lista em `PORT_KARINE_PENDENTE.md`).
- **Fica de fora:** novos módulos além dos que a Karine já tem.

## 3. Fluxo atual

As migrations da Karine desses módulos já estão aplicadas no banco do Legispro
(tabelas inertes, sem `tenantId`, sem código). Os modelos `WorkflowDefinition`,
`WorkflowInstance`, `CourtPublication`, `JudicialEvent`, `IntegrationSyncRun`,
`LegalActionPipeline`, `PipelineRule`, `ProcessValue`, `CaseAssignment` e
`PublicationSuggestion` não têm `tenantId`; `key` de pipeline e
`(provider, externalId)` de publicação são únicos globalmente.

## 4. O que já existe e será reutilizado

Código da Karine em `website-juridico-karine/src/lib/{workflow,casos,sij,
publicacoes,api-keys,whatsapp}`; o guard `requireTenantPermission`, o catálogo de
módulos (`src/lib/modules`) e os testes cross-tenant do Legispro.

## 5. Arquitetura escolhida

Por módulo: migration que adiciona `tenantId` (anulável → backfill → índice),
unicidades por `(tenantId, …)`, repositórios com `tenantId` obrigatório,
semeadura dos pipelines/fluxos por escritório, teste cross-tenant por modelo.
Recursos novos entram em `RESOURCE_MODULE` (`processos`, `essencial`).

## 6. Regras de negócio

Nenhum registro sem `tenantId` é visível; as regras da Karine (motor de workflow,
regras de pipeline, deduplicação de publicações) são preservadas.

## 7. Dados e migrations

Sim, uma por módulo, em etapas (adicionar coluna → backfill → restringir).
Backup antes. As tabelas atuais estão vazias.

## 8. Segurança

Chaves de API: só hash, escopo de tenant fixo na chave, log de acesso. SIJ e
WhatsApp: segredos só em env; sem log de payload cru; cron por `CRON_SECRET`
iterando escritórios. Cross-tenant testado em todo modelo.

## 8.1 UX/UI e performance

Kanban de Ações por fluxo, caixa de publicações, valores do processo, chaves de
API no cadastro de usuário. Conferir no navegador (360/1280 px).

## 9. Etapas de entrega

| Etapa | Objetivo |
| ----- | -------- |
| 025.1 | Pipelines e regras por tenant + Kanban por fluxo (volta `pipelineId` obrigatório) |
| 025.2 | Valores do processo |
| 025.3 | Workflow e casos por tenant |
| 025.4 | Publicações do SIJ + cron por escritório. **A busca depende da OAB de cada advogado**: o SIJ só consulta quem tem `oabNumber` (+ UF) cadastrado; sem OAB, o advogado fica fora da varredura e a tela avisa. Credencial/autorização do SIJ é por escritório |
| 025.5 | Chaves de API de agentes |
| 025.6 | WhatsApp (respostas rápidas e gateway) |
| 025.7 | Atualizações restantes de Ações, Agenda, Atendimentos, Usuários e Dados |
| 025.8 | Agenda/Google (leitura e envio por escritório) e Importação de dados ("revisar", datas) da Karine |

## 10. Validação

Testes unitários e de integração (banco paralelo) por etapa; navegador nas etapas
com tela; um `make check`/gate do Legispro no fim.

## 11. Riscos e pontos em aberto

Tamanho do motor de workflow (~80 arquivos); decisão de produto sobre o WhatsApp
(módulo próprio ou `essencial`) e sobre expor chaves de API por plano.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-12 | 025.0 | Plano escrito e aprovado pelo dono (reaproveitar o código da Karine, com `tenantId`) | — | Ordem sugerida: 025.1 → 025.4 (valores do processo depende das publicações) → 025.3 → 025.5 → 025.6. Execução não iniciada |
| 2026-11-12 | 025.1a | Base de dados: `LegalActionPipeline.tenantId` + unicidade `(tenantId, key)` e "um padrão por área" por escritório (migration `20261112150000_pipelines_per_tenant`) | — | Linhas-modelo da Karine seguem com `tenantId` nulo e nunca são lidas por escritório |
| 2026-11-12 | 025.1b–c | **Concluída**: `pipelines.ts`, `pipeline-repository.ts`, `pipeline-distribution.ts`, `stage-repository.ts`, `pipeline-seed.ts` (`ensureTenantPipelines`: GERAL + 10 etapas + 7 fluxos de área por escritório, idempotente, também na provisão e auto-reparo ao listar); `acoes/repository.ts` mesclado (checklist incremental, mover otimista, trocar de fluxo, tarefa de workflow protegida) **com** escopo por `tenantId` e as validações de responsável/documentos do Legispro; rotas `acoes/pipelines/*`, `etapas/ordem`, `[id]/pipeline`; Kanban por fluxo (componentes da Karine). Migration `20261112160000_stage_pipeline_required` (re-hospeda etapas por escritório e volta `pipelineId` obrigatório; remove a semente-modelo sem uso) | — | Isolamento coberto por 8 testes de integração (banco paralelo). O teste cross-tenant do MT-3 pegou um erro do meu merge (`buildWhere` sem `tenantId`), corrigido. Tela vista só por API/HTML 200; navegador pendente. `workflow/engine/errors.ts` é versão mínima (025.3 traz o motor) |
| 2026-11-12 | 025.4 + 025.2 | **Concluídas**: `CourtPublication`, `PublicationSuggestion`, `IntegrationSyncRun` e `ProcessValue` ganham `tenantId` (migrations `…170000` e `…171000`; unicidade `(tenantId, provider, externalId)` e uma execução RUNNING por escritório). Portados `lib/sij` e `lib/publicacoes` (classificação, regras por fluxo, sincronização, caixa) e `processos/value-repository` com escopo por escritório. **Token do SIJ por escritório** (`Setting` cifrada) e **OAB**: a sincronização só roda com ao menos uma OAB cadastrada (usuário advogado/admin ou advogado parceiro) e só grava publicação que cita a OAB de um advogado do escritório; o cartão de Configurações mostra quem está sem OAB. Rotas (caixa, triagem, sugestões, sincronizar, integrações/sij, valores) e cron `sij-publications` que percorre os escritórios com token e módulo de Processos. UI: Caixa em Atualizações, publicações e valores no detalhe do processo, cartão SIJ em Configurações | — | 8 testes de integração (isolamento, OAB, execução por escritório, token cifrado) + suíte completa serial: 200 arquivos / 2698 testes. **Não testado contra o SIJ real** (sem token): `fetchSijCases` simulado. Telas vistas só por tsc; navegador pendente. Os testes de integração da Karine (sync e valores) dependiam do runtime de workflow e foram substituídos |
| 2026-11-12 | 025.3 | **Concluída**: motor de workflow (`lib/workflow`: engine, definição, templates trabalhistas, runtime, publicação) e camada de casos (`lib/casos`: abrir caso, responsáveis, conclusão de tarefa, sinais) portados. `WorkflowInstance`, `JudicialEvent` e `CaseAssignment` ganham `tenantId` (migrations `…180000` e `…181000`; `startRequestKey` único POR escritório); as **definições seguem GLOBAIS e imutáveis** (catálogo da plataforma). `assertCaseInTenant` compara o `tenantId` do caso e do cliente; `completeWorkflowTask` agora exige o escritório; evento judicial herda o escritório do processo; tarefas de caso nascem nos fluxos do escritório. Script `npm run workflow:publish:trabalhista -- --database=<banco>` (só banco local `*_dev`/`*_test`) | — | 290 testes unitários do motor/casos + 6 de integração por escritório (abrir caso, idempotência por escritório, atendimento/pessoa de outro escritório, sinal e conclusão cruzados, evento judicial). Suíte completa serial: 221 arquivos / 3052 testes. Os 17 testes de integração da Karine (dependiam do `test-support` de rollback e eram single-tenant) foram removidos e substituídos. **O workflow não tem tela nem rota** (a Karine também só tem a biblioteca). **Publicação em produção das definições é um procedimento à parte** (o script recusa banco que não seja de dev) |
| 2026-11-12 | decisões do dono | **SIJ em nível de plataforma**: o token (`SIJ_API_TOKEN`) é do master e vem do ambiente do Legispro; escritório só cadastra a OAB (a OAB atribui a publicação). Cartão de Configurações e rotas sem campo de token. **025.5 (chaves de API de agentes por escritório) CANCELADA** — IA será por modelos do master + saldo em tokens (Feature-027, só anotada). **025.6 (WhatsApp) adiada** por decisão do dono | — | Segurança/LGPD da IA fica para conversa própria (ver Feature-027) |
| 2026-11-13 | SIJ real + 025.7 | **SIJ validado contra o serviço real** com o token da plataforma: 200 e o leitor do Legispro entende a página (`cases` + `pagination`). Status visível ao Master: Legispro `GET /api/platform/sij/status` (ponte) e cartão "Publicações do SIJ" na Gestão SaaS › Visão geral (só status; o token segue no ambiente do Legispro). **025.7**: auditoria dos módulos compartilhados da Karine; portadas as regras do assistente de Atendimento (recusa de pré-processo, lançamentos sem tela de avisos). Usuários/Permissões da Karine = agente de IA e chat (fora por decisão); Agenda/Google e Dados ficam para etapa própria (025.8) | legispro#15 | Detalhe em `saas/legispro/docs/legispro/PORT_KARINE_PENDENTE.md` |
| 2026-11-13 | 025.8 | **Concluída** (aprovada pelo dono). **Agenda/Google por escritório**: `google-pull.ts` com estado por tenant (só grava sombra que mudou, retira a apagada no Google com leitura completa, não duplica o que o sistema publicou), cache de token por tenant, cancelar/reabrir espelha no Google, Kanban espelha, "hoje" em São Paulo, Dashboard atualiza o Google a cada 5 min e conta a Agenda (cartão "Compromissos hoje"). Correção de isolamento: responsável pelo e-mail do organizador só entre membros do escritório. **Dados**: aviso vira "revisar" (acordo com aviso caía com 409), datas em dia civil/São Paulo, relatório com linhas a revisar; aviso de acordo só lê processo do escritório | legispro#17 | Fora: o Financeiro novo da Karine que o Dashboard dela usa (baixa parcial, repasse). Suíte: 3 falhas de fixture do banco paralelo que também ocorrem na base. Navegador pendente |
