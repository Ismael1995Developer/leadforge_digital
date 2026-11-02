# Bug-002 — Integração Mercado Pago: webhook sem notificações e limites da Orders API

| Campo       | Valor                                                                  |
| ----------- | ---------------------------------------------------------------------- |
| Status      | Em análise (código corrigido; webhook depende do dono)                 |
| Gravidade   | S1 (webhook) / S3 (campos da order)                                    |
| Tipo        | Defeito antigo                                                         |
| Área        | Back_end (`lib/pagamentos`) + configuração no painel do Mercado Pago   |
| Branch      | `fix/bug-001-env-local-e-mercadopago`; 3.5 em `fix/bug-002-reconciliar-pagamentos` |
| Aberto em   | 2026-10-28                                                             |
| Relacionado | Bug-001; Feature-001; `cybersecurity/padrao-de-seguranca.md` (seção 7) |

## 1. Relato

Pedido do dono: verificar a integração com o Mercado Pago, a partir da queixa
"boleto não aparece". Verificação feita com o MCP do Mercado Pago (aplicação
`6183996647790583`, "Leadforge digital") e chamadas à API com a credencial de
**teste** do `.env.local` (orders `ORDTST…`, todas canceladas).

## 2. O que foi verificado

| Verificação                                                                   | Resultado                                                                 |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Meios ativos da chave pública                                                 | Pix, cartão de crédito, débito virtual Caixa, boleto (`bolbradesco`) ativos |
| Boleto aparece no Payment Brick (local e produção)                            | Sim, em todas as combinações de meios e com CPF/CNPJ preenchido           |
| Order de boleto com o `payment_method_id` do Brick (`bolbradesco`)            | Aceita: `action_required / waiting_payment`, com `ticket_url` e linha digitável; cancelada em seguida |
| `items[].external_code` na Orders API                                         | Aceito e devolvido na resposta (order de Pix R$ 1, cancelada)             |
| Histórico de webhooks da aplicação (MCP `notifications_history`)              | **Nenhuma notificação encontrada**                                        |
| Rotina que reconcilia pagamento pendente sem webhook                          | Não existia; criada no 3.5 (`pagamentos-reconciliacao`, a cada 30 min) |
| Checklist de qualidade do MP × corpo enviado                                  | Faltavam `items[].external_code` e o limite de `description`; `issuer_id` não tem campo na Orders API |

## 3. Achados

### 3.1 Webhook sem notificações (S1, aberto, ação do dono)

O MCP não encontrou nenhuma notificação de webhook para a aplicação. A rota
`/api/pagamentos/webhook` existe e é segura (re-busca a order no MP e, em
produção, exige `MERCADOPAGO_WEBHOOK_SECRET`), mas só funciona se o webhook
estiver cadastrado no painel do Mercado Pago.

Impacto: Pix ou boleto pago **depois** que o cliente fecha a página não dá
baixa automática na fatura, porque não há reconciliação periódica. O boleto
compensa em 1 a 2 dias úteis, então quase sempre cai nesse caso.

Conferir e corrigir (dono):

1. Painel do Mercado Pago → Suas integrações → "Leadforge digital" →
   Webhooks, **modo produção**: URL
   `https://leadforgedigital.com.br/api/pagamentos/webhook`, eventos
   **Order** e **Pagamentos**.
2. Copiar a "assinatura secreta" gerada para `MERCADOPAGO_WEBHOOK_SECRET` na
   VPS e reiniciar o app.
3. Usar "Simular notificação" no painel e conferir resposta 200.

**Causa confirmada (2026-10-28, print do painel enviado pelo dono):** a URL
cadastrada nos dois modos era `https://leadforgedigital.com.br/` (a home),
não a rota do webhook. A home responde `200` a um POST, então o Mercado Pago
dava a notificação como entregue e nada era processado. Todos os eventos
estavam marcados; só **Order** e **Pagamentos** são tratados.

Estado da rota em produção: um POST sem assinatura recebe `401 assinatura
inválida`, o que confirma que `MERCADOPAGO_WEBHOOK_SECRET` já está definida
na VPS (sem ela a resposta seria `503`). Falta conferir, pelo "Simular
notificação", se o valor é o mesmo da assinatura secreta do modo produção.

Outro achado: a aplicação está cadastrada no Mercado Pago como **API de
Pagamentos**, mas o código usa a **API de Orders**. Não impede cobrar, mas a
avaliação de qualidade automática (`quality_evaluation`) recusa as orders.

### 3.2 `description` acima de 150 caracteres (S3, corrigido)

A Orders API documenta no máximo 150 caracteres na `description` da order; a
rota aceita até 255 e a descrição da fatura não tem limite. O teste
direto contra a API não foi feito (bloqueado pela política de transações), então
a base é a documentação. Correção: `mercadoPagoOrderDescription` corta em 150.

### 3.3 `items[].external_code` ausente (S3, corrigido)

Item "Código do item" da Qualidade da integração. Correção:
`mercadoPagoItemExternalCode` envia a referência normalizada (ou `servico`).

### 3.4 O boleto "não funciona"

Causa encontrada e corrigida no **Bug-003**: digitar o CEP no boleto disparava
um erro não crítico do Brick (consulta de CEP do MP com 401) e o checkout
apagava o formulário.

### 3.5 Pagamento aprovado sem webhook nunca dá baixa (S1, corrigido)

Conferido em 2026-11-02 na `main` 2abeed20: o pagamento só é reconsultado no
Mercado Pago por dois caminhos, o webhook e o `GET /api/pagamentos/:id` (tela
de "pendente", enquanto o cliente está com ela aberta). Mesmo com a URL do
webhook certa, uma notificação perdida (API fora do ar no deploy, como no
Bug-004, ou as tentativas do Mercado Pago esgotadas) deixa o Pix ou o boleto
pago sem baixa para sempre. Também fica parado o pagamento aprovado cuja baixa
falhou depois de gravar `approved` (o webhook engole o erro e devolve 200).

**Correção** (toca dinheiro e webhook; plano aprovado pelo dono em 2026-11-02):

1. Extrair o trecho repetido no webhook e no `GET :id` (resultado do gateway →
   `updatePaymentByExternalId` → baixa da fatura e do pacote se aprovado) para
   `lib/pagamentos/reconciliacao.ts`, `applyGatewayResult`. Os dois passam a
   chamá-lo; comportamento igual.
2. `reconcilePendingPayments({ now, limit })` no mesmo arquivo: pagamentos do
   Mercado Pago com `externalId`, criados há no máximo 10 dias, em
   `pending`/`in_process`/`authorized`, ou `approved` com referência
   `invoice:`/`sitepkgcheckout:` cuja baixa ainda não aconteceu. Reconsulta
   cada um no gateway e aplica `applyGatewayResult`. Lote de 50, os mais
   antigos primeiro; falha de um pagamento vira `logCritical` (sem dado
   pessoal) e não interrompe os outros.
3. Cron `pagamentos-reconciliacao` a cada 30 min: `agendador/jobs.ts` +
   `POST /api/cron/pagamentos-reconciliacao` no `cron.controller.ts`, com o
   mesmo guard de máquina das outras rotas de cron.
4. Idempotência: a baixa já é idempotente (índices únicos da FIX.12); rodar o
   cron junto com o webhook, ou duas vezes, não duplica pagamento nem baixa.

Testes (gateway falso, nenhum acesso real ao Mercado Pago): pendente que virou
aprovado dá baixa uma vez só, mesmo rodando duas vezes; recusado só atualiza o
status; mais velho que 10 dias e outro provedor ficam de fora; aprovado com
baixa pendente é retomado; erro de um não para o lote; a rota do cron sem
credencial de máquina recebe 401.

Fora do escopo: o cadastro do webhook no painel (3.1) e o tipo da aplicação
(Payments × Orders), que continuam com o dono.

Decisões na implementação: aprovado cuja fatura já está paga (por este
pagamento ou à mão) não volta ao gateway, para não repetir o log de conflito a
cada 30 min; o do pacote do site só volta enquanto não houver serviço
contratado com aquele pagamento. Pendente com mais de 10 dias fica de fora (o
boleto vence antes disso).

## 4. Correção no código

- `Back_end/src/lib/pagamentos/mercadopago.ts`: `mercadoPagoOrderDescription`
  e `mercadoPagoItemExternalCode`, usados no corpo da order.
- `mercadopago.test.ts`: casos de corte, padrão e código do item.
- 3.5: `Back_end/src/lib/pagamentos/reconciliacao.ts` (`applyGatewayResult`,
  `reconcilePendingPayments`), usado pelo webhook e pelo `GET :id` em
  `pagamentos.controller.ts`; rota `POST /api/cron/pagamentos-reconciliacao`
  (`x-cron-secret`) e job de 30 min em `agendador/jobs.ts`.
- `reconciliacao.integration.test.ts`: os seis casos do plano; a rota entra
  no `cron.contract.integration.test.ts` (503 sem segredo, 401 sem ou com
  segredo errado).

## 5. Alcance

Toda criação de order (cobrança, pacote, gerador de bio, página de teste).
Nenhum dado gravado muda.

## 6. Andamento

| Data       | O que aconteceu                                                            | PR |
| ---------- | -------------------------------------------------------------------------- | -- |
| 2026-10-28 | Verificação via MCP e API de teste; 3.2 e 3.3 corrigidos; 3.1 com o dono   | #490 |
| 2026-10-28 | 3.1: URL errada no painel (home); secret já na VPS; app como "Payments API" | #490 |
| 2026-10-28 | Testes ponta a ponta no checkout (cartão, recusa, Pix, boleto); ver Bug-003 | #490 |
| 2026-11-02 | 3.5: sem reconciliação de pagamento pendente; plano registrado, aguardando aprovação. MCP (credencial de teste) segue sem notificações: não prova nada sobre produção | — |
| 2026-11-02 | 3.5 aprovado e implementado: rotina `pagamentos-reconciliacao` + caminho único com o webhook | — |
