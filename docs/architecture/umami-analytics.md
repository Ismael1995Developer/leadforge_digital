# Tráfego > Analytics — Umami (fundação)

Evolução da aba **Tráfego** (`Gestão de Tráfego`, `Back_end/src/lib/campanhas/`) com uma
nova aba **Analytics**: visitantes, pageviews, páginas, origem de tráfego,
UTM, dispositivos, navegadores, países e eventos do site do cliente, via um
Umami Analytics self-hosted e isolado.

**Estado:** fundação implementada (provider, repositório, cache, rotas, UI,
testes). Sem instância Umami real provisionada — ver [Docker (proposto, NÃO
aplicado)](#docker-proposto-não-aplicado). Sem funis, jornadas, retenção,
receita, replays nem Core Web Vitals na UI — ver [Roadmap](#roadmap).

---

## Fase 0 — Auditoria da LeadForge (o que já existe)

| Item | Classificação | Onde |
| --- | --- | --- |
| Aba "Tráfego" (rota, filtro cliente/mês/ano, tabs) | **ESTENDER** | `Front_End/src/components/panel/campanhas/CampanhasView.tsx` — 6ª tab adicionada |
| Métricas de Ads (Investimento, ROAS, ROI, CTR, CPC, CPM, CPA, Margem…) | **NÃO TOCAR** | `Back_end/src/lib/campanhas/kpis.ts` — fórmulas intocadas, nunca misturadas com dado de site na mesma seção |
| Ingestão de métricas de Ads (webhook N8N `ad.metrics`) | **NÃO TOCAR** | `Back_end/src/lib/integracoes/ingest.ts` — roteia por `type`, nunca por `IntegrationPlatform`; UMAMI não interfere |
| Vínculo cliente↔conta externa (Meta/Google/Instagram/GMN) | **ESTENDER** | `ClientIntegration` + `IntegrationPlatform` (`Back_end/database/schema.prisma:439`) — `UMAMI` adicionada ao enum em vez de um model novo |
| Ficha de configuração por plataforma (id externo, apelido, ligar/desligar) | **ESTENDER** | `Back_end/src/lib/integracoes/{repository,validation,types}.ts` + `IntegracoesTab.tsx` — `UMAMI` adicionada a `INTEGRATION_PLATFORMS`/`INTEGRATION_PLATFORM_META`; zero CRUD novo |
| Saúde/monitoramento das integrações do cliente | **ESTENDER** | `Back_end/src/lib/campanhas/monitoramento.ts` — genérico sobre `ClientIntegration`; só precisou de `PLATFORM_LABELS.UMAMI` |
| Guard de rota do painel | **REUTILIZAR** | `requireAuth()` + `handleApiError` (`Back_end/src/lib/api.ts`), mesmo padrão de `campanhas/dashboard/route.ts` |
| Tenant/espaço | **REUTILIZAR** | `getCurrentTenantId()`, `getActiveSpaceId()` — toda leitura de `ClientIntegration` escopada pelos dois |
| Logger técnico (falha de provedor externo) | **REUTILIZAR** | `logWarn` (`Back_end/src/lib/observability/logger.ts`) |
| Cache em memória por TTL | **SUBSTITUIR (não existia)** | módulo novo `Back_end/src/lib/analytics/cache.ts` — `Map`+timestamp, sem Redis; não havia utilitário de cache genérico no projeto para reaproveitar |
| Contrato de provedor plugável (ex. `ConectorEmpresas` do Prospect AI) | **PADRÃO SEGUIDO, não reaproveitado literalmente** | `AnalyticsProvider` (`Back_end/src/lib/analytics/types.ts`) segue o mesmo espírito de `ConectorEmpresas`, mas é uma interface nova — os contratos não são intercambiáveis (um coleta empresas, o outro consulta métricas de site) |
| Isolamento de serviço sibling (sem porta pública, credencial própria) | **PADRÃO SEGUIDO** | mesma forma de `wpp-gateway`/`prospect-scraper-worker` — replicada na proposta de Docker abaixo, não aplicada |

Não foi encontrado nenhum tracking de site de cliente, nenhum SDK de
analytics, nenhuma tabela de pageview/sessão e nenhum "TrafficAnalyticsSite"
prévio — a única peça reaproveitável para o vínculo cliente↔site era mesmo
`ClientIntegration`.

---

## Fase 1 — Auditoria do Umami (upstream)

- **Repositório:** github.com/umami-software/umami · **Licença:** MIT ·
  Copyright (c) 2022 Umami Software, Inc. (preservado; nenhum código do
  Umami foi copiado para este repositório — o provider é um cliente HTTP
  original contra o contrato de API público).
- **Versão de referência:** `v3.3.1` (último release estável no momento da
  auditoria).
- **Deploy:** `ghcr.io/umami-software/umami:latest` + Postgres próprio
  (`postgres:15-alpine`), porta 3000, healthcheck `/api/heartbeat`.
  ClickHouse é **opcional** (`enabled = Boolean(process.env.CLICKHOUSE_URL)`)
  — não é usado nesta fundação.
- **Auth self-hosted:** usuário/senha via `POST /api/auth/login` → token
  Bearer. **Não existe API key no self-hosted** (é recurso exclusivo do
  Umami Cloud) — por isso o provider faz login e cacheia o token em memória
  (6h), renovando sob 401.
- **API REST relevante:** `GET /api/websites/{id}/stats` (resumo),
  `/pageviews` (série diária), `/metrics?type=` (url, referrer, utm_source,
  utm_medium, utm_campaign, browser, os, device, country, event),
  `/api/heartbeat` (health). A API é bem mais ampla (sessions, revenue/*,
  reports, replays, segments) — só o subconjunto usado pelo dashboard atual
  foi integrado (ver [Roadmap](#roadmap)).
- **Contrato v3.3.1 confirmado no código upstream:** `stats` devolve valores
  escalares; os tipos de métricas são `path`, `utmSource`, `utmMedium` e
  `utmCampaign`. O adapter traduz os nomes internos legados. O endpoint de
  website também usa HTTP 401 quando o token é válido, mas o usuário não pode
  ver aquela seção; por isso os logs distinguem `LOGIN`, `STATS`, `METRICS` e
  `TOKEN_REFRESH`, sem registrar token ou credenciais.
- **Tracking script:** `data-website-id`, `data-host-url`,
  `data-auto-track`/`data-auto-pageview`, `data-domains`,
  `data-do-not-track`, `data-exclude-search`, `data-exclude-hash`,
  `data-before-send`. A instalação do `<script>` acontece no SITE DO
  CLIENTE, fora deste repositório — a agência recebe o snippet ao vincular o
  site (ver [Vínculo cliente↔site](#vínculo-clientesite)).
- **Privacidade:** cookieless por padrão, sem identificador persistente, IP
  tratado com hash — desenhado para operar sem banner de cookies de
  analytics em jurisdições GDPR/LGPD.
- **Recursos:** leve (~200–400MB RAM em uso normal; 1–2 vCPU / 1–2GB
  confortável para menos de 1M pageviews/mês).
- **Envio de evento (`/api/send`):** aceita `type: "event" | "identify" |
  "performance"` — `performance` já carrega Core Web Vitals (LCP, INP, CLS,
  FCP, TTFB) nativamente, mas a UI desta fundação ainda não os expõe.

---

## Fase 2 — Arquitetura escolhida

| Opção | Risco de regressão | Manutenção | Segurança | Reversibilidade |
| --- | --- | --- | --- | --- |
| A — copiar código do Umami para dentro da LeadForge | Alto (dois runtimes React/Next divergentes no mesmo repo) | Alto (merge manual de cada update upstream) | Médio (superfície de ataque do Umami inteira dentro do processo principal) | Baixa |
| **B — Umami self-hosted isolado + Adapter/Provider (ESCOLHIDA)** | **Baixo** (LeadForge só fala HTTP com um contrato estável) | **Baixo** (`docker pull` + trocar a tag) | **Alto** (Umami nunca vê `.env`/segredos da LeadForge; LeadForge nunca vê o Postgres do Umami) | **Alta** (desligar 3 env vars remove a feature sem tocar schema) |
| C — motor de analytics próprio inspirado no Umami | Médio (superfície nova a manter, sem o time de segurança/CVE do upstream) | Alto (reimplementar parsing de UA, geolocalização por IP, sessão…) | Depende inteiramente da qualidade da implementação nova | Alta, mas caro de construir |

Confirma a preferência inicial do pedido: **LeadForge → `AnalyticsProvider`
→ `UmamiAnalyticsProvider` → API REST → instância Umami isolada**. Nenhuma
tabela do Umami entra no schema da LeadForge; nenhuma credencial da
LeadForge é exposta ao Umami.

---

## Fase 3/4 — O que foi implementado

```
Back_end/src/lib/analytics/
  types.ts        — AnalyticsProvider (contrato), AnalyticsSummary,
                     AnalyticsMetricRow, AnalyticsProviderUnavailableError
  umami-provider.ts — UmamiAnalyticsProvider (login+cache de token, timeout
                     de 8s, login concorrente compartilhado, 1 retry sob 401,
                     nunca vaza corpo de erro)
  cache.ts        — withCache(key, ttlMs, compute) — TTL de 5min em memória
  validation.ts   — analyticsPeriodQuerySchema (Zod)
  repository.ts   — getAnalyticsDashboard(clientId, period): resolve
                     ClientIntegration (platform=UMAMI) escopado por
                     tenantId+space, chama o provider com cache, NUNCA
                     lança — degrada para { available:false, unavailableReason }

Front_End/src/app/api/painel/campanhas/analytics/route.ts
  GET ?clientId&startDate&endDate — dashboard do período

Front_End/src/components/panel/campanhas/AnalyticsView.tsx
  6ª aba de Tráfego — resumo, série, páginas, referrers, UTM, dispositivos,
  navegadores/SO, países, eventos. Sem site vinculado: aponta pra aba
  "Integrações" do cliente (reaproveitada, não duplicada — ver Fase 0).

O card do Umami na ficha do cliente separa `Configurado` de `Conectado` e
oferece **Testar conexão**. Esse teste usa somente o website id já persistido em
`ClientIntegration`; o navegador não envia nem escolhe um id para a consulta.

Alterações em arquivos existentes (todas aditivas):
  Back_end/database/schema.prisma          — +1 valor no enum IntegrationPlatform (UMAMI)
  Back_end/src/lib/integracoes/{types,validation}.ts — UMAMI na lista de plataformas
  Front_End/src/components/panel/clientes/integracoes/IntegracoesTab.tsx — ícone UMAMI
  Back_end/src/lib/campanhas/monitoramento.ts — PLATFORM_LABELS.UMAMI
  Front_End/src/components/panel/campanhas/CampanhasView.tsx — 6ª tab "Analytics"
  env.example — UMAMI_BASE_URL/UMAMI_USERNAME/UMAMI_PASSWORD documentadas
```

### Vínculo cliente↔site

Não foi criado um model `TrafficAnalyticsSite`: o `ClientIntegration`
existente já tinha `tenantId`, `space`, `clientId`, `platform`,
`externalId`, `status`, `config`, timestamps e soft delete — exatamente a
forma pedida. `platform=UMAMI` + `externalId` = website id no Umami;
`externalName` (campo "Apelido" já existente na ficha) guarda o domínio
para exibição, sem precisar de um campo novo. A configuração acontece na
aba **Integrações** do cliente, já existente — a aba Analytics só lê.

### Isolamento de tenant

`getAnalyticsDashboard` NUNCA aceita um `externalWebsiteId` vindo de fora: a
única forma de obtê-lo é uma consulta a `ClientIntegration` filtrada por
`tenantId`+`space`+`clientId` (`findIntegrationRow`, `repository.ts`).
Coberto por teste de integração que grava uma linha sob outro `tenantId`
apontando pro mesmo `clientId` e confirma que ela nunca aparece.

### Degradação graciosa

`getAnalyticsDashboard` nunca lança. Qualquer falha do provider (timeout,
DNS, HTTP não-2xx, config ausente) vira
`{ connected: true, available: false, unavailableReason }`; a aba mostra um
aviso e o resto do painel (CRM, WhatsApp, Financeiro, Tarefas) segue
funcionando — não há nenhuma dependência de import-time no Umami em nenhum
outro módulo.

---

## Privacidade

**Dados que NUNCA são enviados ao Umami** (nem pelo tracking script, nem
por evento customizado): CPF, CNPJ, telefone, e-mail, nome completo,
tokens/segredos, conteúdo de mensagens de WhatsApp, qualquer dado sensível
de cliente. Eventos customizados carregam só o NOME do evento — nunca dados
de formulário:

```
✅ track("lead_form_submitted")
❌ track("lead_form_submitted", { email: "cliente@email.com" })
```

Umami em si já roda sem cookie de analytics, sem fingerprinting, com IP
tratado por hash — a agência não precisa de banner de cookies de analytics
para o tráfego coletado por ele.

### Eventos sugeridos (não instrumentados nesta fundação — ver Roadmap)

`page_view` (automático), `whatsapp_click`, `contact_click`,
`form_started`, `form_submitted`, `proposal_viewed`, `cta_click`,
`signup_started`, `signup_completed`. Antes de instrumentar em qualquer
site de cliente, verificar se o site já dispara algo equivalente por outro
mecanismo, para não duplicar.

---

## Visão 360º — o que este trabalho NÃO faz

Esta fundação **não implementa atribuição** (Ads → visita → sessão →
evento → lead → CRM → negócio → receita). Os números de Ads
(`Back_end/src/lib/campanhas/kpis.ts`) e os números de Analytics (Umami) aparecem em
seções visualmente separadas do dashboard, cada um rotulado com a própria
fonte — nunca somados ou cruzados automaticamente. Qualquer atribuição
futura precisa ser explicitamente rotulada como observada, atribuída,
calculada ou estimada; nada disso existe ainda.

---

## Cache

`withCache` (TTL de 5 min, `Map` em memória do processo) evita que um
único render do dashboard dispare 10 requests simultâneos ao Umami toda
vez — sem Redis, sem dependência nova. Não sobrevive a reinício do processo
nem é compartilhado entre instâncias; aceitável para o volume esperado (uma
agência, dezenas de clientes, não milhares de acessos simultâneos ao
próprio painel).

---

## Segurança

| Risco | Mitigação |
| --- | --- |
| SSRF via `UMAMI_BASE_URL` | Valor fixo de env, nunca aceito de request/UI — não é input de usuário |
| IDOR entre clientes/tenants | `externalWebsiteId` sempre resolvido via `ClientIntegration` escopado (ver Isolamento de tenant) |
| Vazamento de credencial do Umami | Login e token ficam só no processo servidor (`umami-provider.ts`); nunca voltam ao navegador |
| Corpo de erro do Umami vazando pro cliente | `authedGet` loga só `status`+`path`; a mensagem exposta é sempre um texto fixo e seguro |
| Rate limit / abuso | Cache de 5min já reduz o volume; sem endpoint que aceite fan-out arbitrário |
| Secrets em `.env` | `UMAMI_BASE_URL`/`UMAMI_USERNAME`/`UMAMI_PASSWORD` documentados só como nomes em `env.example`, sem valor |
| Umami acessando dados da LeadForge | Não aplicável nesta fundação — nenhum container do Umami foi provisionado; quando for, ver isolamento de rede abaixo |

---

## Docker (proposto, NÃO aplicado)

Nenhum serviço foi adicionado a `Back_end/infra/docker/docker-compose.yml` nem a
`docker-compose.dev.yml` nesta tarefa ("não instalar nada em produção").
Proposta para quando o provisionamento for autorizado — mesmo padrão de
isolamento já usado por `wpp-gateway`/`prospect-scraper-worker` (rede
interna, sem `ports:` públicos, Postgres próprio, sem acesso ao `.env` da
LeadForge):

```yaml
# Proposta — adicionar a docker-compose.yml quando autorizado. Não aplicado.
services:
  umami-db:
    image: postgres:15-alpine
    restart: unless-stopped
    environment:
      POSTGRES_DB: umami
      POSTGRES_USER: umami
      POSTGRES_PASSWORD: ${UMAMI_DB_PASSWORD}
    volumes:
      - umami_db_data:/var/lib/postgresql/data
    networks:
      - db_internal
    # sem "ports": nunca exposto fora da rede interna

  umami:
    image: ghcr.io/umami-software/umami:postgresql-latest
    restart: unless-stopped
    environment:
      DATABASE_URL: postgresql://umami:${UMAMI_DB_PASSWORD}@umami-db:5432/umami
      APP_SECRET: ${UMAMI_APP_SECRET}
    depends_on:
      - umami-db
    healthcheck:
      test: ["CMD", "wget", "--spider", "-q", "http://localhost:3000/api/heartbeat"]
      interval: 30s
      timeout: 5s
      retries: 3
    networks:
      - db_internal
    # sem "ports": o Next.js (website) fala com http://umami:3000 pela rede
    # interna; UMAMI_BASE_URL aponta pra esse hostname, nunca pra internet.

volumes:
  umami_db_data:

networks:
  db_internal:
    external: true
```

Antes de aplicar: dimensionar RAM/CPU/storage adicional na VPS (Umami
sozinho: ~200–400MB RAM, 1–2 vCPU folgado; Postgres extra do Umami: ~100MB
+ crescimento do volume de pageviews), decidir política de retenção de
dados brutos, e confirmar que `website`/`postgres`/`wpp-gateway` já
provisionados continuam com margem.

---

## Licença

Umami é MIT, Copyright (c) 2022 Umami Software, Inc. Nenhum código-fonte do
Umami foi copiado, adaptado ou vendorizado neste repositório —
`umami-provider.ts` é um cliente HTTP original contra o contrato de API
REST público e documentado do Umami, então não há trecho de código de
terceiro a licenciar aqui. Este documento registra a origem, a versão de
referência (`v3.3.1`) e o copyright, por transparência.

---

## Testes

`Back_end/src/lib/analytics/`: `umami-provider.test.ts` (12 casos — config ausente,
cálculo de taxas com e sem divisão por zero, reautenticação sob 401, erro
HTTP sem vazar corpo, timeout/erro de rede, série de pageviews, eventos,
health-check), `cache.test.ts` (4 casos — TTL, chaves isoladas, erro não
vira cache), `validation.test.ts` (5 casos), `repository.integration.test.ts`
(7 casos contra Postgres real — sem integração, integração desligada,
integração conectada, **isolamento de tenant**, provider indisponível,
erro inesperado, cache). 28 testes, todos verdes.

O teste de integração pegou um bug real durante o desenvolvimento: o
registro de `lastSyncAt`/`lastError` era fire-and-forget (`void
markSyncResult(...)`), criando uma corrida entre a resposta do dashboard e
a gravação do status — corrigido para `await`.

---

## Roadmap (não implementado nesta fundação)

- Instrumentação dos eventos sugeridos nos sites dos clientes (fora deste
  repositório — cada site precisa do `<script>` + chamadas `track()`).
- Funis, jornadas, retenção, receita, replays, segments (API do Umami já
  suporta; UI/provider ainda não expõem).
- Core Web Vitals (o `/api/send` do Umami já aceita `type: "performance"`;
  não capturado nem exibido ainda).
- Atribuição Ads→visita→lead→receita (Visão 360º) — explicitamente fora de
  escopo até existir dado real que comprove a ligação.
- Provisionamento real da instância Umami (proposta de Docker acima, não
  aplicada) e automação de criação de "website" no Umami ao vincular um
  cliente (hoje o id é colado manualmente na ficha de Integrações).
- Providers alternativos (`GoogleAnalyticsProvider`, `PlausibleProvider`,
  `MatomoProvider`) — a interface `AnalyticsProvider` já permite, nenhum
  foi construído.

## Rollback

Reverter é remover as 3 env vars `UMAMI_*` (a aba volta a mostrar "não
conectado" para todo cliente, sem erro) e/ou desligar a integração por
cliente na aba Integrações (`status: DISABLED`). Nenhuma migration
destrutiva foi criada — o `ALTER TYPE ... ADD VALUE 'UMAMI'` é aditivo e
não precisa ser revertido para desativar a feature.
