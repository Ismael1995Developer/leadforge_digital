# wpp-gateway

Gateway de **WhatsApp multi-sessão** baseado em [Baileys](https://github.com/WhiskeySockets/Baileys)
(WebSocket, não-oficial). Mantém 1 conexão por conta viva, gera o QR de pareamento e
expõe uma API **REST + SSE interna** consumida pelo painel Next.js (LeadForge OS).

Roda como **container próprio** (não exposto publicamente) na mesma rede Docker do painel.
É deliberadamente autocontido para ser **reutilizável** em outros projetos — basta copiar a
pasta e trocar as variáveis de ambiente.

> ⚠️ Baileys viola os Termos de Serviço do WhatsApp; use **números dedicados**. A migração
> para a **Cloud API oficial** é o caminho seguro de longo prazo (mesmo contrato de rotas).

## Rodando local

```bash
cp .env.example .env      # ajuste WPP_GATEWAY_TOKEN
npm install
npm run dev               # sobe em http://localhost:8080
```

## Variáveis de ambiente

| Var | Descrição |
| --- | --- |
| `PORT` | Porta HTTP interna (default 8080). |
| `WPP_GATEWAY_TOKEN` | Segredo exigido no header `x-gateway-token` de toda rota (exceto `/health`). |
| `WPP_SESSIONS_DIR` | Pasta de credenciais Baileys + cache de conversas (volume no Docker). |
| `WPP_MAX_MESSAGES_PER_CHAT` | Quantas mensagens recentes manter por conversa no cache local (default `100`). O histórico completo fica no Postgres; este número só define o quanto o gateway consegue reenviar sozinho depois de uma queda do painel. |
| `WPP_SYNC_FULL_HISTORY` | `1` pede o histórico completo ao parear/retomar em vez do recorte recente; use com cautela porque aumenta carga/instabilidade. |
| `WPP_SYNC_WEBHOOK_URL` | URL server-to-server do painel para espelhar contatos, conversas e mensagens no Postgres (ex.: `http://website:3000/api/whatsapp-webhooks/wa-sync`). |
| `WPP_SYNC_WEBHOOK_SECRET` | Segredo do webhook de sincronização — **sem fallback**: precisa ser idêntico ao `WPP_SYNC_WEBHOOK_SECRET` do painel. Ausente aqui, a sincronização fica desligada (avisado no log ao subir) e o painel não mostra conversa nenhuma, porque ele lê do Postgres, não do gateway. |
| `WPP_ALLOWED_SESSIONS` | CSV de IDs de sessão permitidos (= espaços: `marketing,solar,myfamily,particular`). |
| `LOG_LEVEL` | Nível do log pino. |

### Telegram (conta via QR, Feature-010) — opcional

Sem as quatro variáveis abaixo o módulo fica desligado e o GramJS nem é carregado
(memória e risco zero para as sessões do WhatsApp). Variável inválida desliga o
módulo e aparece no log só pelo nome.

| Var | Descrição |
| --- | --- |
| `TELEGRAM_API_ID` / `TELEGRAM_API_HASH` | App criado pelo dono em my.telegram.org. Segredo (o hash): só neste container. |
| `TG_SESSION_KEY` | Chave AES-256 (exatamente 32 bytes em base64: `openssl rand -base64 32`) que cifra a sessão em `<WPP_SESSIONS_DIR>/telegram/<espaço>/session.enc`. Fora do volume. Trocar a chave invalida as sessões salvas (reconectar pelo QR). |
| `TG_ALLOWED_SESSIONS` | CSV dos espaços que podem ter conta do Telegram (ex.: `marketing`). |
| `TG_SYNC_WEBHOOK_URL` | POST do Nest que grava a mensagem (`/api/webhooks/telegram-account`). Sem ela, o texto fica na fila cifrada do volume e o WhatsApp segue. |
| `TG_SYNC_WEBHOOK_SECRET` | Header `x-tg-sync-secret`. O mesmo valor no container da API. Não é o segredo do bot de avisos. |

Rotas `/telegram/sessions` (`GET` lista, `GET :id/status`, `POST :id/start`,
`POST :id/password`, `POST :id/logout`, `GET :id/events` SSE). Todas exigem o
`tenant` (query) ou `tenantId` (corpo); conta de outro tenant responde 404.

## Rotas (todas exigem `x-gateway-token`, exceto `/health`)

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/health` | Liveness (sem auth). |
| GET | `/sessions` | Status de todas as sessões permitidas. |
| POST | `/sessions/:id/start` | Inicia/retoma a sessão (dispara QR se preciso). |
| POST | `/sessions/:id/logout` | Encerra a sessão e apaga as credenciais. |
| GET | `/sessions/:id/status` | Status + QR atual (se pareando). |
| GET | `/sessions/:id/chats` | Lista de conversas em cache. |
| GET | `/sessions/:id/messages?jid=&limit=` | Histórico de uma conversa. |
| POST | `/sessions/:id/send` | Envia texto: `{ jid, text }`. |
| GET | `/sessions/:id/events` | **SSE**: `qr` \| `status` \| `message` \| `chat`. |

O painel Next **nunca** fala direto com este serviço — ele faz proxy server-side em
`/api/whatsapp/*`, injetando o token e validando a permissão de espaço do usuário.
