# Bug-011 — Bot de avisos do Telegram configurado, mas sem funcionar em produção

| Campo       | Valor                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------- |
| Status      | Causa confirmada; webhook sendo registrado em produção pelo dono                            |
| Gravidade   | S3                                                                                          |
| Tipo        | Ambiente (webhook não registrado) + Regressão de código (guard no Nest, Fase 9)             |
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

Em produção, pelo roteiro só leitura rodado pelo dono em 2026-11-02 (seção
"Conferir as variáveis sem expor valor" de `docs/telegram-ativacao.md`, mais
`getWebhookInfo`): URL do webhook **vazia**, 0 updates pendentes, nenhuma
chamada do Telegram nos logs das últimas 24 h.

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
| `docker exec leadforge_api` / `frontcode` (dono, 2026-11-02) | secret, token, username, agendador e cron: todos `ok` |
| `getWebhookInfo` (dono, 2026-11-02) | URL vazia, 0 pendentes |
| Logs das últimas 24 h | nenhuma chamada do Telegram |

## 4. Causa raiz (produção) — confirmada

**O webhook do bot não está registrado no Telegram.** Com a URL vazia, o
Telegram não entrega update nenhum para `POST /api/webhooks/telegram`: o
`/vincular` nunca chega, nenhum `User.telegramChatId` é gravado e, sem chat
vinculado, o cron `notificacoes-telegram` não tem a quem entregar (marca
"Usuário sem Telegram conectado"). Um único ponto parado explica os dois
sintomas.

Descartada: a hipótese inicial (**A1**, container `api` sem as variáveis). Os
dois containers têm todas elas.

Por que a URL está vazia não dá para provar daqui (o Telegram não guarda
histórico). Caminhos possíveis, todos fora do código do app:
`--set` nunca concluído (o script recusa URL fora de HTTPS, caminho diferente
ou segredo fora do formato antes de chamar o Telegram); um `--delete`; um
Telegram Trigger do n8n desativado, que chama `deleteWebhook` no mesmo bot; ou
um token novo do @BotFather, já que o webhook pertence ao bot.

**Correção operacional:** registrar com `--set` apontando para
`https://leadforgedigital.com.br/api/webhooks/telegram`, com o mesmo
`TELEGRAM_WEBHOOK_SECRET` do `.env`. Conferir com `--info` (URL preenchida,
sem último erro) e refazer o vínculo em **Minha conta → Telegram**. Não exige
recriar container.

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
| 2026-11-02 | Diagnóstico do dono: variáveis ok nos dois containers, webhook não registrado (URL vazia). A1 descartada; registro do webhook em andamento | — |
