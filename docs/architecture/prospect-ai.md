# LeadForge Prospect AI — fundação

Módulo de prospecção B2B: localizar empresas, enriquecer com dados públicos,
pontuar a oportunidade e entregar ao CRM.

**Estado:** fundação implementada (domínio, banco, conectores, score, IA).
Sem UI, sem persistência e sem fila. Ver [Roadmap](#roadmap).

**Commit:** `eeb65ba` · branch `feat/seo-aeo-geo-leadforge`

---

## Reaproveitamento

A auditoria feita antes de codar mostrou que boa parte da especificação já
existia no sistema. O que segue **não foi reescrito**:

| Necessidade | Já existe em |
| --- | --- |
| Pipeline de enriquecimento (SSL, viewport, title, description, Open Graph, analytics, tempo de resposta, nota 0–100) | `Back_end/src/lib/diagnostico/audit.ts` |
| Padrão "IA vs motor determinístico", com teste que prova que o modo sem IA não instancia o SDK | `Back_end/src/lib/planejamento-editorial/manual-engine.ts` e `no-ai-guard.test.ts` |
| CRM (empresa, contato, negócio) | `Client`, `Deal`, `Contact` · `Back_end/src/lib/crm/` |
| Fluxos e execuções | `Automation`, `AutomationRun`, `WaFlow*` |
| Campanhas | `AdCampaign` · `Back_end/src/lib/campanhas/` |
| Permissões, auditoria, rate limit | `UserSpaceRole`, `auth-guard.ts`, `rate-limit.ts` |
| Kill switch e limite mensal de IA | `Back_end/src/lib/ai/policy.ts` |
| Geração de PDF | `pdf-lib` · `planejamento-editorial/pdf.ts` |

---

## Decisões

1. **O domínio não conhece Prisma nem provedores.** Conectores traduzem cada
   origem para `EmpresaColetada`; o motor de score opera sobre
   `EmpresaAvaliavel`. Trocar de banco ou de provedor não altera
   `Back_end/src/lib/prospect/types.ts`.

2. **Regras de score vivem no banco, não no código.** `ProspectScoreRule`
   guarda `field`, `operator`, `value` e `points`. Adicionar critério é inserir
   linha. `scoring.ts` define apenas *como* uma regra é interpretada.

3. **O motor de score é determinístico.** Sem I/O, sem `Math.random`, sem
   leitura de data/hora e sem IA. As mesmas entradas produzem sempre o mesmo
   resultado — é o "Modo 2 (Bot)" da especificação.

4. **Campo ausente nunca satisfaz comparação numérica.** Sem essa regra, uma
   empresa sem nota no Google seria tratada como nota 0 e receberia os pontos
   de "nota baixa" indevidamente. Para testar ausência existe o operador
   `missing`.

5. **Regra malformada é inerte, nunca lança.** Operador desconhecido, valor
   faltando ou comparação entre não-números resultam em "não dispara". Uma
   regra ruim não pode derrubar a análise de um lote inteiro.

6. **O total bruto é preservado antes de limitar a 0–100.** Um bruto de 180
   indica pesos mal calibrados; guardar só o valor limitado esconderia isso.

7. **Deduplicação em camadas.** `@@unique([tenantId, source, externalId])`
   barra o mesmo place id no banco. CNPJ, domínio, telefone e e-mail são
   checagens do serviço, apoiadas em índices. `domain` é gravado normalizado
   (sem protocolo nem `www`) justamente para servir de chave.
   Antes de todas, a **camada 0** consulta o CRM: empresa que já é `Client`
   ou `CrmContact` do tenant+espaço (ID do lugar no Maps em
   `Client.googleMapsPlaceId`, CNPJ, e-mail, telefone/WhatsApp ou domínio
   próprio) não vira prospecção nem conta para `maxResults`. A chave de
   identidade é o CNPJ quando existe; sem ele, o ID do lugar no Maps, gravado
   no cliente pela importação. Sinal compartilhado nunca é chave: host de
   rede social, link na bio, WhatsApp ou agregador (`instagram.com/a` e
   `instagram.com/b` são empresas diferentes) não preenche `domain`, e 0800
   ou número sem DDD não deduplica por telefone
   (`scrape/company-identity.ts`).

8. **O score fica desnormalizado em `ProspectCompany`.** Ordenar a listagem por
   oportunidade é a operação mais frequente da tela de Empresas e não deve
   exigir join com `ProspectAnalysis`.

9. **O field mask do Google Places é a decisão mais cara do módulo.** Ele
   determina o SKU cobrado. `rating`, `userRatingCount`, `websiteUri` e
   `nationalPhoneNumber` são **SKU Enterprise** — e são exatamente os campos
   que sustentam o score. Ficam isolados em `CAMPOS_ENTERPRISE` para que uma
   modalidade de busca barata possa ser oferecida sem reescrever o conector.

10. **Limites da Places API não são contornados.** Máximo de 60 resultados por
    consulta (3 páginas de 20). Nota e avaliações mínimas são filtradas por nós
    *depois* da chamada: a API não aceita esses parâmetros na busca.

11. **Erro do conector não repassa o corpo da resposta.** Mensagens de erro da
    Google podem conter a chave. O conector devolve status e orientação.

12. **Ollama é o provedor de IA padrão em lote.** Roda local, custo zero por
    análise. Provedor pago fica reservado a volume pequeno com qualidade
    máxima. A interface `ProvedorAnalise` permite os dois sem mudar quem chama.

13. **O provedor de IA é para fila, nunca para o ciclo de request.** Medição
    real com `qwen2.5-coder:7b`: 60–70 s por empresa.

14. **Toda saída de IA passa por `normalizarAnalise`.** `format: "json"` do
    Ollama garante sintaxe, não conteúdo: o modelo ainda devolve lista como
    string, prioridade em inglês e número fora da faixa. A normalização é o
    contrato entre o modelo e o banco.

15. **O prompt declara ausências explicitamente** (`Site: NÃO POSSUI`) em vez
    de mandar `null`, e instrui a não inventar dados. Ausência de site ou
    WhatsApp *é* o sinal comercial avaliado.

---

## Banco

Seis tabelas, migration `20260801120142_prospect_ai`.

| Tabela | Papel |
| --- | --- |
| `ProspectSearch` | Pesquisa salva e reutilizável. Guarda filtros, não resultados. |
| `ProspectCompany` | Empresa prospectada. Score desnormalizado; `domain` normalizado para dedup. |
| `ProspectEnrichment` | Resultado da análise de site. Um por empresa; reprocessar substitui. |
| `ProspectScoreRule` | Critério configurável de score. |
| `ProspectAnalysis` | Resultado de uma análise, com o modo usado e o detalhamento das regras. |
| `ProspectEvent` | Trilha de auditoria por empresa. |

Enums: `ProspectSource`, `ProspectStatus`, `ProspectAnalysisMode`.

> A migration foi aplicada apenas em Postgres de teste local. **Não foi
> aplicada em produção.**

---

## Arquivos

```
Back_end/src/lib/prospect/
├── types.ts                        domínio puro, sem Prisma
├── scoring.ts                      motor determinístico (Modo 2 — Bot)
├── scoring.test.ts                 26 testes
├── connectors/
│   ├── google-places.ts            Places API (New), searchText
│   └── google-places.test.ts       23 testes, fetch injetado
└── ai/
    ├── provider.ts                 interface + normalização + prompt
    ├── ollama.ts                   provedor local, custo zero
    └── provider.test.ts            18 testes
```

Nenhum teste faz rede ou usa chave real.

---

## Configuração

| Variável | Uso | Obrigatória |
| --- | --- | --- |
| `GOOGLE_PLACES_API_KEY` | Conector Google Places | Sim, para coletar |
| `OLLAMA_HOST` | Padrão `http://localhost:11434` | Não |
| `OLLAMA_MODEL` | Padrão `qwen2.5-coder:7b` | Não |

O modo Bot (score por regras) não depende de nenhuma delas.

---

## Roadmap

Em ordem de dependência. Cada item pressupõe o anterior.

### 1. Persistência e deduplicação
Serviço que grava `EmpresaColetada` em `ProspectCompany`, aplicando as camadas
de dedup da decisão 7. Normalizar `domain` e telefone na entrada. Registrar
`ProspectEvent` de coleta.

### 2. Enriquecimento
Plugar `Back_end/src/lib/diagnostico/audit.ts` e gravar em `ProspectEnrichment`.
Mapear os `DiagnosticCheck` para as colunas booleanas. Campos que o `audit.ts`
ainda não verifica (`hasSitemap`, `hasRobots`, `hasTagManager`, `hasMetaPixel`,
`hasContactForm`, `hasWhatsappLink`, `hasChat`) precisam ser adicionados lá —
as colunas já existem no banco.

### 3. Fila assíncrona
**Obrigatória**, não opcional: 60–70 s por empresa no Ollama inviabiliza
execução síncrona. Reprocessamento automático de falhas e limite de
concorrência. Avaliar se `Automation`/`AutomationRun` já atendem antes de criar
estrutura nova.

### 4. UI
Menu "Prospecção Inteligente" e tela de Empresas: busca instantânea, filtros,
ordenação por score, badges de status. Seguir os padrões responsivos já
validados no painel.

### 5. Configuração de regras
Interface visual para `ProspectScoreRule`. `validarRegra()` já existe e deve
ser a fonte de verdade da validação, junto de um schema Zod na borda.

### 6. Conversão para CRM
`ProspectCompany` → `Client` + `Deal`, preenchendo `convertedClientId` e
`convertedAt`. Reusar `Back_end/src/lib/crm/`.

### 7. Diagnóstico em PDF
Reusar o gerador de `planejamento-editorial/pdf.ts`.

### 8. Campanhas de prospecção
Avaliar reuso de `AdCampaign` antes de criar modelo novo.

### 9. Construtor visual de fluxo
Último. É um projeto à parte. Avaliar antes se `WaFlow`/`WaFlowStep` e
`Automation` já cobrem o caso — a especificação pede algo estilo n8n, e o
sistema já integra com o n8n de verdade (`Back_end/src/lib/n8n/`).

---

## Pendências e riscos

- **Custo da Places API não foi dimensionado.** O SKU Enterprise é cobrado por
  requisição com esses campos. Estimar o custo por 1.000 empresas antes de
  liberar busca ampla aos usuários.
- **`audit.ts` cobre menos checagens do que o banco prevê.** Ver item 2 do
  roadmap.
- **Rate limit atual é em memória, por instância** (`Back_end/src/lib/rate-limit.ts`).
  Prospecção em lote é justamente o caso que expõe essa limitação se o sistema
  virar multi-instância.
- **Nenhum teste de carga.** O módulo se propõe a "processamento em larga
  escala"; isso ainda não foi verificado.

---

## Atualização — Enriquecimento por site + importação completa pro CRM

**Estado real do módulo (correção deste documento):** ao contrário do que a
seção acima descreve ("sem UI, sem persistência, sem fila"), a fila
(`ProspectScrapeJob`/`ProspectScrapeJobEvent`), o worker Python
(`Back_end/workers/google-maps-scraper/`), 11 rotas internas/painel e a UI
("Prospecção Google Maps") já estavam implementados e em uso antes desta
rodada — a fonte de coleta de produção é o scraper Python
(`GOOGLE_MAPS_SCRAPER`), não o `GooglePlacesConnector` (que segue existindo,
testado, mas não plugado em nenhuma rota).

Esta rodada:

- **Enriquecimento por site (Fase B, opcional)** — `enrich: boolean` no job
  (migration `20260911221355_prospect_scrape_job_enrich_flag`). A MESMA
  visita ao site que já existia pra extrair e-mail (`worker.py`/`scraper.py`)
  agora também extrai, só com código (regex/`json.loads`, sem IA): JSON-LD
  `Organization`/`LocalBusiness` (`sameAs`, `PostalAddress`, `telephone`,
  `description`), links de rede social (Instagram/Facebook/LinkedIn/
  YouTube), link `wa.me`/`api.whatsapp.com` (única fonte tratada como
  WhatsApp CONFIRMADO) e CNPJ em texto (com dígito verificador validado
  antes de aceitar). Nenhuma página extra é visitada — mesmo limite de
  sempre (home + até 2 páginas de contato/sobre).
- **Campos novos em `ProspectCompany`** (migration
  `20260911220703_prospect_enrichment_fields`, aditiva):
  `description`, `mapsUrl`, `youtube`, `street`, `number`, `complement`,
  `neighborhood`. Todo o resto do que a seção 2 pedia (legalName, tradeName,
  cnpj, phone, whatsapp, email/emails, website/domain, instagram, facebook,
  linkedin, category/segment, city/state/zipCode, lat/lng, rating,
  reviewCount, openingHours) **já existia** — não recriado.
- **Bug corrigido**: `scrape/import.ts` escrevia o telefone comum do Maps
  direto em `Client.whatsapp`, sem nenhuma confirmação. `Client` ganhou um
  campo `phone` próprio (mesma migration `20260911220703`, que também
  adiciona `Client.linkedin`) — telefone comum vai lá; `Client.whatsapp` só
  recebe `ProspectCompany.whatsapp`, que por sua vez só é preenchido pelo
  worker quando um link wa.me/api.whatsapp.com foi encontrado de verdade.
- **`findOrCreateClientIdentity`** (`Back_end/src/lib/clientes/identity.ts`) ganhou
  campos opcionais (`phone`, `website`, `instagram`, `facebook`, `linkedin`,
  endereço estruturado) — todos fill-only (nunca sobrescrevem dado já
  presente), nenhum novo participa da hierarquia de dedup (que continua
  CPF/CNPJ → e-mail → WhatsApp confirmado). `scrape/import.ts` passou a
  chamar esta função diretamente (não mais o wrapper `findOrCreatePublicClient`,
  que mantém assinatura estreita pros outros ~3 callers existentes) e ganhou
  isolamento de erro por empresa — uma empresa com CNPJ inválido no lote não
  derruba a importação das demais selecionadas.
- **`CnpjEnrichmentProvider`** (`Back_end/src/lib/prospect/cnpj/`) — interface +
  `NullCnpjEnrichmentProvider` (sempre "não configurado"). Nenhum serviço
  pago conectado; extensão futura entra aqui sem tocar chamador nenhum.
- **UI**: checkbox "Enriquecer dados da empresa" no formulário de busca;
  "Ver detalhes" (modal) na tabela de resultados, mostrando tudo que o
  backend já coleta e que a listagem principal — deliberadamente enxuta —
  não mostra.

**Complemento local de 2026-09-12**: a coleta do Maps agora continua
descobrindo e processando cards até obter `maxResults` empresas válidas ou
atingir uma condição de parada explícita. Falhas, fichas sem nome e duplicatas
do mesmo `externalId` não consomem a meta. A rolagem preserva o feed numa página
e abre detalhes em outra, mede URLs novas e altura do painel e é limitada por
tempo, tentativas, ciclos totais e ciclos sem progresso. O job persiste no
evento terminal as métricas e o motivo (`TARGET_REACHED`, `END_OF_RESULTS`,
`TIMEOUT`, `CANCELLED`, `NO_RESULTS` ou `ATTEMPT_LIMIT`), exibidos no painel.
Também passou a extrair rating, quantidade de avaliações, categoria, horários,
coordenadas e endereço brasileiro estruturado com seletores alternativos e
parsers cobertos por fixtures. Resultados mesclados continuam associados ao
job atual por seus eventos, sem trocar a busca original da empresa.

**Falhas de uma empresa não derrubam o job (2026-10-06).** Campo opcional
fora do formato (estado por extenso do JSON-LD, link de "compartilhar" longo,
mais de 20 e-mails) é descartado na validação e anotado em `droppedFields`
— só o nome — no evento `results_appended`; antes virava 400 e o job inteiro
caía. O que ainda recusa (identidade inválida) gera 400 com log técnico
`results_rejected` contendo caminhos e códigos, nunca valores. No worker, o
envio de cada empresa fica dentro do tratamento do candidato: recusa conta em
`failedCount` e a coleta segue. 404/409 no envio, heartbeat ou `complete`
significa job que não é mais do worker (expirado pelo reaper ou reivindicado
por outro) e vira `ScrapeAborted`: a coleta para na hora, sem reportar, e a
fila anda — antes o worker seguia coletando num job já expirado.

**Velocidade do worker (2026-10-06).** Heartbeat por tempo
(`PROSPECT_WORKER_HEARTBEAT_SECONDS`, padrão 15 s), não mais uma chamada HTTP
e uma linha de evento por empresa. A espera por seletor (`wait_for_selector`)
virou uma espera só pela lista inteira — antes cada seletor tinha o timeout
completo em sequência, e uma classe do Google trocada custava 10–20 s por
ficha. "Site" em host compartilhado (WhatsApp, link na bio, perfil do Google,
encurtador, agregador — mesma lista de `company-identity.ts`, casando por
host) não é mais visitado, e saiu a pausa fixa de 2 s depois da visita ao
site (o ritmo do Maps já é o `DELAY_BETWEEN_BUSINESS`). A concorrência
continua 1 job por vez (`PROSPECT_WORKER_CONCURRENCY` e
`PROSPECT_SCRAPE_MAX_CONCURRENT_PER_TENANT`); subir exige folga de RAM na VPS.

O ambiente reproduzível está em `Back_end/infra/docker-compose.local.yml`, com bancos
separados `leadforge_local` e `leadforge_test`, credenciais locais geradas e
worker sem acesso ao banco. Veja `docs/prospect-local.md`.

**Fora desta rodada (deferido)**: provedor de CNPJ pago real; tela "Empresas"
cross-job; UI de regras de score; `GooglePlacesConnector` em produção.

### Auditoria final (antes de ir pro Git) — bugs reais corrigidos

- **Dockerfile do worker corrigido de verdade**: bug real visto em produção
  ("BrowserType.launch: Executable doesn't exist at
  /home/worker/.cache/ms-playwright/...") — Chromium era instalado como
  root (`playwright install --with-deps`, precisa de root pro `apt-get`) e
  o processo em runtime rodava como `worker`, cujo `$HOME` nunca tinha o
  cache populado. Corrigido com `ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`
  (caminho fixo, `chmod 755`, nunca 777) — instalação e runtime agora
  sempre apontam pro mesmo lugar. Smoke test novo
  (`Back_end/workers/google-maps-scraper/tests/docker_smoke_test.sh` +
  `docker_smoke_check.py`) builda a imagem de verdade, confirma usuário
  não-root e lança o Chromium — **comprovadamente pega essa exata
  regressão** (testado contra o Dockerfile antigo, reproduziu o erro real
  1:1). Wired no CI (`.github/workflows/prospect-scraper-worker.yml`) como
  gate antes do push da imagem.
- **Proteção fail-closed pro banco de testes** (`test/guard-database.ts` +
  `vitest.setup.ts`): motivada por um quase-incidente real durante esta
  implementação — um teste de integração usou um CNPJ "conhecido" que
  coincidiu com uma cliente REAL do banco de dev, e o cleanup quase apagou
  o registro dela (só uma FK de `Contract` impediu). Agora, ANTES de
  qualquer teste rodar, o nome do banco resolvido (`TEST_DATABASE_URL` →
  `DATABASE_URL` → `.env`) é validado contra uma lista de sufixos seguros
  (`_test`/`_dev`/`_ci`); um nome sem sufixo reconhecido — o que inclui
  "leadforge" puro, o nome de produção — aborta o processo de teste
  inteiro, antes de qualquer query. Banco `leadforge_test` dedicado criado
  (vazio, schema via `prisma migrate deploy`, sem cópia de dado real),
  preferido via `TEST_DATABASE_URL`.
- **Proveniência por campo implementada**: `scraper.py` agora rotula cada
  campo com `GOOGLE_MAPS`/`WEBSITE`/`JSON_LD` conforme a fonte real; o
  worker manda isso em `empresa.sources`; `appendScrapeResults` grava um
  `ProspectEvent.payload.sources` filtrado — só campos com valor E que
  realmente mudaram de ausente pra presente NESTA operação (nunca reatribui
  proveniência de um dado que já existia e não foi sobrescrito).
- **Importação parcial corrigida**: a UI contava `!alreadyConverted` como
  "importada com sucesso", o que incluía quem tinha FALHADO — corrigido pra
  3 categorias mutuamente exclusivas (importadas/já convertidas/falharam),
  cada uma com sua própria mensagem. Mensagens de erro na tela agora só
  usam classes de erro conhecidas (`BadRequestError`/`ConflictError`/...);
  qualquer erro inesperado (Prisma cru, etc.) vira um texto genérico fixo —
  o erro real só é logado no servidor (`logWarn`), nunca aparece pro
  usuário.
