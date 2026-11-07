# 06 — Billing e assinaturas

Autoridade do dinheiro: o backend que emite a cobrança. O site, o Hub e o LegisPro não informam preço nem dão baixa. Isso já é regra do repositório para proposta e fatura.

## O que já existe

| Peça | Status | Uso no ecossistema |
| --- | --- | --- |
| `Invoice` pendente, paga, cancelada; pagamento parcial em `paidAmount` | **EXISTENTE** | Fatura de serviço e, no futuro, fatura de assinatura |
| Recorrência com grupo e dono (`CUSTOMER_LIFECYCLE` versus motor genérico) | **EXISTENTE** | Não reutilizar o motor genérico para a promoção de 90 dias |
| `Payment.externalId` único, status do provedor, incluindo `refunded` | **EXISTENTE** | Idempotência de um pagamento |
| Criação com `idempotencyKey` | **EXISTENTE** | Evitar duas cobranças na mesma tentativa |
| Webhook Mercado Pago com assinatura; falha fechada se o segredo falta | **EXISTENTE** | Provedor atual das cobranças avulsas |
| Reconsulta de Pix/boleto em aberto (cron de reconciliação) | **EXISTENTE** | Webhook perdido não deixa fatura aberta para sempre |
| Ciclo de 7 dias → cobrança → carência → suspensão | **EXISTENTE** | Pacotes atuais. Não é o Free permanente nem a promoção de 90 dias |
| `billingBlocked` em D+16 fora do ciclo, e ao suspender dentro do ciclo | **EXISTENTE** | Trava interna de proposta, contrato e fatura nova |
| Política de reembolso de produto | não encontrada como fluxo de negócio | **PROPOSTO** |

Há cancelamento de pagamento de fatura em `Back_end/src/lib/pagamentos/cancel-invoice-payment.ts`. Isso não é uma política de reembolso ao assinante (prazo, proporcional, estorno parcial).

## Provedor — DECISÃO PENDENTE

O código atual implementa Mercado Pago atrás de uma interface (`Back_end/src/lib/pagamentos`). O documento do LegisPro prefere preapproval do Mercado Pago para a assinatura daquele produto. Este plano não fecha o provedor do ecossistema. A escolha espera uma comparação escrita de custo, com tabela do próprio provedor, não estimativa daqui.

| Opção | Situação | O que medir antes de escolher |
| --- | --- | --- |
| Mercado Pago | **EXISTENTE** para pagamento avulso | taxa de Pix, cartão, boleto, assinatura/preapproval, saque, contestação, prazo de liquidação |
| Stripe Billing | não integrado | disponibilidade de Pix, IOF, spread, nota fiscal, conta no Brasil |
| Asaas, Pagar.me ou Efí | não integrado | mensalidade, boleto recorrente, split, antecipação, suporte a estorno |

Critério mínimo da comparação: custo em R$ para 100, 500 e 2.000 assinaturas mistas (Pix e cartão), prazo de recebimento, estorno, idempotência de webhook e se a assinatura recorrente exige mandato separado do pagamento avulso. Enquanto isso, fatura avulsa continua no gateway atual. Assinatura de plano não entra em produção.

Não contratar outro gateway "para testar" em paralelo no mesmo fluxo.

## Modelo proposto da assinatura

Nomes de trabalho, ainda sem migration:

- `Product`, `Plan`, `CommercialOfferVersion` — catálogo versionado.
- `SoftwareSubscription` — uma por produto e conta titular; aponta para a versão; guarda estado, início, fim do período e fim da promoção.
- **Atualização 2026-11-06 (D18 definida):** a cobrança de assinatura não usa `Invoice`; vive em tabelas SaaS próprias (`SaasCharge` e relacionadas), conforme `Feature-015`. O texto abaixo é o histórico da proposta anterior.
- `SubscriptionInvoice` — pode ser uma `Invoice` com origem nova, para não inventar um segundo contas a receber. **DECISÃO PENDENTE** na feature: coluna de origem versus tabela própria. Preferência deste plano: estender `Invoice` com origem e chave de idempotência, porque baixa, link público e reconciliação já estão lá.
- `BillingEvent` — `eventId` único do webhook ou do job. Replay devolve o resultado já gravado.

Estado sugerido da assinatura, distinto do estado do pagamento:

| Estado | Significado |
| --- | --- |
| `FREE` | Piso permanente, sem fatura de plano |
| `PROMO_ACTIVE` | Free mais o pacote promocional ainda dentro do prazo concedido; sem fatura |
| `AWAITING_PAYMENT` | Há fatura de Plus ou Premium e o acesso pago ainda não venceu |
| `ACTIVE` | Período pago em dia; o direito é o do plano pago, não a soma com a promoção |
| `PAST_DUE` | Fatura vencida dentro da carência configurada |
| `READ_ONLY` | Atraso além da carência; exportação e regularização |
| `SUSPENDED` | Plano pago com acesso operacional bloqueado; dado preservado. Não é o destino do Free |
| `CANCEL_AT_PERIOD_END` | Cliente cancelou o pago; usa até o fim já pago e depois volta ao Free |
| `ENDED` | Organização encerrou a conta de propósito |
| `REFUNDED` | Período pago estornado; volta ao Free, sem repetir a promoção |

O ciclo de vida atual não tem `FREE` nem `PROMO_ACTIVE`. Não mapear os 90 dias para `TRIAL`: `TRIAL` hoje termina em cobrança. Quando a promoção vence, o estado volta a `FREE`. Excesso de uso fica marcado na organização (`overQuota`), sem mudar o estado para suspenso.

## Inadimplência de plano pago — PROPOSTO

Default editável, separado do Free e separado do `BILLING_BLOCK_GRACE_DAYS` (15) dos contratos de agência:

- vencimento: acesso pleno no dia D;
- D+1 a D+3: `PAST_DUE`, avisos, acesso pleno;
- D+4 a D+5: `READ_ONLY` no produto daquela assinatura;
- D+6: `SUSPENDED` naquele produto.

A régua numérica copia, de propósito, o cliente já pagante do ciclo atual, para a operação não aprender dois calendários sem necessidade. A diferença é o escopo: só o produto inadimplente. Contrato de serviço da agência não suspende o ERP, e atraso do ERP não liga `billingBlocked` da agência.

Pagamento confirmado volta a `ACTIVE` na mesma transação que baixa a fatura e registra o evento. Efeito no LegisPro é mensagem depois do commit; se a API falhar, a assinatura permanece `ACTIVE` e o job repete a liberação. Falha de e-mail não desfaz a baixa (regra já vigente de efeito colateral).

## Cancelamento — PROPOSTO

- Pelo assinante do plano pago: fim no último dia pago, estado `CANCEL_AT_PERIOD_END`, depois `FREE`.
- Pela inadimplência do plano pago: `SUSPENDED` e, depois do prazo da versão sem pagamento, volta a `FREE` com a regra de excesso. Não apaga dado para "encerrar".
- Pela LeadForge, por abuso ou ordem legal: suspensão imediata, com motivo na trilha e sem apagar o financeiro.
- Free e promoção: encerrar a conta não gera fatura. Sair da promoção no meio do prazo é permitido e cai no Free na hora.

## Reembolso — PROPOSTO e DECISÃO PENDENTE na política comercial

Sugestão para a primeira versão, até o proprietário fechar:

- Free e promoção: nada a estornar.
- Primeiros 7 dias do primeiro pagamento de Plus ou Premium: estorno integral daquele período; a conta volta ao Free e não reabre a promoção.
- Depois disso: sem estorno proporcional automático. Exceção manual de admin, com motivo, valor e trilha.
- Estorno parcial não reabre promoção de 90 dias.
- O status `refunded` já cabe em `Payment`. Falta o fluxo de negócio, a chamada ao provedor e o vínculo com a assinatura. Isso espera o provedor escolhido, porque cada um estorna de um jeito.

## Conciliação e idempotência — EXISTENTE no pagamento, PROPOSTO na assinatura

Regras a preservar:

1. A baixa nasce de consulta ao provedor ou de webhook cuja assinatura foi validada, não do corpo cru sozinho. A reconciliação atual já segue esse caminho.
2. `externalId` único continua impedindo dois `Payment` para a mesma cobrança do provedor.
3. Período de assinatura tem chave única `(subscription, periodStart)`.
4. Webhook repetido com o mesmo `eventId` não muda estado de novo e não envia segundo e-mail.
5. Dois webhooks simultâneos disputam trava da assinatura e releem o estado. O padrão de segurança ainda marca como suspeita, a confirmar, uma corrida de dois webhooks no checkout atual. A feature de assinatura precisa de teste de concorrência, não herda essa dúvida.
6. Job diário compara fatura, pagamento e status no produto (LegisPro ou Flow) e corrige só o lado que não é autoridade.

## Nota fiscal e contabilidade

**DECISÃO PENDENTE.** Este repositório não emite NFS-e. Cobrança de software recorrente pode exigir nota. Não escolher emissor nesta etapa.

## Separação das contas

Fatura de serviço da agência, folha, distribuição de lucro e fechamento por horas permanecem como estão. Assinatura de software não entra no `BillingRun` de horas. Consolidação financeira da empresa pode, no futuro, ler os totais; não move lançamento de espaço.
