# Feature-063 — Gestão operacional do monitoramento LegisPro (SIJ)

| Campo        | Valor |
| ------------ | ----- |
| Status       | Implementada no código (gate de integração pendente) |
| Área         | Back_end + Front_End + database + legispro |
| Branch       | `feat/feature-063-monitoramento-legispro` |
| Criado em    | 2026-11-27 |
| Responsável  | dono pediu; execução depois da aprovação deste plano |
| Relacionados | Feature-043 (SIJ por plano), 044 (suporte pela ponte), 042 (OAB adicional do DJEN), 052 (onboarding configurável). No repositório LegisPro: `docs/monitoramento-juridico/LEADFORGE-CONTRACT.md` |

## 1. Objetivo

Quando um escritório do LegisPro contrata o monitoramento SIJ e cadastra a OAB, a equipe da LeadForge precisa receber um chamado estruturado, com prazo de 24 horas.

A equipe cadastra a OAB no fornecedor e confirma a ativação pela Gestão SaaS. O LegisPro recebe a confirmação e o cliente é avisado.

Preços, inclusão por plano, OAB adicional, retroativo e custo do fornecedor são configuráveis. A Gestão SaaS mostra a fila, os atrasos, o custo e a receita.

## 2. Escopo

**Entra:**

- **Chamado:** categoria "LegisPro — Monitoramento Jurídico", com payload estruturado e idempotente; prazo de 24 h; alertas de novo, perto do vencimento e atrasado.
- **Ações da equipe:**
  - iniciar atendimento;
  - confirmar cadastro no SIJ;
  - registrar falha;
  - pedir informações;
  - confirmar ativação;
  - confirmar suspensão ou cancelamento.

  Cada ação é refletida no LegisPro, e a ativação gera aviso ao cliente.
- **Configuração comercial, pelo catálogo que já existe:**
  - SIJ incluso por pacote e como extra no Basic;
  - OABs inclusas e preço da OAB adicional;
  - período e preço do retroativo adicional;
  - custo do fornecedor de R$ 29,90 por OAB;
  - limites de usuários e processos (já existem).
- **Onboarding:** passo configurado "Cadastre sua OAB", concluído pelo fato que o LegisPro já envia. A coleta de OAB, UF e retroativo fica no LegisPro, onde já está implementada.
- **Gestão SaaS:**
  - OABs aguardando ativação e OABs ativas;
  - chamados atrasados;
  - retroativos pedidos;
  - custo do fornecedor;
  - receita por módulo;
  - cancelamentos pendentes.

**Fica de fora:**

- mudar preço de venda atual;
- cobrança automática (a OAB adicional e o retroativo seguem o checkout ou Marketplace de sempre);
- integração direta da LeadForge com o SIJ (cadastro no fornecedor continua manual);
- conteúdo jurídico de qualquer tipo.

## 3. Fluxo atual

- **Chamado do LegisPro:** `POST /api/platform/legispro/suporte` (`Front_End/src/app/api/platform/legispro/suporte`) → `bridgeSupportSchema` (`Back_end/src/lib/saas-legispro-bridge/support-bridge.ts`), que exige `requester.name` e `requester.email` válidos → `createSupportRequest` (`saas-support/repository.ts`).
  - Depois, o agendador `saas-suporte-materializar` transforma o pedido em `Ticket` no espaço `marketing` (`saas-support/materialize.ts`), com lock por pedido e até 5 tentativas. A rota pede essa rotina na hora, depois de responder (`agendador/trigger.ts`); a volta de 5 min fica de reserva.
  - As categorias são fixas em `saas-support/types.ts` (PROBLEM, BILLING, PLAN, COUPON, OTHER).
  - Hoje o LegisPro (Bloco A, não publicado) abre a ativação como `PLAN`, com texto livre.
- **Direitos e limites para o LegisPro:** `legisproLimitsFromRights` e `legisproModulesFromRights` (`saas-legispro-bridge/sync.ts:178` e seguintes).
  - Os limites vêm das métricas dos módulos do catálogo; `djenOabs` é métrica só de extra (`saas-catalog/resolve.ts:96`).
  - O SIJ é o módulo `jur.sij` (`saas-legispro-bridge/modules.ts:16-20`, `saas-catalog/bootstrap.ts:69`).
- **Custo de provedor:** motor genérico de apuração (`external-addons/provider-cost-accrual.ts`), com o modo `PER_UNIT_MONTHLY`; margem em `bolten-margin*` e `entitlements-revenue`.
- **Onboarding:**
  - passos configuráveis (`SaasOnboardingStep`, `saas-onboarding/configured.ts`);
  - para o LegisPro, concluídos pela foto de uso lida pela ponte (`fetchLegisproFacts`), que já traz `oabConfigured`.
- **Saída LeadForge → LegisPro:** `saas-legispro-bridge/client.ts` (`provisionLegisproTenant`, `fetchLegisproSijStatus`, `fetchLegisproFacts`), com `x-platform-secret`.

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| ----------- | --------- | ------- |
| Receber pedido do LegisPro | `saas-legispro-bridge` + rotas `/api/platform/legispro/*` | **Estender:** rota nova `sij/v1/ativacoes` na mesma pasta e com a mesma autenticação |
| Virar chamado na fila | `saas-support` (pedido → `Ticket`, materializador com lock e tentativas) | **Usar:** categoria nova `LEGAL_MONITORING`; o pedido estruturado aponta para o pedido de suporte |
| SLA e alertas | `tickets` (`escalation.ts`, `notification-config.ts`, `notifications.ts`) e o sino da equipe | **Usar:** varredura do agendador marca "vence em 4 h" e "atrasado", com aviso deduplicado por etapa |
| Configuração comercial | catálogo de ofertas (`saas-catalog`: pacotes, módulos, métricas, extras com preço, versões publicadas) | **Estender:** métricas `sijOabs` (inclusa por pacote + extra `stack: add` com preço) e `sijRetroMonths` no `jur.sij`. Retroativo adicional como extra avulso, se o catálogo suportar (ver riscos) |
| Custo do fornecedor | `external-addons` (perfil de provedor, `PER_UNIT_MONTHLY`, apuração e margem) | **Usar:** provedor "SIJ" com custo de 2990 centavos por OAB/mês. Unidades = OABs ativas informadas pelo LegisPro |
| Avisar o cliente | `saas-client-notifications` (`notify.ts`) | **Usar:** aviso "monitoramento ativo" e "precisamos de informações" |
| Onboarding | `SaasOnboardingStep` + fatos do LegisPro | **Usar:** passo configurado, sem código novo de tela |
| Painel | `saas-catalog/admin-overview.ts` e páginas da Gestão SaaS | **Estender:** seção "Monitoramento LegisPro" |
| Chamar o LegisPro | `saas-legispro-bridge/client.ts` | **Estender:** funções da ponte v1 do LegisPro (`confirm`, `register`, `failure`, `suspend`, `cancel`, `retro`) |

## 5. Arquitetura escolhida

- **Backend** (`Back_end/src/lib/saas-legispro-bridge/monitoring/`, TypeScript puro, no padrão `repository` / `types` / `validation` / `status`):
  - `types.ts`: operações recebidas do LegisPro (`ACTIVATE`, `DEACTIVATE`, esta gerada por cancelamento, reembolso ou SIJ fora do plano), mais o retroativo pago (`RETRO`), e estados da equipe (`NEW` → `IN_PROGRESS` → `REGISTERED_AT_VENDOR` → `ACTIVATED`, ou `WAITING_INFO`, `FAILED`, `SUSPENDED`, `CANCELLED`).
  - `repository.ts`: recebe o pedido (idempotente), cria o pedido de suporte, aplica as ações da equipe numa transação e grava a saída pendente para o LegisPro.
  - `outbox.ts`: envia as ações ao LegisPro com `Idempotency-Key` estável (`lf063:<pedido>:<ação>`). Falha fica pendente e o agendador reenvia, com o mesmo padrão de tentativas do materializador.
  - `sla.ts`: varredura de prazo (agendador já existente).
- **Rotas:**
  - Front_End `app/api/platform/legispro/sij/v1/ativacoes` (entrada de máquina);
  - rotas de admin da Gestão SaaS para as ações (guard de papel de agência, como as demais do `saas-catalog/admin-*`).
- **Tela:** Gestão SaaS → "Monitoramento LegisPro". Lista com filtros, ações por linha e números do topo. Reaproveita `PanelPage`, `Card`, `Badge` e `Modal`.
- **Peça nova necessária: a tabela `LegisproMonitoringRequest`.** O pedido de suporte é texto livre e não guarda OAB, operação, prazo nem estado da equipe de forma consultável. Sem ela não há fila, painel nem deduplicação.
- **Descartado:**
  - usar só a categoria `PLAN` em texto livre: não dá fila, prazo nem deduplicação;
  - módulo novo de chamados: o `saas-support` e os `tickets` já resolvem.

## 6. Regras de negócio

- **Um pedido por solicitação:** `legisproRequestId` único.
- **Uma ativação em aberto por organização + OAB:** índice parcial.
- **Repetir o envio não cria nada.** A resposta é o pedido existente.
- **Ativação confirmada só pela equipe**, com confirmação explícita, e só depois de "cadastro realizado no SIJ". A LeadForge chama o `confirm` do LegisPro, que é a única forma de a OAB virar ACTIVE lá.
- **Basic sem o extra:** o LegisPro não envia pedido; oferece o extra. Plus e Premium: pedido normal.
- **Situação do pagamento:** vem dos direitos efetivos da organização (`loadProductAccess`). Pedido com pagamento pendente fica `NEW` com selo "aguardando pagamento" e não conta prazo.
- **Retroativo:** o primeiro de cada escritório é gratuito; os seguintes são extra pago. A LeadForge só chama o `retro` do LegisPro com o pagamento confirmado.
- **Preços:** atuais intocados. Valores novos são cadastrados pelo dono no catálogo; nada fica fixo no código.
- **Custo do fornecedor:** R$ 29,90 por OAB ativa/mês, como dado do perfil de provedor, nunca como constante.
- **Vagas:** ACTIVE, SUSPENDED e INVITED ocupam vaga; INACTIVE libera. A regra já existe e não muda.

## 7. Dados e migrations

Migration **aditiva**, só com tabela nova. Dados gravados atuais não mudam.

```
LegisproMonitoringRequest
  id, organizationId (FK), legisproRequestId (único), idempotencyKey (único)
  operation, status, professionalName?, oabUf, oabNumber
  packageCode, paymentStatus, retroRequested, retroKind?
  slaDueAt, slaStage (OK|NEAR|LATE), supportRequestId?, ticketId?
  pendingAction?, actionAttempts, actionNextAt, lastError?
  createdAt, updatedAt, activatedAt?, closedAt?
  índice parcial: uma ACTIVATE aberta por (organizationId, oabUf, oabNumber)
```

Também: categoria `LEGAL_MONITORING` em `SUPPORT_CATEGORIES` (enum em código, sem migration, se o campo for texto; a confirmar no schema).

## 8. Segurança

- **Entrada de máquina:**
  - `x-platform-secret`, com a mesma comparação em tempo constante;
  - Zod estrito;
  - `idempotencyKey` obrigatório.
- **Ações:** só para papéis da agência na Gestão SaaS, com o guard atual. O cliente nunca vê notas internas.
- **Isolamento:** cada pedido pertence a uma organização e a resolução é pelo slug da ponte. Nenhuma rota de tenant lê a tabela (a trava de arquitetura do `saas-support` vale para ela também).
- **LGPD:**
  - nome profissional e OAB são dados pessoais profissionais, visíveis só para a equipe;
  - nenhum conteúdo jurídico entra;
  - logs só com ids e códigos.
- **Saída para o LegisPro:** chave de idempotência estável; falha não perde a ação; segredo nunca logado.
- **Concorrência:** índice parcial + transação nas ações. Duas pessoas confirmando ao mesmo tempo → uma vence e a outra recebe o estado atual.

## 8.1 UX/UI e performance

- **Lista paginada no servidor**, com filtros por estado, atraso e operação.
- **Números do topo** numa consulta agregada.
- **Selos:**
  - "vence em X h", em âmbar;
  - "atrasado", em vermelho;
  - "aguardando pagamento", em cinza.
- **Ação perigosa:** cancelar e suspender pedem confirmação em `Modal`.

## 9. Etapas de entrega

| Etapa | Entrega |
| ----- | ------- |
| 063.1 | Tabela, tipos, validação e rota de entrada `sij/v1/ativacoes` (idempotente) + pedido de suporte com a categoria nova |
| 063.2 | Materialização em chamado com prazo de 24 h; varredura de SLA e alertas da equipe |
| 063.3 | Ações da equipe + saída para o LegisPro (fila com tentativas) + aviso ao cliente |
| 063.4 | Configuração comercial: métricas `sijOabs` e `sijRetroMonths`, extra de OAB adicional, retroativo adicional, perfil de custo SIJ (R$ 29,90 por OAB) |
| 063.5 | Passo de onboarding configurado "Cadastre sua OAB" (dados, sem código novo de tela) |
| 063.6 | Gestão SaaS: seção "Monitoramento LegisPro" (fila, atrasos, retroativos, custo, receita por módulo, cancelamentos) |
| 063.7 | Testes direcionados + gate; commits locais por etapa; push da branch depois do gate e da revisão dos workflows |

**Lado LegisPro: feito em 2026-11-27, em dev, não publicado.** Contrato: `docs/monitoramento-juridico/LEADFORGE-CONTRACT.md` (repositório legispro).

- envio estruturado para `sij/v1/ativacoes`, com o corpo v1 (`requestId`, `idempotencyKey`, `operation`, `reason`, `oab`, `professionalName`, `retro`, `slaDueAt`, `requester?`);
- o suporte em texto livre só como reserva, se esta rota responder 404 ou 501; o canal fica fixo por pedido;
- `requester` só de usuário autenticado e com e-mail válido; nunca vazio. Pedido de desativação vai sem solicitante;
- `register` na ponte v1;
- `DEACTIVATE` gerado pela reconciliação do LegisPro;
- `sijOabsActive` e `sijOabsPending` nos fatos;
- lista v1 com `operation` e `updatedSince` para a reconciliação.

## 10. Validação

- **Banco isolado:** `docker-compose.dev.yml`, banco de teste.
- **Testes:**
  - pedido duplicado;
  - Basic sem o extra (nenhum pedido);
  - Plus;
  - pagamento pendente;
  - chamado duplicado;
  - falha da ponte nos dois sentidos;
  - ações concorrentes;
  - SLA (perto e atrasado);
  - isolamento entre organizações;
  - nenhum dado jurídico no chamado;
  - custo por OAB no motor de apuração.
- **Gate:** `make check` do repositório.

## 11. Riscos e pontos em aberto

1. **Retroativo adicional como extra avulso:** confirmar se o catálogo do produto LegisPro aceita extra de cobrança única. Se não aceitar, entra como extra mensal de um mês, ou fica para outra feature.
2. **Unidades do custo: resolvido em 2026-11-28.** O fornecedor confirmou que o custo é **mensal por OAB ativa**: `costBillingMode = PER_UNIT_MONTHLY`, R$ 29,90.
3. **Preço da OAB adicional e do retroativo:** o dono cadastra no catálogo. Nada é inventado aqui.
4. **Conta compartilhada no SIJ:** a autorização do fornecedor está pendente (pergunta 5 do LegisPro).
5. **O passo de onboarding depende** do LegisPro publicar o Bloco A, onde está a coleta de OAB, UF e retroativo.

## 11.1 Operação e configuração (implementado)

- **Custo do fornecedor:** um recurso externo (`ExternalAddon`) no dono `leadforge`/`marketing`, cadastrado pela tela que já existe:
  - `featureKey` = `legispro.sij_oab`;
  - `costAmount` = 29,90;
  - `costBillingMode` = `PER_UNIT_MONTHLY`: mensal por OAB ativa, confirmado pelo fornecedor em 2026-11-28.

  O modo `ONE_TIME` continua disponível, se o contrato mudar. Sem o recurso, o painel mostra "Não configurado". Nenhum valor no código.
- **Retroativo adicional:** cobrança única pelo catálogo (serviço de cobrança única da Feature-029.4), com a chave `sij_retroativo` em `pricing.services` da versão da oferta. Não precisou de mudança no catálogo.
  - A equipe libera com "Liberar retroativo", informando o pedido pago.
  - Um pagamento libera um retroativo só (`retroServiceOrderId` único).
  - Nunca vira assinatura.
- **OABs inclusas e OAB adicional:** métrica `sijOabs` no módulo `jur.sij` (inclusa por pacote) e extra `stack: "add"` com preço. Período: `sijRetroMonths`. Esses limites só vão ao LegisPro com `LEGISPRO_SEND_SIJ_LIMITS=1`: o LegisPro sem o Bloco A recusa chave desconhecida em `limits`.
- **Ordem de publicação:**
  1. LegisPro com o Bloco A;
  2. LeadForge com esta feature;
  3. ligar `LEGISPRO_SEND_SIJ_LIMITS`;
  4. cadastrar o custo e os preços no catálogo.
- **Agendador:** `saas-legispro-monitoramento`, a cada 5 min. Envia as ações pendentes ao LegisPro e faz a varredura do prazo.

## 12. Andamento

- 2026-11-27: auditoria e plano.
- 2026-11-27: contrato alinhado com o lado LegisPro.
- 2026-11-27: **063.1 a 063.6 implementadas no código; 063.7 com os testes escritos.**
  - Unitários rodando e verdes.
  - Integração escrita, mas **não executada**: Docker Desktop parado, sem `TEST_DATABASE_URL`. Gate completo e push pendentes.
