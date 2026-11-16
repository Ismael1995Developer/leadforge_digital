# Bug-031 — Pedido de estorno recusado mostra só "Não foi possível enviar o pedido agora"

| Campo       | Valor                                                                 |
| ----------- | --------------------------------------------------------------------- |
| Status      | Corrigido no código (aguardando merge e deploy)                       |
| Gravidade   | S3 (o estorno tem contorno pelo Master, mas o titular fica sem saída) |
| Tipo        | Defeito antigo                                                        |
| Área        | Front_End (`FlowContratar`)                                           |
| Branch      | `feat/feature-036-checkout-legispro` (junto da Feature-036)           |
| Aberto em   | 2026-11-16                                                            |
| Relacionado | Feature-022.7 (pedido de estorno), Feature-036 (2FA na 1ª compra)     |

## 1. Relato

Titular com assinatura ativa do LegisPro abriu "Pedir estorno" em
`/conta/plano`, escreveu o motivo e enviou. A tela respondeu "Não foi possível
enviar o pedido agora." sem dizer o que fazer.

## 2. Reprodução

`FlowContratar.test.tsx`, bloco "pedido de estorno (Bug-031)". Contra o
componente da `main`: 2 falham (recusa por 2FA e recusa com mensagem do
servidor viravam a frase genérica); com a correção os 3 passam.

## 3. Causa raiz

`FlowContratar.requestRefund` só tratava 409; qualquer outra recusa virava a
frase genérica, inclusive `403 TWO_FACTOR_REQUIRED` (estorno sempre exige 2FA:
`requestRefundAsHolder`, `self-service.ts`) e o texto específico que o servidor
manda. **Hipótese para o caso real** (sem acesso aos logs da VPS): titular sem
2FA ativo — com a Feature-036 a primeira compra deixa de exigir 2FA, o que
tornaria o caso comum.

## 4. Correção

Recusa por 2FA mostra o aviso "Ative a verificação em duas etapas para pedir
estorno" com link para `/conta/seguranca` (`AvisoDuasEtapas` ganhou `acao`);
429 diz quanto esperar; as demais mostram a mensagem do servidor.

## 5. Alcance

Só a tela. Nenhum dado afetado. A regra (estorno exige 2FA) não mudou.

## 6. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-16 | Relato do dono com print; reprodução e correção | #579 |
