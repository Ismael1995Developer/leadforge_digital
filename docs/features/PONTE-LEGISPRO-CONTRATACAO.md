# Ponte LeadForge → LegisPro: contratação confirmada

Contrato do campo `hiring` da ponte de assinaturas SaaS (`POST /api/platform/tenants/:slug/provision`), usado pelo **Guia Inteligente** do LegisPro (aprendizado contextual do painel). Exemplos e identificadores são fictícios.

## Por que existe

O LegisPro precisa saber quando começa uma **nova contratação** para reiniciar o aprendizado do escritório. Só o acesso (`access`) não serve: ele também sai de `awaiting_payment` para `active` quando um pagamento atrasado é regularizado, e isso **não** é contratação nova. O LegisPro não tem como distinguir sozinho, então a LeadForge informa.

## Auditoria da ponte (estado antes desta mudança)

- A ponte é um **job que converge estado** (`syncOrganizationToLegispro`), não um webhook por evento. Cada rodada manda o estado atual: `access`, `modules`, `limits`, `plan`. Reenvio é o normal, e a rota do LegisPro é idempotente.
- Não havia identificador de contratação no payload. Existe, no banco da LeadForge, um estável: `SaasSubscription.id`.
  - Renovação = novas cobranças (`SaasCharge`) da **mesma** assinatura.
  - Atraso regularizado = a mesma assinatura sai de `past_due` para `active`.
  - Upgrade e downgrade atualizam `packageCode` da **mesma** linha (`SaasSubscriptionChange`).
  - Só `subscribe` cria outra assinatura, depois de uma encerrada (`ended`) ou reembolsada (`refunded`).
- `access` (`loadProductAccess`) continua sendo a regra de acesso e **não muda**. Cobrança, preços, entitlements e regras de assinatura não foram alterados.

## O campo

```json
{
  "access": "active",
  "modules": ["processos", "sij"],
  "hiring": {
    "id": "assinatura-exemplo-0002",
    "confirmedAt": "2026-10-01T12:00:00.000Z",
    "packageCode": "plus"
  }
}
```

| Campo         | Significado                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------------------- |
| `id`          | Id da `SaasSubscription` paga vigente. Opaco. Igual em renovação, regularização, upgrade e reenvio.               |
| `confirmedAt` | Momento do **primeiro pagamento confirmado** dessa assinatura (ISO 8601). Ordena eventos fora de ordem.           |
| `packageCode` | Pacote vigente, só como contexto (o LegisPro não decide por ele; os módulos já vão em `modules`).                 |

Não vão: valores, preços, ciclo de cobrança, cupom, dados do pagador, e-mail ou documento.

### Quando a LeadForge manda

Só quando **as duas** condições valem: `access = "active"` **e** existe assinatura em estado de quem já pagou (`active`, `past_due`, `cancel_at_period_end`, `read_only`, `suspended`) com ao menos uma cobrança paga. Não mandam `hiring`: teste gratuito, pacote isento, `pending_payment`, `abandoned`, `awaiting_payment`, `suspended_refund`, `ended`, `refunded`. Falha ao ler a contratação não derruba o sync: segue sem `hiring` nessa rodada e a próxima repete.

## Regras de negócio

| Situação                                           | `hiring` enviado                       | Efeito no LegisPro                                      |
| -------------------------------------------------- | -------------------------------------- | ------------------------------------------------------- |
| Primeira contratação depois do teste ou de uma isenção | `id` novo | **Reinicia** o ciclo, uma vez (LegisPro A5.6; antes dele, só registra) |
| Assinatura antiga que passa a enviar o campo        | `id` novo, `confirmedAt` antigo        | Só registra; preserva                                   |
| Renovação                                          | mesmo `id` e `confirmedAt`             | Preserva                                                |
| Regularização de pagamento (atraso → pago)         | mesmo `id` e `confirmedAt`             | Preserva                                                |
| Upgrade ou downgrade                               | mesmo `id`; `modules` mudam            | Preserva; módulo **novo** reapresenta as orientações dele |
| Webhook ou rodada duplicada, simultânea ou reprocessada | mesmo `id`                        | Preserva (uma única decisão por contratação)            |
| Cancelamento ou reembolso e **nova** contratação   | `id` novo e `confirmedAt` mais recente | **Reinicia** o ciclo, uma vez                           |
| Evento atrasado (contratação antiga chega depois)  | `id` antigo e `confirmedAt` mais antigo | Ignorado, sem desfazer a contratação nova               |
| Bridge antiga, campo ausente ou malformado         | —                                      | Nada muda e nada quebra                                 |

A preferência individual de ligar ou desligar as orientações **nunca** é alterada. Aprendizado é separado de termos e consentimentos legais, que têm tabelas e fluxos próprios e não são tocados.

## Compatibilidade e idempotência

- **LegisPro antigo ignora** `hiring` (chave desconhecida). **LeadForge antiga** não manda: o LegisPro não reinicia nada.
- A decisão no LegisPro é um `UPDATE` condicional atômico por escritório: chamadas simultâneas reiniciam uma vez só.
- A ordem vem de `confirmedAt`, não da ordem de chegada.

## Ordem de publicação

1. **LegisPro primeiro** (migration aditiva `20261205120000_learning_guide` com a coluna de contratação e o código que aceita `hiring`). Sem `hiring` ele se comporta como antes, então não há janela de risco.
2. **LeadForge depois** (passa a enviar `hiring`). Quem já pagava antes registra o primeiro `id` sem reiniciar.
3. Rollback: reverter a LeadForge para de enviar; reverter o LegisPro volta à imagem anterior, que ignora as tabelas novas.

## Evidência de integração (sintética)

Executada com o cliente HTTP real da LeadForge contra o LegisPro (servidor de desenvolvimento) e banco descartável, 18 verificações: primeira contratação registra; renovação e reenvio preservam; atraso regularizado preserva; upgrade reapresenta só as orientações do módulo novo; seis chamadas simultâneas reiniciam uma vez; evento fora de ordem é ignorado; bridge antiga e `hiring` inválido não quebram; reembolso e recontratação reiniciam; declaração de maioridade e recibos intactos; payload sem valores financeiros.

## Testes

- `Back_end/src/lib/saas-legispro-bridge/hiring.test.ts`: id e confirmação, renovação, regularização, upgrade, nova contratação.
- `Back_end/src/lib/saas-legispro-bridge/sync-hiring.test.ts`: o que vai no payload e quando não vai, e falha de leitura.
- No LegisPro: `src/lib/aprendizado/aprendizado.integration.test.ts` (PostgreSQL) e `src/app/api/platform/tenants/[slug]/provision/route.access.test.ts`.
