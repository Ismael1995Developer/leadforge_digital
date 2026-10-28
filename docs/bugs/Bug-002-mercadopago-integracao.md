# Bug-002 — Integração Mercado Pago: webhook sem notificações e limites da Orders API

| Campo       | Valor                                                                  |
| ----------- | ---------------------------------------------------------------------- |
| Status      | Em análise (código corrigido; webhook depende do dono)                 |
| Gravidade   | S1 (webhook) / S3 (campos da order)                                    |
| Tipo        | Defeito antigo                                                         |
| Área        | Back_end (`lib/pagamentos`) + configuração no painel do Mercado Pago   |
| Branch      | `fix/bug-001-env-local-e-mercadopago`                                  |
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
| Rotina que reconcilia pagamento pendente sem webhook                          | **Não existe**: só o webhook e o polling da tela de pendente consultam o MP |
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

Hipótese a descartar: o MCP pode só enxergar o modo de teste. Se o painel de
produção já mostrar o webhook com entregas recentes, este item vira
"Não é bug".

### 3.2 `description` acima de 150 caracteres (S3, corrigido)

A Orders API documenta no máximo 150 caracteres na `description` da order; a
rota aceita até 255 e a descrição da fatura não tem limite. O teste
direto contra a API não foi feito (bloqueado pela política de transações), então
a base é a documentação. Correção: `mercadoPagoOrderDescription` corta em 150.

### 3.3 `items[].external_code` ausente (S3, corrigido)

Item "Código do item" da Qualidade da integração. Correção:
`mercadoPagoItemExternalCode` envia a referência normalizada (ou `servico`).

### 3.4 O boleto na proposta

Não reproduzido no código atual; a causa depende do caso concreto do dono
(proposta editada depois de enviada troca o link; Pix com desconto restringe a
cobrança ao Pix). Fica aguardando exemplo.

## 4. Correção no código

- `Back_end/src/lib/pagamentos/mercadopago.ts`: `mercadoPagoOrderDescription`
  e `mercadoPagoItemExternalCode`, usados no corpo da order.
- `mercadopago.test.ts`: casos de corte, padrão e código do item.

## 5. Alcance

Toda criação de order (cobrança, pacote, gerador de bio, página de teste).
Nenhum dado gravado muda.

## 6. Andamento

| Data       | O que aconteceu                                                            | PR |
| ---------- | -------------------------------------------------------------------------- | -- |
| 2026-10-28 | Verificação via MCP e API de teste; 3.2 e 3.3 corrigidos; 3.1 com o dono   | —  |
