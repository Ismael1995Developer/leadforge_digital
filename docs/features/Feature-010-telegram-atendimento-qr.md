# Feature-010 — Atendimento pela conta do Telegram (QR) e envio pelo CRM

| Campo        | Valor                                                                                              |
| ------------ | -------------------------------------------------------------------------------------------------- |
| Status       | Planejada                                                                                          |
| Área         | Back_end (gateway, lib, Nest) + Front_End + database + infra                                       |
| Branch       | uma por etapa: `feat/feature-010-telegram-qr-conexao`, `…-recebimento`, `…-inbox`, `…-crm`, `…-midia` |
| Criado em    | 2026-11-02                                                                                         |
| Responsável  | dono (pedido) / Claude (execução)                                                                  |
| Relacionados | #363 (fundação de canais para Telegram), `lib/channels`, `Back_end/gateway`, Bug-011, Feature-009  |

## 1. Objetivo

Conectar uma conta de Telegram (da empresa, por espaço) lendo um QR code no
painel, como já se faz com o WhatsApp. As conversas privadas dessa conta
aparecem no chat de atendimento da LeadForge, a equipe responde por lá, e o
CRM envia mensagem pelo Telegram para o contato de um negócio.

Decisão do dono (2026-11-02): **conta via QR (MTProto)**, não bot.

## 2. Escopo

- **Entra:** conexão por QR (com senha de duas etapas), sessão persistente,
  recebimento de mensagens privadas, histórico curto ao conectar, leitura e
  resposta de texto no inbox, envio pelo CRM, mídia recebida (etapa 5).
- **Fica de fora:** grupos e canais; envio de mídia pelo painel; fluxos
  automáticos, mensagem de ausência e IA no Telegram; disparo em lote;
  migração do inbox do WhatsApp para os modelos genéricos. Cada um vira
  feature própria se for pedido.

## 3. Fluxo atual

- **WhatsApp (modelo a seguir):** painel → `POST /api/painel/whatsapp/:conta/connect`
  (`Back_end/src/whatsapp/whatsapp-account.controller.ts`, só admin) →
  gateway `POST /sessions/:id/start` (`Back_end/gateway/src/server.ts`) →
  Baileys emite o QR → SSE `GET /sessions/:id/events` → proxy Nest
  `GET :conta/stream` → `EventSource` no `WhatsAppProvider` → `QrImage.tsx`.
  Sessão em `/app/sessions/<espaço>/` (volume `wpp_sessions`). App → gateway
  com `x-gateway-token`; gateway → app com `x-wpp-sync-secret` em
  `/api/whatsapp-webhooks/wa-sync`.
- **Inbox:** lê só `Wa*` (`lib/whatsapp/sync/repository.ts`,
  `lib/whatsapp/inbox/repository.ts`). `Contact`/`Conversation`/`Message`
  recebem cópia em `lib/channels/sync.ts` e **ninguém lê**.
- **Envio:** `ChannelProvider.sendText` (`lib/channels/provider.ts`);
  `getProviderForAccount` recusa Telegram (`lib/channels/registry.ts:80`).
- **CRM:** `EnviarWhatsAppModal.tsx` orquestra no navegador (`check` → `send`
  → `POST /api/painel/crm/:dealId/whatsapp`, que só grava o evento).
- **Telegram hoje:** só o bot de avisos da equipe (`User.telegramChatId`,
  separado por regra do schema) e o parser de bot `lib/telegram/inbound.ts`.

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| ----------- | -------------------- | ------- |
| Processo com sessões, auth, SSE, sync | `Back_end/gateway` (Fastify) | **estender** com módulo `src/telegram/` |
| Conta por espaço | `ChannelAccount` | usar, com provedor novo `TELEGRAM_MTPROTO` |
| Contato/conversa/mensagem | `Contact`, `Conversation`, `Message` (+ `idempotencyKey`, autoria) | usar; Telegram é o primeiro leitor |
| Contrato de entrada | `InboundMessage` (`lib/channels/inbound.ts`) | usar |
| Limpeza de texto e mídia | `lib/telegram/inbound.ts` (`cleanContent`, `media`) | extrair o que for comum para o mapeamento da conta |
| Envio | `ChannelProvider`, `getProviderForAccount` | estender com `TelegramAccountProvider` |
| Acesso por espaço | `assertAccountAccess` (`lib/whatsapp/guard.ts`) | usar a mesma regra |
| Desenho do QR | `QrImage.tsx` | usar |
| Inbox visual | componentes de `panel/whatsapp/*` | reaproveitar os de apresentação; o `WhatsAppProvider` não é tocado |
| Evento no CRM | `logCommercialEvent` | usar (`deal.telegram_sent`) |
| CI do gateway | `.github/workflows/gateway.yml` | usar |

## 5. Arquitetura escolhida

- **Onde mora:** MTProto no gateway (`Back_end/gateway/src/telegram/`);
  regra pura em `Back_end/src/lib/telegram/` e `lib/channels/`; borda HTTP no
  Nest; telas no `Front_End`.
- **Dependência nova:** `telegram` (GramJS), só no gateway. Nada no projeto
  fala MTProto; implementar o protocolo à mão não é viável. Versão fixa no
  `package-lock` do gateway.
- **Login:** `signInUserWithQrCode` gera `tg://login?token=…` (renova a cada
  ~30 s), emitido pelo mesmo SSE como evento `qr`. Senha de duas etapas:
  estado `password_needed`, a tela pede a senha e a envia ao gateway, que a
  usa uma vez e não grava.
- **Sessão:** `StringSession` em `/app/sessions/telegram/<espaço>/session`
  (volume existente, permissão 600). É acesso total à conta: nunca vai para o
  banco, log ou resposta da API. `TELEGRAM_API_ID`/`TELEGRAM_API_HASH`
  (my.telegram.org) só no gateway. Lista permitida: `TG_ALLOWED_SESSIONS`.
- **Isolamento:** erro no módulo Telegram é capturado no próprio módulo e não
  derruba as sessões do WhatsApp. `mem_limit` do gateway reavaliado com
  medição (hoje 320m).
- **Recebimento:** gateway → `POST /api/webhooks/telegram-account` (prefixo já
  desviado para o Nest), header `x-tg-sync-secret` comparado em tempo
  constante. `lib/telegram/account-inbound.ts` valida com Zod e converte para
  `InboundMessage`; `lib/channels/ingest.ts` grava em `Contact`/`Conversation`/
  `Message` com `idempotencyKey`, escopado por `tenantId` e espaço da
  `ChannelAccount`.
- **Leitura e resposta:** Nest `/api/painel/canais/:conta/*` (prefixo novo em
  `Back_end/infra/nest-api-prefixos.txt`): conversas, mensagens, enviar texto.
  Tempo real pelo SSE do gateway, como no WhatsApp.
- **Envio:** `TelegramAccountProvider.sendText` via gateway; `FLOOD_WAIT` vira
  erro claro, sem nova tentativa automática.
- **CRM:** endpoint Nest `POST /api/painel/crm/:dealId/telegram`, com o
  backend decidindo destino, envio e evento. Destino, em ordem: conversa
  Telegram ligada ao cliente do negócio (`Contact.clientId`), @usuário
  digitado, telefone (`contacts.resolvePhone`; quem não permite busca por
  número aparece como "não encontrado").
- **Alternativas descartadas:**
  - container novo só para o Telegram: duplicaria auth, SSE, sync e CI;
  - tabelas `Tg*`: criaria uma terceira forma de conversa, contra a migração
    omnichannel;
  - bot oficial: não lê as conversas reais da conta (decisão do dono);
  - TDLib: binário nativo pesado no container.

## 6. Regras de negócio

- Uma conta por espaço; conectar e desconectar só admin.
- Ver e responder: admin em todos os espaços; demais, `spaces ∩ whatsappSpaces`
  (a mesma permissão de atendimento do WhatsApp).
- Só conversas privadas com pessoas; grupo, canal e bot são ignorados.
- Mensagem enviada grava autoria (`senderUserId`, `senderType`).
- CRM: uma mensagem por ação humana; o evento `deal.telegram_sent` só é
  gravado com o envio confirmado pelo gateway.

## 7. Dados e migrations

Uma migration aditiva (etapa 010.2):

- `ALTER TYPE "ChannelProviderType" ADD VALUE 'TELEGRAM_MTPROTO'`;
- `Contact.handle String?` (@usuário de exibição).

Sem backfill. Nada dos dados do WhatsApp é tocado. `CHANNEL_OF_PROVIDER` em
`registry.ts` ganha a entrada nova (o typecheck obriga).

## 8. Segurança

- **Guards:** rotas de conexão `requireAdmin`; leitura e envio com
  `assertAccountAccess`; webhook de sync por segredo próprio em tempo
  constante; gateway só na rede interna com `x-gateway-token`.
- **Tenant e espaço:** a `ChannelAccount` define os dois; o webhook nunca usa
  espaço padrão.
- **Zod** no payload do gateway e nas rotas do painel.
- **Segredos:** sessão MTProto, `TELEGRAM_API_HASH`, `x-tg-sync-secret`: só em
  variável/volume. Registrar em `cybersecurity/padrao-de-seguranca.md`.
- **Logs:** nunca texto de mensagem, telefone, sessão ou token.
- **Idempotência e concorrência:** `idempotencyKey` única por conversa; teste
  com `connection_limit=3`.
- **Dado pessoal:** conversas de clientes gravadas no banco, com a mesma
  política do WhatsApp.

## 8.1 UX/UI e performance

- **Configurações:** cartão "Telegram" ao lado do WhatsApp, com os estados
  desconectado, QR (renovando), senha de duas etapas, conectando, conectado,
  erro e desconectar (com confirmação).
- **Inbox:** Telegram habilitado no `ChannelSelector` quando o espaço tem
  conta; lista vazia, carregando e erro tratados; envio com estado.
- **CRM:** escolha de canal no envio; erro "não encontrado no Telegram" claro.
- **Performance:** conversas e mensagens paginadas por cursor; histórico
  inicial limitado (ex.: 50 diálogos × 30 mensagens).

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| ----- | -------- | ------------------ | ----- | ------------------ |
| 010.1 | Conexão por QR | `gateway/src/telegram/*`, `gateway/src/server.ts`, Nest `src/canais/*`, `lib/telegram/account-gateway.ts`, cartão em Configurações | alto (dependência nova, login) | conta de teste conectada pelo QR, com e sem 2FA; sessão sobrevive a restart; desconectar apaga a sessão |
| 010.2 | Recebimento e gravação | migration, `lib/telegram/account-inbound.ts`, `lib/channels/ingest.ts`, webhook `telegram-account` | médio | mensagem recebida gravada uma vez; replay e concorrência sem duplicar |
| 010.3 | Inbox: ler e responder | `nest-api-prefixos.txt`, Nest `canais`, `TelegramAccountProvider`, `registry.ts`, `ChannelSelector.tsx`, componentes do inbox | alto (tela grande) | receber, ler e responder no navegador; WhatsApp intacto |
| 010.4 | Envio pelo CRM | `crm-deals.controller.ts`, `EnviarWhatsAppModal.tsx` → modal genérico, templates | médio | envio para conversa existente, @usuário e telefone; evento no negócio |
| 010.5 | Mídia recebida | gateway (download), proxy Nest, componentes de mídia | médio | foto, áudio e documento abrem no inbox |

## 10. Validação

- Gateway: vitest do módulo (máquina de estados do login, sessão, mapeamento),
  sem rede real.
- Lib: unitário do `account-inbound`; integração do `ingest` em Postgres de
  teste (replay, concorrência, tenant/espaço).
- Nest: teste de contrato das rotas novas (guard, Zod, 401/403/503).
- `make check` por etapa; cada etapa de tela vista no navegador com uma conta
  de teste do Telegram, nunca a da empresa.

## 11. Riscos e pontos em aberto

- **Restrição de conta:** o Telegram pode limitar conta usada para disparo.
  Sem lote nesta feature; `FLOOD_WAIT` respeitado.
- **Login pela VPS:** gera alerta de novo dispositivo; o dono escaneia em
  Configurações → Dispositivos → Conectar dispositivo.
- **`api_id`/`api_hash`:** o dono cria em my.telegram.org antes da 010.1.
- **Memória do gateway:** medir com as quatro sessões de WhatsApp e uma de
  Telegram antes de mudar o `mem_limit`.
- **Permissão:** usar `whatsappSpaces` como permissão de atendimento em geral
  é uma suposição; se o dono quiser separar, vira campo novo.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-02 | — | Plano escrito | — | aguardando aprovação |
