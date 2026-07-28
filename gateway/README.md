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
| `WPP_MAX_MESSAGES_PER_CHAT` | Quantas mensagens recentes manter por conversa no cache local (default `500`). |
| `WPP_SYNC_FULL_HISTORY` | `1` tenta puxar mais histórico ao parear/retomar; use com cautela porque aumenta carga/instabilidade. |
| `WPP_SYNC_WEBHOOK_URL` | URL server-to-server do painel para espelhar contatos, conversas e mensagens no Postgres. |
| `WPP_SYNC_WEBHOOK_SECRET` | Segredo do webhook de sincronização; se ausente, usa `WPP_GATEWAY_TOKEN`. |
| `WPP_ALLOWED_SESSIONS` | CSV de IDs de sessão permitidos (= espaços: `marketing,solar,myfamily,particular`). |
| `LOG_LEVEL` | Nível do log pino. |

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
