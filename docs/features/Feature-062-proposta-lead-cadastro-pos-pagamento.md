# Feature-062 — Proposta para lead e cadastro depois do pagamento

| Campo        | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Status       | Implementada no código                                                |
| Área         | Back_end + Front_End + database                                       |
| Branch       | `feat/feature-062-proposta-lead`                                      |
| Criado em    | 2026-11-26                                                            |
| Responsável  | dono aprovou a execução, inclusive a migration                       |
| Relacionados | PR 5 (qualificação), `lib/propostas`, `lib/crm`, `lib/pagamentos`     |

## 1. Objetivo

O comercial gera uma proposta para um negócio do CRM mesmo sem cliente
cadastrado, usando o que o lead já tem. O contratante aceita e paga. Só
depois do pagamento confirmado pelo backend ele completa o cadastro. Aí o
sistema cria ou vincula o cliente, marca o negócio como ganho e dispara o
onboarding que já existe. Pagamento confirmado e cadastro concluído
continuam sendo coisas diferentes.

## 2. Escopo

- **Entra:** proposta a partir do negócio sem cliente; checklist que não
  cobra CPF, e-mail nem endereço para gerar a proposta; aceite e condições
  já gravados; página pública de cadastro complementar depois do pagamento;
  conversão idempotente; estados visíveis no CRM e na proposta; reenvio do
  link de finalização.
- **Fica de fora:** mudar preço, desconto, condições v2, cobrança avulsa ou
  recorrente; recriar onboarding, tarefas, Mercado Pago ou o funil; cadastro
  Free / SaaS / LegisPro; exigir o cadastro completo antes da proposta.

## 3. Fluxo atual

Entrada no painel ou na rota de máquina → `assertProposalQualification`
(`Back_end/src/lib/propostas/repository.ts`, por volta da linha 279).

- Com `dealId`: exige `Deal.clientId`. Sem cliente, recusa com "Vincule um
  cliente antes de gerar a proposta."
- Sem negócio e sem cliente: recusa.
- Com cliente: `computeClientQualification`
  (`Back_end/src/lib/clientes/qualification.ts`) exige tipo de pessoa,
  CPF/CNPJ válido, nome, e-mail, WhatsApp e, para PJ, responsável.

O schema já permite o contrário: `Proposal.clientId` e `Deal.clientId` são
opcionais. `CrmContact` guarda nome, e-mail e WhatsApp sem empresa. A fatura
também aceita `clientId` vazio (`createInvoice` já recebe
`proposal.clientId ?? undefined`).

O aceite público (`acceptOrDeclineProposal`) grava versão, IP, user-agent e
forma de pagamento, é idempotente e em seguida gera contrato e fatura. O
contrato exige cliente e CPF/CNPJ (`lib/contratos/repository.ts`). Ganhar o
negócio sem cliente não ativa ninguém: registra `deal.won_missing_client`
(`lib/crm/wonTransition`).

Cobrança pronta para o Mercado Pago é outra regra,
`isClientBillingReady` (`lib/clientes/blocking.ts`): documento, WhatsApp e
endereço completo. No gateway, Pix segue sem documento; boleto exige
endereço (`lib/pagamentos/mercadopago.ts`).

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| ----------- | --------- | ------- |
| Proposta sem cliente no banco | `Proposal.clientId String?` | Usar. O bloqueio é só o gate. |
| Dados do lead | `CrmContact` + `Deal.contactId` | Usar como pré-preenchimento. |
| Serviços, combos, desconto, condições v2, avulsa e recorrente | `lib/propostas` + snapshot | Não mexer na regra de preço. |
| Vínculo com o negócio | `Proposal.dealId`, `isCurrent` | Manter. |
| Aceite auditado | `acceptedAt`, `acceptedVersion`, `ProposalVersion` | Manter. |
| Link público da proposta | `Proposal.shareToken` | Manter só para ver/aceitar. Não serve para gravar cadastro. |
| CEP | `lib/cep.ts` `lookupCep` | Usar. |
| CPF/CNPJ e telefone | `isValidCpfCnpj`, `isValidBrPhone` | Usar. |
| Fatura sem cliente | `Invoice.clientId` opcional + `proposalId` | Usar. |
| Pagamento confirmado | webhook e `Payment` já idempotentes por `externalId` | Estender o efeito, não criar gateway. |
| Cliente, ganho, onboarding, tarefas, trilha | `createClient`, `applyWonTransitionSideEffects`, onboarding e `logCommercialEvent` | Chamar depois do cadastro válido. |
| Qualificação atual | `computeClientQualification` | Deixa de bloquear a proposta. Continua valendo para contrato e para "cliente pronto". |
| Pronto para cobrança | `isClientBillingReady` | Continua sendo a régua do boleto e da ativação. |

## 5. Arquitetura escolhida

- **Regra:** TypeScript puro em `Back_end/src/lib/propostas` e
  `lib/clientes`. Nest só chama. A página pública fica no Next
  (`Front_End`), no mesmo padrão do link da proposta.
- **Proposta:** o gate passa a aceitar negócio com contato (nome) e sem
  cliente. `Proposal.clientId` fica nulo. Cliente já qualificado continua
  podendo receber proposta como hoje.
- **Contrato:** não nasce no aceite se não houver cliente com documento. O
  aceite congela a versão e as condições. O contrato nasce na conversão,
  quando o cadastro está válido. Assim o PDF não sai com contratante vazio.
- **Pagamento:** a fatura nasce no aceite, com `clientId` nulo e
  `proposalId` preenchido. Pix pede e-mail (do contato ou informado na hora).
  Boleto pede só documento e endereço, porque o Mercado Pago recusa sem isso.
  Cartão pede e-mail. Nada disso cria o cliente ainda.
- **Cadastro:** tabela nova `ProposalRegistration`, 1 por proposta. Token
  só com hash, prazo, escopo limitado àquela proposta. A página preenche com
  o contato e o que o pagador informou, e deixa corrigir. Fechar a aba não
  perde o pagamento: o mesmo link retoma até expirar; o painel reenvia outro
  token.
- **Conversão:** numa transação, depois do pagamento `approved` e do
  cadastro válido: acha cliente do mesmo tenant/espaço por CPF/CNPJ; se não
  houver, cria; liga proposta, faturas, negócio e pagamento; marca ganho;
  gera contrato; chama onboarding e tarefas já existentes. Segunda chamada
  não duplica. CPF/CNPJ de outro cliente não é "fundido" em silêncio: a
  conversão para e o comercial vê o conflito.
- **Estados na tela:** não entram status novos em `ProposalStatus`. Um
  rótulo derivado lê proposta + fatura + cadastro + onboarding:
  enviada, aguardando aceite, aguardando pagamento, pagamento confirmado,
  cadastro pendente, cliente convertido, onboarding iniciado.

Alternativas descartadas:

- Criar um cliente provisório na hora da proposta: suja a carteira e dispara
  bloqueio, cobrança e ganho cedo demais.
- Reusar `shareToken` para o cadastro: quem tem o link da proposta passaria
  a gravar CPF.
- Novos valores em `ProposalStatus`: quebram a máquina de estados e as
  propostas antigas.

## 6. Regras de negócio

- Preço, total, desconto e condições aceitas não mudam na página pública.
- O backend é quem diz que o pagamento foi confirmado. O navegador não.
- Cadastro pendente não é cliente convertido e não marca o negócio como ganho.
- Proposta antiga, com cliente, segue o caminho de hoje.
- O lead e o contato não são apagados.

## 7. Dados e migrations

Sim, uma migration aditiva, só depois da aprovação.

`ProposalRegistration`: `id`, `tenantId`, `space`, `proposalId` único,
`tokenHash`, `expiresAt`, `completedAt`, `payerEmail` opcional. Sem dado de
cartão. Sem CPF em log.

Compatibilidade: propostas e clientes já gravados não são reescritos.
`clientId` nulo já é válido. Reversão: dropar a tabela nova; o gate antigo
volta a exigir cliente. Não há coluna obrigatória em tabela existente.

## 8. Segurança

- Guard: painel com `requireAuth`. Página pública só com o token de
  cadastro, sem sessão.
- Papel: gerar proposta continua no comercial. Reenviar o link também.
- Tenant e espaço: toda leitura e escrita filtra os dois. O token resolve a
  proposta e herda o espaço dela; não cai no espaço padrão.
- Zod na borda do cadastro, reusando documento, e-mail, telefone e CEP.
- Segredo: só o hash do token. O link em claro vai no e-mail e não no log.
- Idempotência: webhook de pagamento já é por `externalId`; a conversão
  checa "já existe cliente desta proposta?" antes de gravar.
- Transação na conversão. E-mail e aviso que falharem não desfazem o
  cliente: ficam pendência na trilha.
- Público não altera item, preço, desconto nem versão aceita.
- Conflito de CPF/CNPJ não vincula o cliente errado.
- LGPD: a página só mostra dados daquele contrato. O token expira.

## 8.1 UX/UI e performance

Página pública única, no visual do checkout que já existe (cartão escuro,
campos, PF/PJ, termo, botão largo). Estados: carregando, token expirado,
pagamento ainda pendente, formulário, conflito de documento, sucesso.
Componentes de campo e botão do painel/site já usados no checkout. Teclado e
rótulo em cada campo. Mobile como no modelo enviado.

No CRM e na proposta, o rótulo derivado e a ação "Reenviar link". Sem lista
nova e sem N+1: o rótulo sai dos campos que a proposta já carrega.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| ----- | -------- | ------------------ | ----- | ------------------ |
| 062.1 | Proposta pelo negócio sem cliente | `qualification.ts`, `propostas/repository.ts`, checklist do CRM, testes do gate | Médio | Negócio com contato gera proposta; cliente qualificado continua igual; CPF ausente não bloqueia |
| 062.2 | Aceite e pagamento sem cliente | aceite, fatura, página pública de pagamento | Alto | Aceite grava versão; Pix segue com e-mail; boleto só pede doc e endereço; preço não muda |
| 062.3 | Cadastro complementar | migration `ProposalRegistration`, página pública, reenvio | Alto | Retoma depois de fechar a aba; token expirado não grava |
| 062.4 | Conversão, ganho, onboarding, avisos | conversão no webhook e no submit, contrato, tarefas | Alto | Segundo webhook não duplica cliente nem tarefa; conflito de CPF para |
| 062.5 | Rótulos e isolamento | CRM, proposta, testes de tenant | Médio | Pagamento confirmado aparece separado de cadastro concluído |

## 10. Validação

Cada etapa: teste que falha antes (gate, aceite, token, conversão duplicada)
e os vizinhos de `propostas` e `crm`. Nível 2 quando o contrato da proposta
ou o webhook mudar. `make check` uma vez, com a feature fechada, no banco
`_test`. Nada de produção. A página nova é conferida no navegador.

## 11. Riscos e pontos em aberto

- Boleto sem endereço é recusado pelo Mercado Pago. O boleto pede
  documento e endereço só nesse meio. Aprovado ao executar o plano.
- Ganho do negócio fica para depois do cadastro, não no instante do
  pagamento, quando a proposta ainda não tem cliente. Aprovado ao executar
  o plano. Proposta que já tem cliente segue o ganho no pagamento.
- Contrato sai na conversão, não no aceite, para não emitir documento sem
  contratante. O aceite continua registrado. Aprovado ao executar o plano.
- A página pública de cadastro não usa Turnstile. O aceite da proposta
  também não usa. A credencial é o token imprevisível, com limite de
  tentativas no POST.
- Duplicidade: não há unique de CPF no `Client`. A conversão procura no
  tenant/espaço e, se achar outro, não vincula sozinha.
- Esforço estimado: 8 a 12 dias úteis nas cinco etapas, sem contar espera
  de revisão. 062.1 é cerca de 1 a 2 dias e não precisa da migration.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-26 | plano | Auditoria e este arquivo | — | Aprovado com a migration. |
| 2026-11-26 | 062.1 | Proposta pelo contato do negócio, sem cliente | — | CPF ausente não bloqueia a proposta. Qualificação e etapa de negociação continuam exigindo cliente pronto. |
| 2026-11-26 | 062.2 | Aceite sem contrato quando não há cliente; cobrança usa o contato | — | Ganho no pagamento só se a proposta já tem cliente. |
| 2026-11-26 | 062.3 | `ProposalRegistration` e página `/cadastro-proposta/[token]` | — | Migration aplicada em `leadforge_test`. Token só como sha256. |
| 2026-11-26 | 062.4 | Conversão na mesma transação, contrato se houver recorrência, ganho depois | — | Segundo envio não cria outro cliente. CPF de outro cliente não vincula. |
| 2026-11-26 | 062.5 | Rótulo derivado e reenvio no painel | — | Sem status novo e sem lista nova. |
