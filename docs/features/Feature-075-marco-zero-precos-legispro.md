# Feature-075 — Marco zero dos preços do LegisPro e preço travado por 1 ano

| Campo        | Valor                                                                    |
| ------------ | ------------------------------------------------------------------------ |
| Status       | Aprovada (em execução)                                                   |
| Área         | Back_end / Front_End / database / legispro                               |
| Branch       | `feat/feature-075-marco-zero-precos`                                     |
| Criado em    | 2026-12-16                                                               |
| Responsável  | dono (decisões) / agente (execução); execução em produção pela FORGE     |
| Relacionados | **Feature-050 (reset das versões, reaproveitado)**, Feature-015.6 (transições de versão), Feature-022.2 (rascunho), Feature-048.3 (renovação), Feature-074; branch `fix/integracao-planos-precos-legispro` |

## 1. Objetivo

Recomeçar a tabela de preços do LegisPro do zero: as 12 versões de preço que
existem no servidor saem e a nova publicação vira a versão 1. A partir dela vale
uma regra fixa para mudança de preço: quem já assina fica 1 ano no preço que
contratou; depois recebe aviso automático e aceita o preço novo; quem não aceitar
tem 3 meses, com aviso todo mês, e depois a conta é bloqueada e as cobranças em
aberto são canceladas. O Flow deixa de ser vendido.

## 2. Escopo

- **Entra:**
  - 075.1 Marco zero do LegisPro pelo SQL da Feature-050, já pronto e nunca
    rodado (sem código novo): a nova publicação vira a versão 1.
  - 075.2 Flow fora de venda: cadastro desligado e produto fora da rota pública de ofertas.
  - 075.3 a 075.7 Regra do preço travado (seção 6), com telas no LegisPro e na LeadForge.
- **Fica de fora:** remover o código do Flow (trabalho separado, grande);
  apagar os dados do Flow (o dono permitiu, mas não é necessário para tirá-lo
  de venda; o SQL da Feature-050 é só do `erp_juridico`);
  baixa de preço automática fora da renovação; revisão jurídica do texto dos termos
  (pendência do dono antes de 075.5 ir ao ar).

## 3. Fluxo atual

- Versão de oferta é imutável no banco (`saas_offer_version_immutable`): UPDATE
  recusado, DELETE só com `saas.maintenance=on` na transação
  (`20261104220000_saas_catalog_persistence`).
- O registro de liberações (`SaasOfferRelease`) e o livro financeiro usam
  `saas_ledger_reject_mutation`: sem desvio nenhum
  (`20261110120000_saas_offer_release_and_charge_version`, `20261107120000`).
  As versões liberadas não saem enquanto as liberações apontam para elas (FK Restrict).
- Publicar é inerte; liberar (`signup-access.ts`) coloca a versão na landing e
  no cadastro. Quem já assina fica na versão contratada (D28/D29).
- Migrar quem assina: `version-planner.ts`, `version-transition.ts`,
  `version-apply.ts`, `version-consent.ts` (015.6.2/015.6.3). Preço maior exige
  consentimento do titular (D29). A liberação do alvo de migração é fechada em
  produção (`/api/saas/admin/liberacoes`) e não há tela de transição nem de aceite.

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Marco zero | `Back_end/database/sql/saas-reset-versoes-oferta.{inventario,aplicar}.sql` + teste de integração (Feature-050) | usar como está: aborta com qualquer cliente ou liberação em versão antiga; apaga as antigas; a versão em vigor vira a 1 com o mesmo id, conteúdo e preço |
| Preços novos na versão em vigor | Gestão SaaS › Planos: publicar a versão e "Liberar versão N" (`SaasCadastroCard`, branch `fix/integracao-planos-precos-legispro`) | usar: sem o botão, o SQL abortaria (liberação vigente em versão antiga) |
| Trocar a versão na renovação | `version-apply.ts` (emissão, pagamento, vigência) | usar em 075.4 |
| Aceite do preço maior | `version-consent.ts` + `/api/saas/assinaturas/transicao/consentir` | usar; falta a tela (075.5) |
| Fim por não aceite | máquina de estados da assinatura (`cancel_at_period_end` → `ended`), cobrança `void` | usar em 075.6 |
| Avisos | `saas-notifications`, `saas-billing/mail.ts`, notificações do LegisPro pela ponte | usar em 075.5/075.6 |

## 5. Arquitetura escolhida

- **075.1:** nenhuma peça nova. O dono publica e libera a tabela nova pela tela;
  a FORGE roda o inventário e o SQL da Feature-050 (roteiro na seção 10).
- **075.2:** tirar `leadforge_flow` de `PUBLIC_PRODUCTS`
  (`Front_End/src/app/api/public/saas/ofertas/[produto]/route.ts`) e desligar o
  cadastro do Flow na tela.
- **075.3+:** estender `version-transition.ts` / `version-apply.ts` (015.6) em
  vez de criar fluxo paralelo; o job `saas-assinaturas` já existente dispara
  avisos e o fim por não aceite.
- **Alternativas descartadas:** script novo de marco zero (duplicaria a
  Feature-050); migration Prisma (rodaria em todo ambiente);
  `session_replication_role` (exige superusuário e desliga as FKs).

## 6. Regras de negócio

1. **Marco zero só sem cliente.** O SQL da Feature-050 aborta e o inventário mostra as versões e tabelas se houver
   qualquer vínculo, concessão, assinatura, cobrança, transição, mudança, extra
   ou ordem de serviço ligada aos dois produtos (inclusive contas de teste:
   decisão do dono, "parar e me mostrar").
2. **Versão 1** = a versão publicada de maior número (a tabela nova, que o
   dono publica e libera antes). Mesmo id, conteúdo e preço; só o número muda.
3. **Preço travado por 1 ano** contado da liberação da versão nova (decisão do
   dono: "do marco zero" de cada mudança de preço). Quem assinava em versão
   anterior renova no preço antigo até lá.
4. **Aviso automático 30 dias antes** do fim do ano travado: e-mail ao titular e
   aviso no painel do LegisPro com "Aceitar novo preço".
5. **Aceite**: o preço novo entra na primeira renovação depois do fim do ano
   travado (ou na seguinte ao aceite, se aceitar depois).
6. **Sem aceite**: por até 3 meses depois do fim do ano travado o cliente segue
   no preço antigo, com aviso todo mês informando quantos meses faltam.
   Terminado o 3º mês sem aceite: a assinatura termina, as cobranças em aberto são
   canceladas (`void`) e o LegisPro mostra "conta bloqueada por falta de
   pagamento" no próximo acesso. Nada é apagado; contratar de novo reativa.
7. **Preço menor** não precisa de aceite (D29): entra na primeira renovação
   depois da liberação.
8. Preço, datas e estado são calculados no servidor da LeadForge; o LegisPro só mostra.

## 7. Dados e migrations

- 075.1: sem migration nem código. O SQL da Feature-050 apaga rascunho com base
  antiga, liberações e versões antigas do `erp_juridico` (somente sem cliente).
  Produtos, módulos, política de teste e vídeos da landing ficam.
- 075.3+: migration aditiva para guardar, por transição, `lockedUntil`,
  `noticeSentAt`, `remindersSent` e o motivo de fim por não aceite (a definir na etapa).

## 8. Segurança

- Marco zero: garantias da Feature-050 (inventário `READ ONLY`, um bloco `DO`
  tudo ou nada, travas religadas na mesma transação, trilha só com números).
  Execução em produção pela FORGE, com backup antes.
- Liberação continua passando pelo gatilho do banco (Master humano com 2FA).
- Aceite: só titular com e-mail verificado e 2FA (regra existente de `version-consent.ts`).
- Nenhum dado pessoal no log do script: só contagens, números de versão e ids.

## 9. Etapas

| Etapa | Entrega | Estado |
| --- | --- | --- |
| 075.1 | Marco zero pelo SQL da Feature-050 (só roteiro) | pronto para rodar depois do deploy do botão "Liberar versão" |
| 075.2 | Flow fora da oferta pública e do cadastro | oferta pública feita; cadastro do Flow se desliga na tela (roteiro, passo 1) |
| 075.3 | Cálculo do ano travado a partir da liberação da versão nova (sem migration) | feita (`price-lock.ts`) |
| 075.4 | Transição automática na renovação (preço menor direto; maior pendente de aceite) | feita (`price-lock-job.ts` no cron `saas-assinaturas`) |
| 075.5 | Aviso 30 dias antes + tela de aceite (LeadForge e LegisPro) | aviso feito (painel do LegisPro + e-mail); falta a tela de aceite; texto com revisão jurídica |
| 075.6 | 3 meses sem aceite: aviso mensal, fim da assinatura, cobranças `void`, bloqueio | aviso mensal e fim sem renovação feitos; falta o restante do anual sem cobrança e o aviso de bloqueio no LegisPro |

## 10. Roteiro do marco zero em produção (075.1)

Pré-requisito: o botão "Liberar versão N" (branch
`fix/integracao-planos-precos-legispro`) em produção.

1. Gestão SaaS › Planos › LegisPro: ajustar os preços, publicar com preço
   comercial e clicar em "Liberar versão N". Conferir a landing (até 5 min).
2. FORGE: backup e inventário (passos 1 e 2 da seção "Feature-050" de
   `docs/servidor-ajustes-pendentes.md`). Se a Q05 mostrar bloqueio, parar e
   mostrar ao dono (decisão: contas de teste não são apagadas sem ele ver).
3. FORGE: aplicar (passo 3) e conferir (passo 4): uma versão só, número 1.
4. Conferir `GET /api/public/saas/ofertas/erp_juridico` com `versionNumber: 1`.
5. Religar a política de teste do LegisPro (pendência da Feature-074).

## 11. Andamento

| Data | Etapa | O que aconteceu | PR | Observação |
| --- | --- | --- | --- | --- |
| 2026-12-16 | Plano | Decisões do dono (marco zero, 1 ano do marco, aviso 30 dias + aceite, 3 meses no preço antigo com aviso mensal, bloqueio e cobranças canceladas, só LegisPro, Flow fora de venda, contas de teste: parar e mostrar) | — | Script novo descartado: a Feature-050 já faz o marco zero |
| 2026-12-16 | Aprovação | Dono aprovou o plano | — | — |
| 2026-12-16 | 075.2 | `GET /api/public/saas/ofertas/leadforge_flow` responde 404 sem consultar o banco | — | Código do Flow fica para trabalho separado |
| 2026-12-16 | 075.3 | Liberar versão no cadastro também a libera como alvo de migração; `price-lock.ts` (função pura, 11 testes) calcula ano travado, aviso, carência e decide aviso/proposta/fim | — | Relógio: `effectiveFrom` ou criação da liberação do alvo |
| 2026-12-16 | 075.4 | `price-lock-job.ts`: uma transação por assinatura, com as travas da transição; proposta em nome do Master que liberou (`createTransitionLocked`, extraída de `scheduleTransition`); fim sem aceite por `CANCEL_REQUESTED` + `stopRecurrence`; avisos depois do commit. Ligado no cron antes de `runSubscriptionJob` | — | `planFor` passou a buscar o alvo na data da passada (`now`), não no relógio |
