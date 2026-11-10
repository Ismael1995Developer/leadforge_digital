# Telegram nativo — ativação

O bot da LeadForge fala direto com o app: o Telegram entrega os updates em
`POST /api/webhooks/telegram`, e o app responde e avisa pela Bot API. **O n8n
não faz parte deste caminho** (decisão do proprietário, 2026-10-02).

O que funciona hoje:

1. **Vínculo da conta.** A pessoa gera um código em **Minha conta →
   Telegram** e manda `/vincular <código>` ao bot — ou toca em "Abrir no
   Telegram", que já leva o código (`/start <código>`).
2. **Um aviso operacional: jornada sem tarefa em andamento**
   (`task.activity_missing`). Quando o monitor de atividade cria essa
   notificação, o cron `notificacoes-telegram` (a cada 5 min, agendador
   interno) a entrega no chat de quem está parado — só se a ausência ainda
   for a mesma no momento do envio.

Lead novo, CRM, inbox e automações pelo Telegram ainda não existem.

## Entrega do aviso (`lib/notificacoes/telegramDispatch.ts`)

- Destino: só `User.telegramChatId` gravado. Sem chat, inativo ou usuário
  apagado = **não entregável** (sem erro, sem nova tentativa).
- Idempotência: uma linha de `NotificationDelivery` por notificação e canal
  (`TELEGRAM`), e uma reserva por compare-and-swap antes de cada envio — duas
  varreduras ao mesmo tempo nunca mandam a mesma notificação duas vezes.
- Retry: até 3 tentativas, com no mínimo 2 minutos entre elas, para 5xx, rede
  e tempo esgotado. 403/400 (bot bloqueado, chat inexistente) = não
  entregável. 429 ou token recusado (401/404) = a varredura para e o resto
  fica para a próxima.
- Só avisos das últimas 24 h são considerados.
- Independente do e-mail: cada canal tem a sua entrega e o seu cron; falha no
  Telegram não toca a entrega por e-mail da mesma notificação.
- Sem `TELEGRAM_BOT_TOKEN`, o cron responde `disabled: true` e não grava nada.

## Variáveis de ambiente

| Variável | Segredo? | Para quê |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | **sim** | Token do bot (BotFather). Só o servidor usa, para responder pela Bot API. |
| `TELEGRAM_WEBHOOK_SECRET` | **sim** | Segredo que o Telegram manda no header `X-Telegram-Bot-Api-Secret-Token`. 1 a 256 caracteres, só `A-Z a-z 0-9 _ -`. Diferente do token. |
| `TELEGRAM_BOT_USERNAME` | não | `@` do bot, para a tela mostrar o nome e o link `t.me`. Opcional: sem ele, a tela mostra só a instrução. |

Sem `TELEGRAM_WEBHOOK_SECRET` a rota responde 503 (desligada, não quebrada).
Nenhuma das três é lida por `LEADFORGE_N8N_API_KEY` ou depende dela.

O aviso de ausência também precisa de `INTERNAL_SCHEDULER=on` e
`CRON_SECRET` (já existentes, do agendador interno).

**Onde ficam em produção:** no `.env` compartilhado da VPS, lido por **dois**
containers (Bug-011):

| Container | O que usa do Telegram |
|---|---|
| `leadforge_api` (Nest) | `POST /api/webhooks/telegram` (segredo) e o cron `notificacoes-telegram` (token). Desde a Fase 10/11 esses prefixos só existem no Nest (`Back_end/infra/nest-api-prefixos.txt`). |
| `frontcode` (`website`, Next) | Tela **Minha conta → Telegram** (`TELEGRAM_BOT_USERNAME`) e o agendador interno que dispara o cron (`INTERNAL_SCHEDULER`, `CRON_SECRET`). |

O Watchtower recria cada container com as variáveis de quando ele foi
criado. Depois de editar o `.env`, recrie **os dois**, senão a mudança não
vale no `api` e o webhook segue em 503:

    docker compose up -d website
    docker compose -p leadforge-api -f docker-compose.api.yml up -d

(Na VPS o `api` é um projeto compose separado, na mesma pasta do
`frontcode`; rode como `root`.)

## Passo a passo

1. Criar o bot no **@BotFather** (`/newbot`) e guardar o token.
2. Gerar o segredo do webhook — por exemplo `openssl rand -hex 32` (hex já
   está no formato aceito).
3. Configurar as variáveis no `.env` da VPS e recriar **os dois** containers
   (acima).
4. Publicar a aplicação. A migration
   `20261002200000_notification_channel_telegram` é aplicada sozinha: o
   entrypoint roda `prisma migrate deploy` a cada boot e não sobe a app se
   ela falhar.
5. Registrar o webhook. **O script não existe dentro da imagem de produção**
   (ela não leva `scripts/` nem `src/`), e ele só fala com a Bot API — rode
   de um checkout local, com token e segredo só na sessão do terminal, nunca
   em arquivo:

       $env:TELEGRAM_BOT_TOKEN = Read-Host "Token do bot"
       $env:TELEGRAM_WEBHOOK_SECRET = Read-Host "Segredo do webhook (o mesmo do .env da VPS)"
       npx tsx scripts/telegram-webhook.ts --set https://leadforgedigital.com.br/api/webhooks/telegram
       Remove-Item Env:TELEGRAM_BOT_TOKEN, Env:TELEGRAM_WEBHOOK_SECRET

   O script nunca imprime token nem segredo, e recusa URL fora de HTTPS, outro
   caminho e segredo fora do formato antes de chamar o Telegram.
6. Conferir: `npx tsx scripts/telegram-webhook.ts --info` (só leitura) — URL
   registrada, fila e último erro.
7. Testar pela tela **Minha conta → Telegram**: gerar código, abrir no
   Telegram, e o bot responde "Pronto! Este chat está conectado…".

**Um bot tem um webhook só.** Se o mesmo bot estava ligado a um workflow do
n8n (Telegram Trigger), o `--set` toma o lugar dele — desative o workflow
antes, para ninguém procurar o vínculo no lugar errado.

## Diagnóstico

| Sintoma | Causa provável |
|---|---|
| `--info` mostra "URL registrada: (nenhuma)" | Webhook não registrado — o Telegram não manda nada, o vínculo nunca acontece e, sem chat vinculado, nenhum aviso sai. Rode o passo 5 (`--set`). Um Telegram Trigger do n8n desativado, um `--delete` ou um token novo do bot também deixam a URL vazia. **Causa do Bug-011.** |
| `--info` mostra "Último erro: … 401" | Segredo do servidor diferente do registrado. Rode `--set` de novo. |
| `--info` mostra "… 503" | `TELEGRAM_WEBHOOK_SECRET` ausente ou fora do formato **no container `api`** — por exemplo, o `.env` foi editado e só o `website` foi recriado. |
| Cron responde `disabled: true` | `TELEGRAM_BOT_TOKEN` ausente no container `api`. Mesma causa. |
| `--info` mostra uma URL do n8n | Um workflow com Telegram Trigger retomou o webhook. Desative o workflow e rode `--set` de novo. |
| Vinculou, mas o bot não respondeu | `TELEGRAM_BOT_TOKEN` ausente ou errado. O vínculo vale mesmo assim (a resposta é secundária); o log técnico registra `telegram / webhook-reply` com o código do erro. |
| O bot ignora a mensagem | Só chat **privado** e só `/vincular` ou `/start` com código de 6 dígitos são tratados. Grupo e canal são ignorados de propósito. |
| Conectado, mas o aviso de ausência não chega | Agendador interno desligado; ou a entrega ficou como não entregável (veja `NotificationDelivery` do canal `TELEGRAM`: o campo `error` diz o motivo); log técnico `tarefas / notification-telegram`. |

### Conferir as variáveis sem expor valor

Na VPS, como `root`. Cada linha só imprime `ok` quando a variável existe no
container; o valor nunca aparece:

    docker exec leadforge_api sh -c '[ -n "$TELEGRAM_WEBHOOK_SECRET" ] && echo secret-ok; [ -n "$TELEGRAM_BOT_TOKEN" ] && echo token-ok'
    docker exec frontcode sh -c '[ -n "$TELEGRAM_BOT_USERNAME" ] && echo username-ok; [ "$INTERNAL_SCHEDULER" = on ] && echo agendador-ok; [ -n "$CRON_SECRET" ] && echo cron-ok'

Faltou alguma linha no `leadforge_api`: recrie o projeto `leadforge-api`
(acima).

## Segurança

- O guard é o segredo do webhook, comparado em tempo constante — no Nest pelo
  mesmo `requireTelegramWebhookSecret` da lib (Bug-011: havia uma cópia com
  `!==` no controller).
- Corpo com teto de 256 KB; estrutura validada; update não suportado, grande
  demais ou malformado recebe 200 e é ignorado (o Telegram repete qualquer
  não-2xx).
- `update_id` já tratado é descartado; depois de um restart, o reenvio do
  mesmo chat é idempotente e não conta no rate limit.
- O rate limit por chat (5 tentativas erradas em 10 minutos) é o mesmo de
  antes, em `lib/telegram/link.ts`.
- Nada de token, segredo, chatId, código ou texto da mensagem vai para log.
- Testes nunca alcançam `api.telegram.org` (`test/guard-telegram.ts`).

## Legado n8n (remoção futura)

- Rota `POST /api/internal/notificacoes/telegram/vincular` (+ teste), que o
  n8n chamava com `X-N8N-Key`. Continua no ar, sem uso pelo caminho nativo.
- Qualquer workflow de Telegram no n8n (não versionado neste repositório).
- `LEADFORGE_N8N_API_KEY` continua necessária para as **outras** rotas
  internas do n8n; só o Telegram deixa de depender dela.
