# Feature-010 — Atendimento pela conta do Telegram (QR) e envio pelo CRM

| Campo        | Valor                                                                                              |
| ------------ | -------------------------------------------------------------------------------------------------- |
| Status       | Em execução: 010.1 validada com conta real; 010.2 e 010.3 no código, sem conta real |
| Área         | Back_end (gateway, lib, Nest) + Front_End + database + infra                                       |
| Branch       | uma por etapa: `feat/feature-010-telegram-qr-conexao`, `…-recebimento`, `…-inbox`, `…-vinculo-crm`, `…-envio-crm`, `…-midia` |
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
  desconexão que revoga a sessão no Telegram, recebimento de mensagens
  privadas, histórico curto ao conectar, leitura e resposta de texto no inbox,
  troca de canal pelo `ChannelSelector`, vínculo manual da conversa com
  cliente do CRM (existente ou criado na hora), envio pelo CRM, mídia
  recebida e foto do contato (etapa 6).
- **Fica de fora:** grupos e canais; envio de mídia pelo painel; fluxos
  automáticos, mensagem de ausência e IA no Telegram; disparo em lote;
  migração do inbox do WhatsApp para os modelos genéricos; lista única que
  mistura WhatsApp e Telegram (exige essa migração; nesta fase a troca é por
  canal no seletor); união automática de contatos entre canais. Cada um vira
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
| Gravação genérica | `ingestGenericChannelBatch` (`lib/channels/sync.ts:31`), hoje presa a `WHATSAPP_GATEWAY` | extrair os upserts de `Contact`/`Conversation`/`Message` para função comum; o dual-write do WhatsApp passa a chamá-la sem mudar o comportamento |
| Criar cliente a partir da conversa | `CreateClientModal.tsx` + `ClienteForm` (`panel/whatsapp`, `panel/clientes`) | reaproveitar, gravando o vínculo em `Contact.clientId` |
| Limite de chamadas | `rateLimit` (`lib/rate-limit.ts:37`) | usar no envio do inbox e do CRM |
| Cache de foto do contato | `avatarCache` do WhatsApp (`gateway/src/session.ts:205`, `:1348`) | mesmo padrão no módulo Telegram (etapa 010.6) |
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
  fala MTProto; implementar o protocolo à mão não é viável. Versão fixa
  `2.26.22` no `package-lock` do gateway. **Achado na 010.1:** os
  mantenedores arquivaram o GramJS e apontam o fork `teleproto`. O fork não
  foi adotado: tem um único mantenedor e passou a depender de `cifrante`,
  biblioteca de criptografia do mesmo autor criada em 2026-10-06. Para quem
  guarda a chave de acesso total da conta, código congelado e muito usado
  (~346 mil downloads/semana) é risco menor. O GramJS fica atrás de
  `TgClientPort` (`gramjs-client.ts` é o único arquivo que o importa), então a
  troca é local quando o fork amadurecer. Carregado só por import dinâmico,
  quando o módulo está ligado.
- **Login:** `signInUserWithQrCode` gera `tg://login?token=…` (renova a cada
  ~30 s), emitido pelo mesmo SSE como evento `qr`. Senha de duas etapas:
  estado `password_needed`, a tela pede a senha e a envia ao gateway, que a
  usa uma vez e não grava. A senha é necessária comprovadamente: com senha de
  nuvem ativa, o Telegram responde `SESSION_PASSWORD_NEEDED` mesmo no login
  por QR e não há outro caminho. O GramJS faz a prova SRP; a senha não vai em
  claro ao Telegram, e no nosso trajeto (HTTPS → Nest → gateway interno) não
  entra em log, banco nem resposta.
- **Desconectar:** `auth.LogOut` (revoga a autorização no Telegram), apaga o
  arquivo de sessão e marca a `ChannelAccount` inativa. Sessão revogada pelo
  celular (`AUTH_KEY_UNREGISTERED`) faz o mesmo e o cartão mostra
  "desconectado". Queda de rede usa a reconexão do próprio GramJS; estado
  `error` só depois de falhar de novo.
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
  `InboundMessage`; a gravação comum extraída de `lib/channels/sync.ts` grava em
  `Contact`/`Conversation`/`Message` com `idempotencyKey`, escopado por
  `tenantId` e espaço da `ChannelAccount`.
- **Leitura e resposta:** Nest `/api/painel/canais/:conta/*` (prefixo novo em
  `Back_end/infra/nest-api-prefixos.txt`): conversas, mensagens, enviar texto.
  Tempo real pelo SSE do gateway, como no WhatsApp.
- **Envio:** `TelegramAccountProvider.sendText` via gateway, com `rateLimit` por
  conta antes de chamar; `FLOOD_WAIT` vira erro claro com o tempo de espera,
  sem nova tentativa automática.
- **Vínculo com o CRM:** na conversa, "Vincular a cliente" (busca de clientes
  do espaço) ou "Criar cliente" (`CreateClientModal`) grava `Contact.clientId`.
  O negócio do cliente mostra o histórico Telegram pela conversa vinculada, com
  o ícone do canal. Sem vínculo automático: nem por nome, nem entre canais.
  Telefone igual a um cliente vira só sugestão, que alguém confirma.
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
- Vincular e desvincular cliente: quem pode atender a conversa; o cliente
  precisa ser do mesmo tenant e espaço (validado no backend).
- Contato do Telegram nunca é fundido com contato do WhatsApp; cada
  `Contact` pertence a uma `ChannelAccount` (`@@unique([channelAccountId, externalId])`).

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
| 010.4 | Vínculo com o CRM | Nest `canais` (vincular/desvincular), `CreateClientModal.tsx`, menu da conversa, histórico no negócio | médio | vincular a cliente existente, criar cliente pela conversa, ver o histórico no negócio; cliente de outro espaço recusado |
| 010.5 | Envio pelo CRM | `crm-deals.controller.ts`, `EnviarWhatsAppModal.tsx` → modal genérico, templates | médio | envio para conversa existente, @usuário e telefone; evento no negócio |
| 010.6 | Mídia recebida e foto do contato | gateway (download, cache de foto), proxy Nest, componentes de mídia | médio | foto, áudio e documento abrem no inbox; foto do contato aparece quando a privacidade dele permite |

## 10. Validação

- Gateway: vitest do módulo (máquina de estados do login, sessão, mapeamento),
  sem rede real.
- Lib: unitário do `account-inbound`; integração do `ingest` em Postgres de
  teste (replay, concorrência, tenant/espaço).
- Nest: teste de contrato das rotas novas (guard, Zod, 401/403/503).
- Isolamento: conversa de outro espaço ou tenant nunca é listada, lida,
  respondida nem vinculada (integração).
- Regressão do WhatsApp: suítes de `lib/whatsapp` e `lib/channels` verdes
  depois da extração da gravação comum (010.2) e do `ChannelSelector` (010.3).
- `make check` por etapa; cada etapa de tela vista no navegador com uma conta
  de teste do Telegram, nunca a da empresa.

### 10.1 Validação da etapa 010.1

**Resultados simulados ou locais (sem conta real), 2026-11-03**

| Item | Como | Resultado |
| ---- | ---- | --------- |
| Máquina de estados, cifra, rotas | vitest do gateway, cliente MTProto falso | 190 passaram, 1 pulado (chmod no Windows) |
| Contrato Nest | supertest + gateway HTTP falso, `leadforge_test` | 14/14 (401, 403 colaborador e admin não dono, tenant, 404/502/503, senha sem eco, 429) |
| Regressão WhatsApp | suítes `whatsapp`, `channels`, arquitetura | 83/83 |
| Tela | Playwright, Next 3100 → Nest 4100 → rotas reais com cliente falso | QR, senha errada/certa, conectado, desconectar, 429 exibido, celular |
| Arquivo de sessão em Linux | `node:20-bookworm-slim`, código compilado | 600/700; sem texto puro; não abre com outro tenant, tenant adulterado ou outra chave; uid 1000 não lê nem lista |
| GramJS real com `api_id` falso | conexão a um DC do Telegram | handshake ok; `API_ID_INVALID` → `API_CREDENTIALS_INVALID` |
| Memória | container Linux, 320 MiB, sem WhatsApp | 55 MiB ocioso (ligado = desligado); 71 MiB com GramJS + 1 cliente |

**Resultados reais (conta de teste exclusiva), 2026-11-03.** Gateway local
isolado (pasta de sessões vazia, sync desligado, nenhuma sessão de WhatsApp
retomada), painel local no `leadforge_test`, dono escaneando com o celular.

| # | Resultado |
| - | --------- |
| R1 | Passou: QR real em ~4 s (credenciais aceitas), conectado 22 s depois; nome exibido, telefone nunca exposto (só `id` e nome); 2º login também ok |
| R2 | Não aplicável: a conta de teste não tem senha de duas etapas (fluxo coberto só pelo teste simulado) |
| R3 | Passou: QR sem leitura expirou em exatos 3 min (`QR_EXPIRED`), nada gravado |
| R4 | Passou: gateway derrubado e subido com a mesma pasta, voltou conectado em ~1 s, sem QR |
| R5 | Passou: sessão encerrada no celular detectada na checagem periódica, 10 min após a reconexão (`AUTH_REVOKED`); `session.enc` apagado |
| R6 | Passou: desconectar pelo painel revogou no Telegram (`revogadaNoTelegram: true` na trilha); sumiu de Dispositivos no celular |
| R7 | Passou: outro tenant recebe 404 em status e logout e lista vazia; sem token, 401 |
| R8 | Passou: arquivo só com `v,tenantId,sessionId,savedAt,data`, `data` em base64, sem sessão em claro |
| R9 | Passou: campos do log só `level,time,pid,hostname,port,sessions,msg,tgSession,status`; sem nome, id, QR ou senha |

Achado menor: depois de uma revogação a conta fica sem dono e outro tenant a
vê "desconectada" com a mensagem do erro anterior (só o fato da revogação,
nenhum dado da conta). Baixo risco nesta fase; limpar o erro ao perder o dono
quando houver multi-tenant real.

VPS (dono, 2026-11-03): `wpp-gateway` em 49,6 MiB / 320 MiB com duas sessões
(marketing, particular; quatro nunca vão estar ativas); com +16 MiB do
Telegram fica em ~66 MiB, ~21% do limite. Docker Compose v5.6.1: aceita o
`env_file` opcional. Ollama (`local-agent`) indisponível em toda a etapa
(`fetch failed`); as verificações foram feitas pelo Claude.

**Roteiro dos testes reais.** Só com conta do Telegram exclusiva para teste,
nunca a da empresa. Roda local, numa pasta de sessões vazia, para nenhuma
sessão de WhatsApp ser retomada (retomar o número de produção daqui derruba a
sessão da VPS). As quatro variáveis ficam num arquivo do dono fora do
repositório (ex.: `~/.leadforge/telegram-teste.env`):

```bash
cd Back_end/gateway && npm run build
T=$(mktemp -d)   # sessões vazias; rodar DENTRO dela evita ler o .env do gateway
cd "$T" && NODE_ENV=production PORT=8080 WPP_GATEWAY_TOKEN=<token local> \
  WPP_SESSIONS_DIR="$T" WPP_ALLOWED_SESSIONS=marketing \
  WPP_SYNC_WEBHOOK_URL= WPP_FLOW_WEBHOOK_URL= \
  node --env-file="$HOME/.leadforge/telegram-teste.env" <repo>/Back_end/gateway/dist/server.js
```

Painel apontado para ele (`WPP_GATEWAY_URL=http://127.0.0.1:8080`, mesmo token),
logado como dono do tenant, em Configurações → Integração · Telegram:

| # | Teste | Esperado |
| - | ----- | -------- |
| R1 | Conectar e escanear (sem 2FA) | "Conectado", nome e @usuário; aparece "LeadForge" em Dispositivos no celular |
| R2 | Conta com senha de duas etapas: senha errada, depois a certa | "incorreta", depois "Conectado"; senha ausente do log |
| R3 | Conectar e não escanear por 3 min | "O QR code expirou"; nada em `$T/telegram` |
| R4 | Conectado: Ctrl+C no gateway e subir de novo com o mesmo `$T` | volta "Conectado" sem QR |
| R5 | Encerrar "LeadForge" no celular (Dispositivos) | em até 10 min (ou no próximo boot) "sessão encerrada no Telegram"; `session.enc` apagado |
| R6 | Desconectar pelo painel | "revogada no Telegram"; some de Dispositivos |
| R7 | `curl` em `/telegram/sessions/marketing/status?tenant=outro` com o token | 404 |
| R8 | Abrir `$T/telegram/marketing/session.enc` | só JSON com `data` em base64; nenhum token legível |
| R9 | Log do gateway | sem nome, @usuário, telefone, QR ou senha (só `tgSession`, `status`, `code`) |

Ao terminar: desconectar pelo painel (R6) e apagar `$T`.

**Ativação na VPS (separação das variáveis).** Não aplicada; o compose do
repositório não muda até a ativação. Passos:

1. `docker compose version` na VPS. A sintaxe abaixo exige 2.24 ou mais.
2. Criar `.env.telegram` ao lado do compose, `chmod 600`, com as quatro
   variáveis. Nunca no `.env` compartilhado (ele também alimenta `website` e
   `api`) e fora de qualquer backup que também leve o volume `wpp_sessions`
   (chave e sessão juntas anulam a cifra).
3. No serviço `wpp-gateway`, trocar `env_file` por:

   ```yaml
   env_file:
     - .env
     # Feature-010: segredos do Telegram só neste container.
     - path: .env.telegram
       required: false
   ```

   Conferido numa cópia do compose (Compose 2.40): sem o arquivo, o
   `config` continua válido; com ele, só o `wpp-gateway` recebe
   `TELEGRAM_API_HASH`.
4. Antes de ligar, medir `docker stats --no-stream wpp-gateway` com as quatro
   sessões de WhatsApp: ocioso + 16 MiB (mais folga para o cache de contatos
   do GramJS) precisa ficar abaixo de 224 MiB (70% de 320). Se não couber,
   parar e decidir com o dono; não subir o limite por conta própria.

## 11. Riscos e pontos em aberto

- **Restrição de conta:** o Telegram pode limitar conta usada para disparo.
  Sem lote nesta feature; `FLOOD_WAIT` respeitado.
- **Login pela VPS:** gera alerta de novo dispositivo; o dono escaneia em
  Configurações → Dispositivos → Conectar dispositivo.
- **`api_id`/`api_hash`:** o dono cria em my.telegram.org antes da 010.1.
- **Memória do gateway:** medido em 2026-11-03 (container Linux, limite
  320 MiB, sem sessões de WhatsApp): 55 MiB com o Telegram ligado e ocioso
  (igual a desligado, o GramJS não carrega) e 71 MiB com o GramJS carregado e
  um cliente aberto (+16 MiB). Falta o número de produção: `docker stats
  wpp-gateway` com as quatro sessões. Regra: ocioso abaixo de 70% (224 MiB)
  depois de somar o Telegram; se não couber, nada de subir o limite sem
  decisão do dono.
- **Chave da sessão no `.env` compartilhado:** o `wpp-gateway` usa o mesmo
  `env_file` do `website` e da `api`. Na ativação, `TG_SESSION_KEY` e
  `TELEGRAM_API_HASH` vão num `env_file` só do gateway (mudança no compose,
  feita junto com a ativação).
- **Permissão:** usar `whatsappSpaces` como permissão de atendimento em geral
  é uma suposição; se o dono quiser separar, vira campo novo.
- **Gateway compartilhado:** o módulo entra no processo do gateway do WhatsApp
  (decisão de 2026-11-02, para reaproveitar auth, SSE, volume e CI). O código
  das sessões do WhatsApp não é alterado; muda só o registro de rotas em
  `server.ts`. Se a medição de memória ou um travamento mostrar interferência,
  o módulo sai para um container próprio.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-02 | — | Plano escrito | — | aguardando aprovação |
| 2026-11-03 | — | Plano revisado com o briefing do dono | — | vínculo com o CRM (nova 010.4), revogação ao desconectar, rate limit, foto do contato; gravação comum sai de `lib/channels/sync.ts` (`ingest.ts` não existia); aguardando aprovação |
| 2026-11-03 | 010.1 | Conexão por QR: gateway (`src/telegram/`), Nest `api/painel/canais/telegram`, cartão em Configurações | — | aprovada pelo dono com 4 decisões (2FA só quando necessária; gateway só após medir memória; abas por canal; só admin). Sem migration (a `ChannelAccount` entra na 010.2). Auditoria `CHANNEL_CONNECT_STARTED`/`CHANNEL_DISCONNECTED`. Testes: gateway 190, contrato Nest 14, regressão WhatsApp verde. Guard final: dono/Master (`requireTenantAdmin`) |
| 2026-11-03 | 010.1 | Validação real R1–R9 com conta de teste | — | R1, R3–R9 passaram; R2 não aplicável (conta sem 2FA). Memória da VPS e versão do Compose recebidas. Seguir para 010.2 por decisão do dono |
| 2026-11-04 | 010.2–010.3 | Recebimento, gravação e chat de texto na Inbox | — | Sem conta real. O dual-write do WhatsApp (`sync.ts`) não foi extraído, para não alterar o caminho que já grava o WhatsApp. Falta ativar na VPS (imagem, segredo `TG_SYNC_WEBHOOK_SECRET`, memória) |
| 2026-11-04 | 010.2 | Fila local da entrega | — | Falha, timeout e reinício não apagam a mensagem. Arquivo cifrado `outbox.enc` no volume da sessão. O `SyncClient` do WhatsApp não foi reutilizado: é memória, descarta lote antigo e grava outro contrato. Sem conta real |
