# Feature-056 — Programa de fidelidade dos SaaS

| Campo        | Valor |
| ------------ | ----- |
| Status       | Mesclada na main (#613 e #614, 2026-11-24); telas conferidas pelo dono; deploy e migrations na VPS por conta dele |
| Área         | Back_end + Front_End + database + legispro |
| Branch       | `feat/feature-056-fidelidade` |
| Criado em    | 2026-11-24 |
| Responsável  | dono (pedido) / Claude (execução) |
| Relacionados | Feature-038.2/038.3 (carteira de crédito e abatimento), 047 (afiliados), 053 (central), 052 |

## 1. Objetivo

Recompensar clientes ativos do Flow e do LegisPro por tempo de assinatura e
renovações pagas, com crédito, desconto (como crédito percentual) ou assentos,
conforme programa configurado por produto e plano. O cliente vê os benefícios
e o histórico; o administrador ativa, pausa, encerra e acompanha resultados.

## 2. Escopo

- **Entra:** programas por produto e plano; marcos por meses pagos
  consecutivos e por renovações pagas; recompensa pela carteira de crédito ou
  assentos (só Flow); carência, validade e limites; reversão em estorno;
  histórico do cliente; resultados.
- **Fica de fora (decisão do dono, 2026-11-24):** marcos por indicação. A
  indicação recompensa só pelo programa da Feature-038, o que elimina crédito
  duplicado entre os dois programas. Também fora: alterar preço, plano ou
  contrato.

## 3. Fluxo atual

Pagamento confirmado pelo webhook → `applySubscriptionEvent` → gancho
`onChargePaid` (`saas-referral/hooks.ts:28`) → cron `saas-indicacao-processar`
aprova depois da carência (`rewards.ts:85`) → crédito em
`SaasCreditLedgerEntry` (`saas-credits/wallet.ts`) → consumido na próxima
cobrança como linha `credit.<id>` (`saas-billing/adjustments.ts:93`, piso
R$ 1). Estorno: `onChargeReversed` → `reverseApprovedReward`.

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Crédito | `applyCreditEntryInTx`, `getCreditBalance` | Usar; tipos novos `loyalty_reward`, `loyalty_reversal`, `loyalty_expired` |
| Abatimento | `applyChargeAdjustments` + gatilho do banco | Usar sem mudança |
| Assentos | `adminGrantAddon` (chave idempotente) | Usar (só Flow) |
| Pagamento confirmado / estorno | `onChargePaid`, `onChargeReversed` | Estender com chamada à fidelidade |
| Aprovação com carência | padrão de `approveAttribution` (trava, guarda de estado) | Mesmo padrão |
| Aviso ao cliente | `notifyOrganization` (053) | Usar, categoria Fidelidade |
| Resultados | `growthResults` (`results.ts`) | Mesmo formato |

## 5. Arquitetura escolhida

- `lib/saas-loyalty/` (`types`, `validation`, `milestones.ts` puro,
  `repository`, `rewards`).
- **Tabelas novas:** `SaasLoyaltyProgram` (produto, `packages[]`, tipo de
  marco, valor do marco, recompensa, valor, carência, validade em dias,
  limite por organização, estado ACTIVE/PAUSED/ENDED), `SaasLoyaltyReward`
  (programa × organização × marco único, `chargeId` que fechou o marco,
  estado PENDING/ELIGIBLE/APPROVED/REVERSED/EXPIRED, `ledgerEntryId?`,
  `expiresAt?`). O programa da 038 é por indicação e não serve para marcos
  de tempo.
- Job: estende `saas-indicacao-processar` ou cria `saas-fidelidade-processar`
  (horário), decidido na 056.1 pela leitura do cron.
- Rotas: Nest `api/painel/saas/fidelidade` (Master); Next
  `api/flow/fidelidade` e `api/platform/legispro/fidelidade`.
- Tela: Experiência do Cliente › Fidelidade; `/flow/fidelidade`; Configurações
  do LegisPro.

## 6. Regras de negócio

- Só cobrança `paid` confirmada pelo provedor conta para marco.
- Marco atingido → ELIGIBLE; aprovado depois da carência se a cobrança
  continua paga; chave `loyalty:<programa>:<org>:<marco>`.
- Estorno antes da aprovação cancela; depois, reverte o crédito até o saldo
  disponível (padrão `reverseApprovedReward`).
- Validade: crédito não usado expira com lançamento inverso.
- Programa pausado não gera marcos novos; encerrado não aprova pendentes
  (decidir com o dono).
- Desconto = crédito percentual sobre a cobrança do marco (decisão da 038.2).

## 7. Dados e migrations

Migration aditiva: duas tabelas, enum e tipos de lançamento novos (se for
enum). Nenhum lançamento antigo muda.

## 8. Segurança

Dinheiro: transação, trava da linha, chave única, carência, reversão. Testes
de replay de webhook, aprovação concorrente (`?connection_limit=3`), rollback
e estorno antes e depois. Admin Master com 2FA e trilha. Cliente só da
própria organização (A×B). Percorrer `cybersecurity/padrao-de-seguranca.md`
(dinheiro).

## 8.1 UX/UI e performance

Cliente: benefícios disponíveis, próximo marco, histórico. Admin: programas,
resultados (emitido, usado, expirado, revertido). Consultas paginadas.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| --- | --- | --- | --- | --- |
| 056.1 | Programa + contagem de marcos + elegibilidade | `lib/saas-loyalty/*`, migration, `hooks.ts` | Alto | Sem pagamento confirmado não há marco; replay não duplica |
| 056.2 | Aprovação, crédito/assentos, reversão e validade | `rewards.ts`, cron, `saas-credits` | Alto | Concorrência e estorno testados; saldo nunca negativo |
| 056.3 | Telas do cliente e do admin | `experiencia/fidelidade`, `/flow/fidelidade`, ponte, legispro | Médio | Ativar, pausar, encerrar; cliente vê histórico |

## 10. Validação

Unitários: marcos. Integração serial: replay, concorrência, rollback,
estorno, validade, A×B. Navegador.

## 11. Riscos e pontos em aberto

- Definição de "meses pagos consecutivos" com atraso pago depois do
  vencimento: confirmar com o dono.
- Programa encerrado com recompensas pendentes: aprovar ou cancelar.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-24 | Plano | Auditoria e plano; fidelidade sem indicação (decisão do dono) | — | Aguarda aprovação |
| 2026-11-24 | 056.1 | Migration `20261213120000_loyalty_056` (+`down.sql`, só no `leadforge_test`, diff vazio): `SaasLoyaltyProgram` e `SaasLoyaltyReward` (único programa × organização × marco) e as restrições do livro de crédito recriadas só com mais valores (`loyalty_reward` +, `loyalty_reversal` −, `loyalty_expired` −). `saas-loyalty/milestones.ts` (pura): meses pagos EM DIA e seguidos, renovações pagas, `newlyReached` (só o marco que ESTA cobrança fecha; não retroativo). `saas-loyalty/repository.ts`: schema Zod do programa (assentos só Flow, desconto até 50%, sem indicação), criar, listar, ativar/pausar/encerrar (encerrar é definitivo e cancela o marco que ainda espera a carência) e `onLoyaltyChargePaid`, chamado dentro da transação do pagamento logo depois de `onChargePaid`: só cobrança `paid`, só programa ACTIVE do plano, `createMany skipDuplicates` (nunca aborta a transação do pagamento, replay não duplica). NADA vira dinheiro ainda | — | 9 testes puros + 6 de integração (a 1ª cobrança não é renovação; renovação paga deixa ELIGIBLE com a carência correndo; replay 3× = 1 linha; cobrança aberta não gera marco; pausado/outro plano/outro produto não gera; encerrar cancela pendente e não reabre; validação). 688 testes de billing/indicação/arquitetura/tenant verdes. **Premissas conservadoras registradas** (o dono pode mudar): atraso no pagamento quebra a sequência de meses consecutivos; programa encerrado cancela o que ainda não foi aprovado. Falta: aprovação, crédito, assentos, reversão e validade (056.2) e as telas (056.3) |
| 2026-11-24 | 056.2 | `saas-loyalty/rewards.ts`: `approveLoyaltyReward` (carência vencida, cobrança ainda `paid`, programa não encerrado, limite por organização; trava `FOR UPDATE` + lançamento `loyalty_reward` com chave `loyalty:<id>`; assentos pelo `adminGrantAddon` antes da virada), `expireLoyaltyReward` (o que sobrou do crédito, por FIFO: créditos até o marco menos o abatido em cobranças, nunca acima do saldo), `reverseLoyaltyForCharge` (chamado por `onChargeReversed`: elegível vira CANCELED; aprovado devolve o crédito até o saldo e vira REVERSED, o que já foi usado não volta) e `processLoyalty` (job `saas-fidelidade-processar`, de hora em hora, no `jobs.ts`, no cron e no teste de contrato). Aviso interno ao cliente na categoria Financeiro (`notifyOrganization`, idempotente; no sino do LegisPro só aparece Financeiro/Sistema). Tipos `loyalty_*` no TypeScript do livro | — | 9 testes de integração: antes da carência nada acontece e depois o crédito entra UMA vez com aviso; 4 aprovações simultâneas = 1 lançamento; estorno antes cancela sem emitir; estorno depois devolve só o que resta (R$ 4 usados → devolve R$ 6, saldo nunca negativo); percentual calculado no servidor; validade com FIFO; job; programa encerrado cancela; isolamento entre carteiras. 805 testes de billing/indicação/crédito/cron/arquitetura/tenant verdes. Assentos (Flow) seguem o molde da indicação e não têm teste próprio (Flow desativado); falta a tela (056.3) |
| 2026-11-24 | 056.3 | Nest `api/painel/saas/fidelidade` (Master: listar com resultados, criar, `PATCH :id/status` ativar/pausar/encerrar; trilha `saas.loyalty_changed`) e tela Experiência › Fidelidade (programas, estado, emitido/devolvido/expirado). Cliente: `GET api/saas/fidelidade?produto=` (sessão + titular; a organização vem da sessão) e `FidelidadeCliente` em `/conta/plano` (benefício, quanto falta, saldo, histórico; some sem programa). `views.ts`: `loyaltyResults` e `customerLoyaltyView` | — | 3 testes de integração (cliente vê só o próprio progresso/histórico/saldo, histórico do dono, resultados emitido/devolvido) + 9 de componente; arquitetura e tenant verdes. **Feature-056 concluída no código.** Decisão: o cliente do LegisPro vê a fidelidade na área do titular (`/conta/plano`), que o próprio LegisPro já abre; não foi preciso rota nova na ponte. Pendências: premissas conservadoras a confirmar com o dono (atraso quebra a sequência; programa encerrado cancela o pendente); assentos (Flow) sem teste próprio; ver no navegador |
