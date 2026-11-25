# Feature-060 — Recibos PDF e confirmação de pagamento do SaaS (LegisPro)

| Campo        | Valor                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------- |
| Status       | Implementada no código (sem commit); `make check` e navegador pendentes                       |
| Área         | Back_end + Front_End + database                                                             |
| Branch       | `feat/feature-060-recibos-pdf-confirmacao-pagamento`                                        |
| Criado em    | 2026-11-25                                                                                  |
| Responsável  | dono (pedido) / Claude (execução)                                                           |
| Relacionados | Bug-042 (pré-requisito), Feature-037 (e-mails com marca), 048 (isenção), 035, 041, 033      |

## 1. Objetivo

1. Todo pagamento SaaS **confirmado no backend** gera um **recibo comercial em
   PDF** com número único, e o e-mail "Pagamento confirmado" sai completo, com o
   PDF anexado, sem duplicar e com registro de tentativa e falha.
2. O titular vê e baixa os recibos em `/conta/plano`; o Master vê e baixa em
   Gestão SaaS › Financeiro e na organização, e pode reenviar a confirmação.
3. A isenção (já entregue na 048) ganha o que falta: responsável e início no
   histórico, e a regra de expiração corrigida (Bug-042).

O recibo **não substitui a NFS-e** e não declara validade fiscal.

## 2. Escopo

- **Entra:** recibo (registro + PDF sob demanda), e-mail completo com anexo,
  reserva atômica do envio, registro de falha, reenvio do Master, download
  autenticado, seção "Pagamentos e recibos", coluna Recibo, `receiptUrl` na
  ponte, resumo financeiro na organização, testes e documentação.
- **Fica de fora:**
  - Flow (decisão de 2026-11-24: nada novo; a regra é genérica por produto, mas
    tema, e-mail e telas são só do LegisPro);
  - emissão de NFS-e e qualquer validade fiscal;
  - aviso ao cliente na concessão/revogação/expiração da isenção (depende de
    autorização do dono para mensagem ao cliente);
  - 2FA na hora da ação crítica, rota da agência sem janela de tempo e
    recorrência recriada após desistir do cancelamento (registrados em §11).

## 3. Fluxo atual

- **Confirmação:** webhook Next `api/saas/webhooks/mercadopago` → HMAC e janela
  de ±5 min (`provider/mercadopago.ts:698-749`) → grava `SaasWebhookEvent`
  (único por `provider,eventId`) → reconsulta `provider.getCharge`
  (`webhook.ts:312`) → `PAYMENT_CONFIRMED` só com tentativa aprovada do mesmo
  valor (`repository.ts:506`, `payments.ts:534`). Retorno do navegador só
  reconsulta (`self-service.ts:763`). Conciliação a cada 10 min.
- **E-mail:** `notifyBillingAfterChange` após o commit (`webhook.ts:359`,
  `payments.ts:712`) e cron `saas-assinaturas` → `runBillingNotices` →
  `deliver` (`mail.ts:356`). Hoje: `alreadySent` → `sendEmail` → grava
  `SaasBillingEvent` com `dedupKey` (`mail.ts:362→421`). Busca só pagamentos
  dos últimos 7 dias (`mail.ts:522-526`).
- **Recibo:** não existe. Tela de cobranças diz "nota fiscal emitida fora do
  sistema" (`SaasCobrancasSection.tsx:204`).
- **Histórico do cliente:** `/conta/plano` não lista cobranças; a ponte do
  LegisPro devolve só as 3 últimas faturas (`plan-view.ts:26-58`).

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| --- | --- | --- |
| Gerar PDF | `pdf-lib`; `PdfWriter`/`renderDocumentPdf` em `lib/relatorios/report-pdf.ts:465` (quebra, rodapé, `safe()` WinAnsi, `fit()`) | **Usar/estender**; sem dependência nova. Docker alpine sem Chromium, então nada de HTML→PDF |
| Anexo de e-mail | `sendEmail({attachments:[{filename,content:Buffer}]})` (`email/sender.ts:38`); precedente em `planejamentos/project-documentation-delivery.ts:290` | **Usar** |
| Tema do e-mail | `saas-billing/email-theme.ts`, `mail.ts` (037) | **Estender** os campos do `payment_confirmed` |
| Número único | `tickets/protocol.ts` (`nextProtocol`: advisory lock + `max(seq)+1` + `@@unique`) | **Copiar o padrão** com prefixo `REC` (a função é de Tickets) |
| Dados do emissor | `lib/empresa` (`legalName`, `cpfCnpj`) | **Usar** |
| Download seguro | `documentDownloadHeaders` (`tickets/attachment-serving.ts:157`), `contentDisposition` | **Usar** |
| Escape | `shared/html.ts` `escapeHtml`; `PdfWriter.safe()` | **Usar** |
| Idempotência de envio | `SaasBillingEvent.dedupKey @unique` | **Usar**, com reserva antes do envio |
| Fila de e-mail com status/tentativas | `email/delivery-queue.ts` (`idempotencyKey`) | **Avaliar na 060.2**: exige tenant/space e remetente da agência; se não servir ao NO_REPLY do SaaS, ficar com `SaasBillingEvent` |
| E-mail "comprovante" da agência | `lib/cobranca/payment-confirmed-*` | **Não serve**: co-brand da agência, valor em reais, interpola HTML sem escape, exige tenant/space |
| Isenção | `saas-catalog/exemption.ts`, `OrganizacaoIsencao.tsx` | **Estender** (responsável e início) |
| Reenvio admin | — (não existe) | **Novo**, no controller do catálogo ao lado de `estornar` |
| Guards | `requireMasterAdmin`, guard do titular de `self-service.ts` | **Usar** |

## 5. Arquitetura escolhida

- **Onde mora:** regra em `Back_end/src/lib/saas-billing/receipt.ts` (novo);
  borda Nest em `saas-catalog.controller.ts` (rotas Master) e rotas Next do
  titular em `Front_End/src/app/api/saas/recibos`; telas em
  `Front_End/src/components/panel/saas/financeiro` e `components/flow` (a tela
  `/conta/plano` já mora lá).
- **Peça nova (tabela):** `SaasReceipt` — `id`, `number`
  (`REC-AAAA-NNNNNN`, único), `chargeId` (único: um recibo por cobrança),
  `organizationId`, `productId`, `snapshot Json` (emissor, pagador, produto,
  plano, linhas bruto/desconto/crédito, valor pago, `paidAt`, período,
  `externalId` da transação, forma de pagamento), `issuedAt`. Trigger de
  imutabilidade do snapshot. Sem tabela equivalente hoje (busca em
  `schema.prisma` e `lib` por receipt/recibo/comprovante: só a tabela
  planejada `InvoiceReceipt` da agência, que não existe no schema).
- **PDF sob demanda (decisão do dono):** nunca gravado em disco; gerado do
  snapshot a cada download ou anexo. O status "estornado" não entra no
  snapshot: é derivado da cobrança e das tentativas no momento de renderizar.
- **Alternativas descartadas:** PDF no volume de uploads (órfãos, backup,
  limpeza); HTML→PDF por Chromium (não existe na imagem); aproveitar o
  e-mail da agência (acoplado a tenant/space e visual da agência).

## 6. Regras de negócio

1. Recibo só para `SaasCharge.status = paid` confirmado pelo backend; nunca
   pelo retorno do navegador. Recusado, pendente e cancelado não geram.
2. Um recibo por cobrança (`chargeId` único); `ensureReceipt` é idempotente.
3. Recibo documenta a cobrança do SaaS; **não é NFS-e**. O PDF e o e-mail
   dizem isso. Comprovante do provedor continua sendo o do Mercado Pago; o
   recibo traz só a referência (`externalId`).
4. Estorno total: o PDF passa a mostrar "ESTORNADO em …". Estorno parcial: a
   cobrança segue `paid`; o PDF mostra o valor estornado a partir das
   tentativas e da pendência. O recibo nunca é apagado nem reescrito.
5. Valores: bruto, descontos, créditos e pago vêm de `SaasCharge.lines` e
   `amountCents` (líquido), calculados pelo backend na cobrança; o recibo só
   lê.
6. E-mail: um por cobrança paga. A reserva da `dedupKey` acontece **antes** do
   envio; falha de SMTP libera a reserva e registra tentativa e erro (sem dado
   pessoal); a próxima rodada reenvia. Janela maior que 7 dias para os que
   falharam.
7. Reenvio do Master: motivo obrigatório, rate limit, trilha. Reenviar não
   cria outro recibo.
8. Titular só baixa recibo da própria organização (404 fora dela); Master baixa
   qualquer um.
9. E-mail e PDF nunca levam dado de cartão, token do provedor ou payload cru.

## 7. Dados e migrations

- Migration nova, não destrutiva: tabela `SaasReceipt`, índices únicos
  (`number`, `chargeId`), trigger de imutabilidade. Aplicada só no
  `leadforge_test`; no `leadforge_dev` por `migrate deploy` com backup (nunca
  `migrate dev`).
- Pagamentos já confirmados antes da feature: recibo nasce sob demanda no
  primeiro download (`ensureReceipt`), com `issuedAt` da emissão real e
  `paidAt` original. Sem backfill em massa.
- Soft delete e snapshots congelados da cobrança não são tocados.

## 8. Segurança

- Guards: Master em `requireMasterAdmin`; titular pela sessão (organização da
  sessão, nunca do corpo ou da URL); IDOR coberto por teste.
- Zod em corpos e parâmetros (id, motivo do reenvio de 10 a 300 caracteres).
- Idempotência: recibo por `chargeId` único; e-mail por `dedupKey` reservada;
  reenvio com chave própria por tentativa do Master.
- Concorrência: `ensureReceipt` e o número sob advisory lock em transação.
- PDF: texto sanitizado por `safe()`; nome de arquivo por `contentDisposition`;
  `documentDownloadHeaders` com `nosniff`.
- Logs sem dado pessoal; erro de envio guarda só o código.
- Sem envio real em teste: trava de SMTP (mockar `@/lib/email/sender`).
- Não há segredo novo nem variável de ambiente nova.

## 8.1 UX/UI e performance

- `/conta/plano`: seção "Pagamentos e recibos" (data, descrição, valor,
  status, botão "Baixar recibo"); estados vazio, carregando e erro; âncora
  `#pagamentos` para o link do e-mail.
- Financeiro e organização: coluna "Recibo" (baixar) e "Reenviar confirmação"
  com modal de motivo; resumo no topo da organização (plano, status, próxima
  cobrança, isenção com fim, motivo e responsável). Sem sete abas novas: o
  Financeiro é uma página com seções.
- Componentes: `PanelPage`, `Card`, `Button`, `Badge`, `Modal`.
- Listas paginadas e indexadas por organização; sem N+1 (recibo por
  `chargeId in (...)`).

## 9. Etapas de entrega

Pré-requisito: **Bug-042** corrigido antes da 060.1.

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| ----- | -------- | ------------------ | ----- | ------------------ |
| 060.1 | `SaasReceipt` + `ensureReceipt` + `renderReceiptPdf`, inerte | `schema.prisma`, migration, `saas-billing/receipt.ts` (+ teste), `relatorios/report-pdf.ts` se faltar tabela/logo | Médio | Pago gera um recibo; repetir não duplica; não pago recusa; PDF abre e traz todos os campos; estorno derivado |
| 060.2 | E-mail completo com PDF, reserva atômica, registro de falha | `saas-billing/mail.ts`, `email-theme.ts`, testes | **Alto** | Webhook, refresh e cron paralelos = 1 e-mail; falha de SMTP fica registrada e reenvia; anexo presente |
| 060.3 | Download e reenvio (titular e Master) | `saas-catalog.controller.ts`, `api/saas/recibos/*`, `receipt.ts` | **Alto** | Outra organização = 404; Master baixa; reenvio com motivo, limite e trilha |
| 060.4 | Telas: seção no plano do cliente, coluna Recibo, `receiptUrl` na ponte, resumo da organização, histórico da isenção com responsável e início | `FlowContratar.tsx`/componente do plano, `SaasCobrancasSection.tsx`, `OrganizacaoCobrancas.tsx`, `OrganizacaoIsencao.tsx`, `exemption.ts`, `plan-view.ts` | Médio | Visto no navegador; estados vazio/erro tratados |
| 060.5 | Estorno parcial e total no recibo, sincronização local × provedor (provedor falso), documentação e `docs/servidor-ajustes-pendentes.md` | testes de integração, docs | Médio | Casos de §10 verdes; `make check` ao fim |

`make check-rapido` por etapa; `make check` uma vez, com o plano terminado.

## 10. Validação

- Unitário: `receipt.test.ts` (snapshot, número, render sem exceção,
  sanitização, aviso "não fiscal", derivação do estorno).
- Integração (Postgres de teste, provedor fake, `sendEmail` mockado em
  `@/lib/email/sender`): pagamento confirmado → recibo + e-mail; webhook
  duplicado → sem 2º recibo/e-mail; falha de SMTP → registro e reenvio;
  recusado → sem recibo; estorno total e parcial → PDF marcado; isenção
  temporária ativa, vencida (Bug-042), permanente e revogada; isenção × cupom
  e crédito; titular de outra organização → 404; sincronização assinatura
  local × provedor.
- Visual: PDF aberto pelo roteiro pdf.js + Playwright (memória
  `ver-pdf-gerado-playwright`); telas no navegador com `next start` na 3100
  sobre o `leadforge_test`. Sem e-mail real nem Mercado Pago real.

## 11. Riscos e pontos em aberto

- **Dono:** autorizar (ou não) o aviso ao cliente em concessão, revogação e
  expiração da isenção; confirmar razão social, CNPJ e contato de suporte que
  vão no emissor (hoje vêm de `lib/empresa`, que pode estar vazio).
- **Jurídico:** texto do recibo ("não é documento fiscal") e eventual NFS-e
  passam por revisão profissional; nada fiscal é declarado aqui.
- **Produção:** não verificada. O modo `live` só envia e-mail de cobrança em
  `sandbox`/`live`.
- **Registrados, fora desta feature:** ação crítica do Master sem 2FA na hora;
  rota de webhook da agência sem janela de tempo; recorrência do cartão não
  recriada após desistir do cancelamento.
- Janela do e-mail pode reenviar pagamentos antigos ao ligar a nova lógica:
  limitar a cobranças sem `dedupKey` registrada e com `paidAt` recente, e
  testar antes de ligar.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-25 | Plano | Auditoria (Etapa 1) e plano escritos; Bug-042 registrado | — | Aguardando "pode executar" |
| 2026-11-25 | 060.1 | Migration `20261216100000_receipt_060` (`SaasReceipt`, só inserção por gatilho; aplicada só no `leadforge_test`). `saas-billing/receipt.ts`: `ensureReceipt` (idempotente, lock por ano, só cobrança já paga), `receiptStatusOf` (estorno derivado; só pedido `confirmed` conta), `renderReceiptPdf` sobre `renderDocumentPdf` (sem dependência nova), aviso "não é documento fiscal". PDF conferido visualmente (pdf.js + Playwright) | — | 11 testes puros + 8 de integração (emissão, 6 chamadas paralelas = 1 recibo, números sequenciais, aberta/anulada/inexistente, imutável no banco, estorno total e parcial) |
| 2026-11-25 | 060.2 | `mail.ts`: e-mail de pagamento confirmado com cliente, período, transação, bruto/desconto/crédito, suporte, link `#pagamentos` e PDF anexado (só LegisPro). Reserva atômica `mail-try:` antes de enviar, `email_failed` por tentativa (sem endereço), no máximo 8 tentativas, `resendPaymentConfirmation` (Master) | — | Achado: o teste com `NOW` fixo em 2032 mostrou 3 e-mails em paralelo; a reserva velha era medida com o relógio injetado e a linha usa o do banco. Agora compara com o relógio real. 7 testes novos; saas-billing, catálogo, ponte, cadastro e notificações: 65 arquivos / 934 testes verdes |
| 2026-11-25 | 060.3 | `receipt-access.ts` (lista e PDF do titular pela sessão; Master pela organização da URL; cobrança alheia = 404). Rotas Next `api/saas/recibos` e `api/saas/recibos/[chargeId]/pdf`; rotas Nest `organizacoes/:id/recibos`, `.../cobrancas/:chargeId/recibo` e `.../reenviar-confirmacao` (motivo 10–300, limite por ator). `describeBillingError` mapeia `ReceiptError` (404/409) | — | 4 testes de integração (titular, IDOR, Master × organização, não paga) |
| 2026-11-25 | 060.4 | `PagamentosRecibos` em `/conta/plano#pagamentos`; no Master, link "Recibo", "Reenviar confirmação" (LegisPro) e "Próxima cobrança" em `OrganizacaoCobrancas`; histórico da isenção com responsável e início (`actorName`, "Sistema" quando o prazo vence) | — | 5 + 4 + 1 testes de componente; 253 testes de telas SaaS/Flow verdes. **Adiado:** `receiptUrl` na ponte do LegisPro (o cliente abre `/conta/plano` pela ponte, que já cobre o caso); bloqueio do checkout para isento |
| 2026-11-25 | 060.4B | Aviso ao cliente na central de avisos (Feature-053, categoria Financeiro) quando a isenção é concedida, encerrada pelo Master ou vence (`exemption.ts`: `notifyExemption`; só LegisPro; o motivo interno do Master nunca vai na mensagem; nunca lança). Autorizado pelo dono em 2026-11-25 | — | 1 teste de integração (concedida, repetir não avisa de novo, encerrada, vencida uma vez só, sem o motivo na mensagem) |
| 2026-11-25 | 060.5 | Estorno parcial e total no recibo testados; documentação e `docs/servidor-ajustes-pendentes.md` | — | Falta: `make check` completo, ver as telas no navegador, commit/PR (aguardam pedido do dono) |
