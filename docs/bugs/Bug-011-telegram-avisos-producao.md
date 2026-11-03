# Bug-011 — Bot de avisos do Telegram configurado, mas sem funcionar em produção

| Campo       | Valor                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------- |
| Status      | Em análise (correção de código pronta; causa em produção aguardando o diagnóstico do dono)  |
| Gravidade   | S3                                                                                          |
| Tipo        | Regressão (Fase 9–11: webhook e cron do Telegram passaram para o NestJS)                    |
| Área        | Back_end / infra / docs                                                                     |
| Branch      | `fix/bug-011-telegram-producao`                                                             |
| Aberto em   | 2026-11-02                                                                                  |
| Relacionado | Bug-004 (container `api` na VPS), commit `09cc6879` (Nest Fase 9), Feature-009, Feature-010 |

## 1. Relato

O dono criou o bot no @BotFather, pôs `TELEGRAM_BOT_TOKEN` e
`TELEGRAM_WEBHOOK_SECRET` no `.env` da VPS e registrou o webhook com
`scripts/telegram-webhook.ts`, seguindo `docs/telegram-ativacao.md`. O bot
não funciona: o vínculo da conta e o aviso de ausência não acontecem.

## 2. Reprodução

Em produção, ainda não reproduzido por mim (sem acesso à VPS). Roteiro só
leitura entregue ao dono (seção "Conferir as variáveis sem expor valor" de
`docs/telegram-ativacao.md`, mais `npx tsx scripts/telegram-webhook.ts --info`).

O defeito de código (A2) é reproduzido pelo teste de contrato:

```
npx vitest run Back_end/src/webhooks/webhooks.contract -t "formato"
antes:  expected 401 to be 503   (segredo fora do formato tratado como configurado)
depois: passa
```

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| `Back_end/infra/nest-api-prefixos.txt` | `/api/webhooks` e `/api/cron` desviados para o Nest (`leadforge_api`) |
| `docs/telegram-ativacao.md` (antes) | Mandava recriar só `docker compose up -d website` |
| Memória do Bug-004 | Na VPS o `api` é **outro projeto compose** (`-p leadforge-api -f docker-compose.api.yml`); recriar o `website` não recria o `api` |
| `webhooks.controller.ts` (antes) | Guard próprio com `provided !== expected`, sem `isValidWebhookSecret` |
| `cybersecurity/padrao-de-seguranca.md:94` | Regra vigente: segredo de webhook em tempo constante |
| `lib/telegram/webhook.ts:60` | `requireTelegramWebhookSecret` correto, mas sem nenhum chamador desde a Fase 9 |

## 4. Hipótese (produção)

**A1 — o container `api` não leu as variáveis.** Desde a Fase 9/11 quem
recebe `POST /api/webhooks/telegram` e roda o cron `notificacoes-telegram` é
o NestJS. O guia continuou mandando recriar só o `website`. Container criado
antes da edição do `.env` não vê a variável nova, então:

- webhook sem `TELEGRAM_WEBHOOK_SECRET` → **503** (`webhooks.controller.ts`):
  o Telegram registra o erro, e o `/vincular` nunca chega;
- cron sem `TELEGRAM_BOT_TOKEN` → `disabled: true`
  (`lib/notificacoes/telegramDispatch.ts:228`): nenhum aviso sai.

O que falta para confirmar: a saída do `--info` (último erro 503) e das linhas
`docker exec leadforge_api …` (sem `secret-ok`/`token-ok`). Hipóteses
alternativas cobertas pelo mesmo roteiro: segredo divergente (401), webhook
retomado por um Telegram Trigger do n8n (URL diferente), agendador interno
desligado no `frontcode`.

## 4b. Causa raiz (código) — confirmada

**A2 — guard duplicado e mais fraco no Nest.** Na Fase 9 (`09cc6879`) o
controller ganhou uma cópia do guard com comparação `!==` (não é tempo
constante) e sem checar o formato aceito pelo `setWebhook`. O guard da lib
ficou órfão.

## 5. Correção

- `Back_end/src/webhooks/webhooks.controller.ts`: o handler chama
  `requireTelegramWebhookSecret`, montando o `Request` como em
  `pagamentos.controller.ts`. Tempo constante e formato validado; a cópia
  saiu.
- Testes em `webhooks.contract.integration.test.ts`: segredo fora do formato
  → 503 (reproduz; falhava antes) e segredo certo com update sem mensagem →
  200.
- `env.example`: as três variáveis do Telegram, dizendo que valem para os dois
  containers.
- `docs/telegram-ativacao.md`: qual container usa cada variável, recriar os
  dois, roteiro de conferência sem expor valor e diagnóstico ampliado.

A correção em produção (A1) é operacional: recriar o `leadforge-api` depois
de conferir as variáveis.

## 6. Alcance

- Outras rotas que passaram para o Nest e leem variável nova do `.env` têm o
  mesmo risco operacional (recriar só o `website`). O guia dos demais webhooks
  não manda recriar container específico.
- Outros guards de webhook no Nest (`n8n`, `flow-message`, `wa-sync`) também
  comparam com `!==`. Fora do escopo deste bug (o Telegram é o único com
  guard pronto na lib e regra declarada como vigente); registrar como lacuna
  em `cybersecurity/padrao-de-seguranca.md` se o dono quiser tratar.
- Nenhum dado gravado afetado.

## 7. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-02 | Auditoria; correção de código, testes e guia; roteiro de diagnóstico entregue ao dono | — |
