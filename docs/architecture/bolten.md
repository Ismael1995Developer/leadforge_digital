# Integração Bolten — adapter somente leitura (PR 1)

Base da integração LeadForge ↔ Bolten. Este PR só **lê** a API da Bolten:
projetos, módulos de um projeto e a estrutura dinâmica de Contacts e
Opportunities. Não há escrita, vínculo com cliente, sincronização, cobrança,
licença, usuários ou ferramentas. O objetivo é confirmar a documentação na
prática antes de qualquer operação de escrita.

Código: `src/lib/integracoes/bolten/`. Teste real: `scripts/bolten-smoke.ts`.

## Fonte da verdade

A **LeadForge** é a fonte da verdade de cobrança, pagamento, contrato,
entitlement, licença e plano. A Bolten é um sistema externo sincronizado:
nada lido dela decide nem altera esses estados, e a LeadForge continua
correta com a Bolten fora do ar.

### Modelo de cobrança: Repasse (decisão do proprietário, 2026-10-07)

A conta parceira da LeadForge na Bolten está no modelo **Repasse**: a Bolten
cobra da LeadForge o mínimo de cada ferramenta em uso, e a LeadForge cobra o
cliente final do jeito dela. É requisito, não suposição. Consequências:

- A cobrança do cliente final é só da LeadForge (fatura, pagamento, baixa,
  inadimplência). A Bolten não cobra o cliente nem decide se ele está
  inadimplente.
- O que a Bolten cobra da LeadForge é **custo operacional da LeadForge**
  (despesa da agência), nunca receita nem cobrança do cliente.
- O estado de licença do cliente (ativo, carência, suspenso, cancelado) é
  calculado na LeadForge, a partir das faturas e do contrato.
- Suspender e reativar o projeto do cliente na Bolten é **ação manual**,
  pela Área do Parceiro, enquanto não houver endpoint oficial. No Repasse,
  desativar vira crédito e reativar gera cobrança imediata da Bolten à
  LeadForge.
- **Não implementar** nada do modelo 70/30 (a Bolten cobrando o cliente e
  bloqueando o acesso sozinha). Se o modelo mudar, é nova decisão e revisão
  desta integração.

## A API (Beta)

Documentação: <https://bolten.gitbook.io/bolten-docs/configuracoes-avancadas/api>
(lida em 2026-10-06 e de novo em 2026-10-07, sem diferença). Está em Beta e
pode mudar sem aviso.

| Item              | Valor                                                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Host              | `https://app.bolten.io` (fixo no código; não há override)                                                                          |
| Autenticação      | `Authorization: Bearer <chave>`; chave por usuário, gerada na Área do Parceiro; alcança tudo que o usuário alcança; irrecuperável  |
| Limite            | 1 requisição/s por chave, checado a cada 10 s (~10 por janela), **um balde só para todos os recursos**                             |
| Paginação         | `{items, pagination{page, limit, total}}`; `page`/`limit` (máx. 100) só nas listas de Contacts/Opportunities                       |
| Erros documentados | 400, 401, 403, 422, no formato `ApiError {code, path, method, message, timestamp, details[]}`                                     |

### Endpoints lidos por este PR

| Método | Path                                                 | Função no adapter          |
| ------ | ---------------------------------------------------- | -------------------------- |
| GET    | `/clients/api/v1/projects`                           | `listProjects()`           |
| GET    | `/clients/api/v1/projects/{project_id}/components`   | `listProjectComponents()`  |
| GET    | `/contact/api/v1/{component_id}/schema`              | `getContactsSchema()`      |
| GET    | `/kanban/api/v1/{component_id}/schema`               | `getOpportunitiesSchema()` |

O `component_id` dos dois schemas é o id de um **módulo** (Gestão de
contatos, Gestão de oportunidades), lido em `listProjectComponents` — não é
o id do projeto.

### Existe na API, fora deste PR

Listar, criar, ler, alterar e excluir Contacts e Opportunities; associar
contato à oportunidade; produtos e tarefas da oportunidade; webhooks de
oportunidade (`created`, `transitioned`, `won`, `lost`). Nenhum deles foi
implementado. `DELETE` é irreversível na Bolten e a LeadForge não deve
chamá-lo.

### Não existe na API

Criar projeto ou cliente (é link de convite), usuários e licenças, ativar ou
desativar projeto, habilitar ferramenta, planos e cobrança. Tudo isso só
existe na tela da Área do Parceiro.

### Inconsistências conhecidas da documentação

- A introdução chama de `{project_id}` o que o OpenAPI chama de
  `{component_id}` nas rotas `/kanban` e `/contact`.
- Produtos e tarefas da oportunidade usam `/kanban/v1/…`, sem o segmento
  `/api` das demais rotas.
- A resposta de "adicionar produto" aponta para o schema de Contact; "criar
  tarefa" não tem corpo documentado; PATCH de contato devolve 201 e o de
  oportunidade, 200.
- **Projects e Components** respondem paginados, mas a doc não declara
  `page`/`limit` como parâmetro dessas duas rotas. O adapter não inventa o
  parâmetro: lê a primeira página e devolve `truncated: true` quando o
  `total` passa do que veio. O teste real deve dizer se isso acontece.
- 404, 409, 429 e 5xx não são documentados, nem o header `Retry-After`.

## Segurança

- **Chave:** só `BOLTEN_API_KEY` no ambiente do servidor. Fica num campo
  privado do cliente, vai apenas no header `Authorization` e nunca é
  devolvida, logada nem posta em mensagem de erro (os testes conferem com a
  Bolten ecoando a chave). Sem a chave, toda função falha com `CONFIG_ERROR`
  e nenhuma chamada sai.
- **Sem acesso pelo browser:** o módulo lê variável sem `NEXT_PUBLIC_` e
  importa o logger (Prisma); não pode ser importado em componente cliente.
- **SSRF:** host fixo, sem URL vinda de usuário. Os ids de path são
  validados (8-4-4-4-12 hexadecimal) **antes** de montar a URL; id inválido
  não consome vaga do limitador nem chama a Bolten.
- **Redirect:** `redirect: "error"`, para o header de autenticação nunca
  seguir para outro host. Um 3xx que chegue mesmo assim é recusado.
- **Timeout:** 10 s por chamada (`AbortSignal.timeout`).
- **Resposta:** toda resposta passa por Zod (`schemas.ts`) antes de sair do
  adapter — estrito nos campos obrigatórios da doc, tolerante nos acessórios
  (`null` aceito, campo a mais descartado). Divergência vira
  `INVALID_RESPONSE`.
- **Tenant:** ainda não entra. Este PR não grava nada nem liga projeto a
  cliente; o escopo por tenant e espaço chega com o vínculo (próximo PR).

## Erros

| Código             | Quando                                             | Repetível (leitura) |
| ------------------ | -------------------------------------------------- | ------------------- |
| `CONFIG_ERROR`     | sem `BOLTEN_API_KEY`                               | não                 |
| `VALIDATION_ERROR` | id inválido (local), HTTP 400 ou 422               | não                 |
| `AUTH_ERROR`       | HTTP 401                                           | não                 |
| `FORBIDDEN`        | HTTP 403                                           | não                 |
| `NOT_FOUND`        | HTTP 404                                           | não                 |
| `RATE_LIMIT`       | HTTP 429, ou recusa do limitador local             | sim                 |
| `REMOTE_ERROR`     | 5xx; 3xx, 409 e demais 4xx não documentados         | 500/502/503/504     |
| `TIMEOUT`          | passou de 10 s                                     | sim                 |
| `NETWORK_ERROR`    | falha de rede (inclui redirect recusado pelo fetch) | sim                 |
| `INVALID_RESPONSE` | JSON inválido ou fora do schema                    | não                 |
| `OUTCOME_UNKNOWN`  | reservado para escrita: 5xx, timeout ou rede       | não                 |

A mensagem de cada erro é fixa por código. Do `ApiError` da Bolten só o
`code` é aproveitado, e só se tiver caracteres seguros; `message` e
`details` podem ecoar dados e nunca são lidos para log.

### Política de retry

O adapter **não repete sozinho**: devolve `retryable` e `retryAfterSeconds`,
e quem agenda é o executor que vier depois. Repetir dentro da requisição
prenderia a rota por 30 s ou mais. A espera é o `Retry-After` quando a
Bolten mandar (segundos ou data HTTP, teto de 1 h); sem ele, o backoff de
`src/lib/social-publications/retry-policy.ts` (30 s, 60 s, 120 s… teto de
1 h). Numa escrita futura, 5xx, timeout e erro de rede serão
`OUTCOME_UNKNOWN`: não se sabe se a Bolten gravou, e repetir pode duplicar
(mesma regra da Postiz).

## Limitador (throttle)

`throttle.ts`: no máximo **8 chamadas em qualquer janela deslizante de
10 s**, abaixo das ~10 que a Bolten aceita. Garantir em qualquer intervalo
de 10 s garante também nas janelas fixas da Bolten.

- Todas as chamadas do processo dividem **um** limitador
  (`getSharedBoltenThrottle`, guardado em `globalThis`: o Next pode carregar
  o módulo em mais de um bundle no mesmo servidor).
- As chamadas entram numa fila e decidem a vaga uma de cada vez, então
  chamadas simultâneas não furam o limite.
- Quem esperaria mais de 30 s na fila recebe `RATE_LIMIT` local em vez de
  prender a rota.
- Depois de um 429, ninguém chama até a espera passar: as próximas
  `acquire()` recusam na hora, sem gastar outra resposta 429.
- Escopo: um processo (a aplicação roda num container). A trava entre
  processos vai ser do executor agendado (advisory lock), não deste arquivo.

## Cache de schema

`schema-cache.ts`: Contacts e Opportunities têm campos configuráveis por
projeto, e o **nome** do atributo é a chave de escrita. Campo desconhecido é
ignorado em silêncio pela Bolten, então toda escrita futura vai precisar do
schema.

- Chave: tipo + componente (`contacts:<id>` ≠ `opportunities:<id>`); TTL de
  1 h; teto de 500 entradas.
- Chamadas simultâneas da mesma chave fazem uma carga só; falha não fica em
  cache.
- `invalidateBoltenSchema()` invalida tudo, um tipo ou um componente. Uma
  carga em andamento durante a invalidação não volta para o cache.
- O schema devolvido é congelado.
- Em memória, por processo, sem Redis.

## Observabilidade

Logger técnico existente, `scope: "bolten"`:

| Ação                      | Nível                                    |
| ------------------------- | ---------------------------------------- |
| `bolten.read.success`     | INFO (console e arquivo, não vai ao banco) |
| `bolten.read.failure`     | WARN se repetível, ERROR se não          |
| `bolten.auth_error`       | CRITICAL (401), ERROR (403)              |
| `bolten.rate_limit`       | WARN (429 ou recusa local)               |
| `bolten.invalid_response` | WARN                                     |

Registra: endpoint lógico, path com placeholders, status, duração, código,
`requestId` (quando quem chama passa) e ids mascarados (8 primeiros
caracteres). Em resposta inválida, só **onde** divergiu (caminho do campo e
regra), nunca o valor. Nunca registra a chave, o header `Authorization`, o
corpo da Bolten ou atributos de contatos.

## Configuração

```env
# env.example
BOLTEN_API_KEY=
```

Sem a variável a integração fica desabilitada. Use uma chave **exclusiva da
LeadForge**: o limite é por chave, e outra automação com a mesma chave
dividiria o balde.

## Teste real (manual, somente leitura)

Nenhum teste automatizado chama a Bolten. O teste real é feito à mão, num
**projeto demo**, só com GET.

1. Criar um arquivo local só com a chave (o `.gitignore` cobre `.env*`):
   `.env.bolten.local` com `BOLTEN_API_KEY=<chave>`. Não commitar, não colar
   a chave em chat nem em documento.
2. Listar projetos:
   `npx tsx --env-file=.env.bolten.local scripts/bolten-smoke.ts projetos`
3. Listar os módulos do projeto demo:
   `npx tsx --env-file=.env.bolten.local scripts/bolten-smoke.ts modulos <project_id>`
4. Ler o schema de Contacts, com o id do módulo de contatos:
   `npx tsx --env-file=.env.bolten.local scripts/bolten-smoke.ts schema-contatos <component_id>`
5. Ler o schema de Opportunities, com o id do módulo de oportunidades:
   `npx tsx --env-file=.env.bolten.local scripts/bolten-smoke.ts schema-oportunidades <component_id>`

O script não grava no banco (log só no console) e não imprime a chave. Ao
registrar abaixo, não copie nomes de clientes nem ids completos.

O que o teste precisa responder:

- O Zod aceitou as quatro respostas? Se não, qual campo divergiu?
- A lista de projetos inclui projetos de clientes? E projetos inativos?
- Apareceu `truncated` em projetos ou módulos?
- Quais valores de `category` identificam o módulo de contatos e o de
  oportunidades?
- O schema de Opportunities tem um atributo de estágio (ex.: `Status`) com
  `available_values`? (Decide se dá para mudar estágio por PATCH no futuro.)
- Houve 429? Veio `Retry-After`?

### Resultados

**Pendente** — sem chave e sem projeto demo disponíveis em 2026-10-07. O PR
não depende disso; a escrita (PRs seguintes) depende.

| Data | Passo | Resultado | Divergência da doc |
| ---- | ----- | --------- | ------------------ |
| —    | —     | —         | —                  |

## Fora deste PR (fases seguintes, separadas)

1. Vínculo cliente ↔ projeto: `ClientIntegration` com plataforma `BOLTEN`
   (migration aditiva), escopado por tenant e espaço.
2. Catálogo: `ExternalAddon` das ferramentas Bolten ligados aos combos.
3. Estado de licença calculado na LeadForge + fila de ações manuais na
   Bolten (a API não ativa nem desativa projeto).
4. Reconciliação somente leitura (projetos e módulos × vínculos).
5. CRM espelho (Contacts/Opportunities), só se aprovado e depois do teste
   real, com idempotência e o resultado incerto tratado como na Postiz.

Bloqueio de cliente, plano, usuários e ferramentas **via API** só quando a
Bolten publicar esses endpoints.
