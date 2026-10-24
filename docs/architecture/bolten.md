# Integração Bolten — somente leitura (PR 1 a PR 3)

Base da integração LeadForge ↔ Bolten. Até aqui a LeadForge só **lê** a API
da Bolten: projetos, módulos de um projeto e a estrutura dinâmica de
Contacts e Opportunities (PR 1, adapter), e vincula cada cliente a um
projeto (PR 2, ver [Vínculo Cliente ↔ Projeto](#vínculo-cliente--projeto-pr-2)).
O PR 3 põe as ferramentas Bolten no catálogo comercial e gera o direito do
cliente pelo contrato, sem chamar a Bolten (ver
[Catálogo e entitlements](#catálogo-e-entitlements-pr-3)). Não há escrita na
Bolten, sincronização, cobrança, estado de licença nem gestão de usuários. O
objetivo é confirmar a documentação na prática antes de qualquer operação de
escrita.

Código: `Back_end/src/lib/integracoes/bolten/` (adapter),
`Back_end/src/lib/integracoes/bolten-link.ts` (vínculo) e
`Back_end/src/lib/external-addons/bolten-catalog.ts` (catálogo). Teste real:
`scripts/bolten-smoke.ts`.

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
`Back_end/src/lib/social-publications/retry-policy.ts` (30 s, 60 s, 120 s… teto de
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

**Parcial** — passos 2 e 3 feitos em 2026-10-07 com a chave da LeadForge
(só GET). Não há projeto "demo" na conta; os módulos foram lidos de um
projeto existente. Os schemas de Contacts e Opportunities (passos 4 e 5)
continuam pendentes — a escrita (PRs seguintes) depende deles.

| Data       | Passo                 | Resultado                                                                                              | Divergência da doc |
| ---------- | --------------------- | ------------------------------------------------------------------------------------------------------ | ------------------ |
| 2026-10-07 | 2. projetos           | 5 itens, total 5; Zod aceitou; sem `truncated`; sem 429                                                | nenhuma            |
| 2026-10-07 | 3. módulos (1 projeto) | 8 itens, total 8; Zod aceitou; sem `truncated`                                                        | nenhuma            |
| 2026-10-07 | vínculo pela tela      | lista real exibida; vínculo gravado e removido no banco de teste; nenhuma escrita na Bolten            | —                  |

`category` observadas nos módulos: `automation`, `whatsapp`, `conversions`,
`chatbot`, `product_management`, `task_management`,
`opportunity_management` (Funil de vendas) e `contact_management`
(Contatos). É evidência de UM projeto: antes de gravar ids de módulo
(PR seguinte), confirmar que cada projeto tem no máximo um módulo de cada
categoria.

## Vínculo Cliente ↔ Projeto (PR 2)

Cada cliente da LeadForge pode ser ligado a um projeto da Bolten. O vínculo
mora em `ClientIntegration` com plataforma `BOLTEN` — nenhuma tabela nova.

| Campo          | Conteúdo                                                        |
| -------------- | --------------------------------------------------------------- |
| `externalId`   | `project_id` da Bolten, confirmado na lista real antes de gravar |
| `externalName` | nome do projeto, lido da Bolten (nunca do navegador)            |
| `status`       | `CONNECTED` ao vincular                                         |
| `config`       | só `{ validatedAt }`: quando o projeto foi confirmado na Bolten |

Os ids dos módulos de Contacts e Opportunities **não** são gravados: os
valores de `category` que os identificam ainda não foram confirmados no teste
real, e deduzir pelo nome seria frágil. Entram quando forem usados.

### Unicidade

- Um vínculo por cliente: o unique `(clientId, platform)` que já existia.
  Vínculo removido é soft delete; religar revive a mesma linha.
- Um cliente por projeto: índice parcial
  `ClientIntegration_bolten_project_key` em `externalId` onde
  `platform = 'BOLTEN'` e `deletedAt IS NULL` — o mesmo desenho da Postiz.
  Removido o vínculo, o projeto fica livre para outro cliente. A unicidade é
  global (a chave Bolten é uma só, da LeadForge), não por tenant.
- A checagem antes de gravar dá a mensagem; o índice é o árbitro da corrida
  (violação vira 409).

### Segurança

- Todas as ações exigem `requireAdmin`; o estado é visível a qualquer
  usuário autenticado (sem ações). Chave de API de agente não gerencia.
- O cliente é carregado por id + tenant + espaço da **sessão**; cliente de
  outro tenant ou espaço responde 404 sem consultar a Bolten.
- O `projectId` do navegador só é gravado se aparecer na resposta real de
  `listProjects()`. Id malformado é recusado antes de qualquer rede; id que
  não está na lista é recusado. Com a lista truncada e o projeto fora dela, a
  LeadForge recusa em vez de aceitar sem confirmar.
- A tela não tem campo livre de id: só a lista lida da Bolten. Projeto de
  outro cliente aparece indisponível, sem dizer de qual cliente.
- A rota genérica de integrações não lê nem grava `BOLTEN`: o `PUT` tem lista
  fechada de plataformas e o `DELETE` recusa `BOLTEN` (ele só exige login).
- Log (scope `bolten`): cliente e project_id mascarado; nunca a chave nem o
  header `Authorization`.

### Rotas

| Método | Rota                                         | Acesso | O que faz                               |
| ------ | -------------------------------------------- | ------ | --------------------------------------- |
| GET    | `/api/painel/clientes/[id]/bolten`           | login  | Estado do vínculo (só banco)            |
| GET    | `/api/painel/clientes/[id]/bolten/projects`  | admin  | Projetos da conta, marcando os vinculados |
| POST   | `/api/painel/clientes/[id]/bolten/link`      | admin  | Vincula ou troca (`{ projectId }`)      |
| DELETE | `/api/painel/clientes/[id]/bolten/link`      | admin  | Remove o vínculo só na LeadForge        |

Falha da Bolten vira erro HTTP com a mensagem fixa do adapter: 429 no
limite de requisições, 400 em parâmetro recusado e 503 nos demais
(credencial, indisponível, resposta inesperada).

### Como vincular e desvincular

Na ficha do cliente, aba **Integrações**, seção **Bolten**:

- **Conectar / Trocar vínculo**: a tela lê os projetos da Bolten e o admin
  escolhe um da lista. Trocar libera o projeto anterior.
- **Desvincular**: remove o vínculo só na LeadForge (soft delete). Não chama
  a Bolten — o projeto, os contatos e as oportunidades lá não mudam.

Sem `BOLTEN_API_KEY` a seção avisa que a integração está desabilitada e não
oferece conectar; o vínculo já gravado continua visível e pode ser removido.
Nenhuma operação deste PR escreve na Bolten.

### Migrations e reversão

`20261007210000_bolten_platform` acrescenta `BOLTEN` ao enum
`IntegrationPlatform`; `20261007210100_bolten_project_unique` cria o índice
parcial (separadas porque o Postgres não usa valor novo de enum na mesma
transação). Ambas aditivas, sem tocar dados.

Reversão: remover o código; se for preciso desfazer no banco, soft delete
dos vínculos (`deletedAt`) e `DROP INDEX "ClientIntegration_bolten_project_key"`.
O valor `BOLTEN` do enum pode ficar: o Postgres não remove valor de enum sem
recriar o tipo, e um valor sem uso não afeta nada.

## Catálogo e entitlements (PR 3)

As ferramentas Bolten são recursos externos (`ExternalAddon`), no mesmo
catálogo da Postiz e da Umami. O direito do cliente sai do contrato assinado
pelo fluxo que já existia (`ClientFeatureEntitlement`). Nenhuma tabela, enum
ou migration nova; nenhuma chamada à Bolten; `BOLTEN_API_KEY` não é usada.

### Catálogo de ferramentas

| `featureKey`         | Ferramenta   | Cobrança da Bolten | `costBillingMode`    | `quantity` conta    | Custo de Repasse  |
| -------------------- | ------------ | ------------------ | -------------------- | ------------------- | ----------------- |
| `bolten.crm`         | CRM          | por usuário        | `PER_UNIT_MONTHLY`   | usuários (`SEAT`)   | R$ 20/usuário/mês |
| `bolten.ai_agent`    | Agente de IA | por projeto        | `PER_CLIENT_MONTHLY` | projetos (`CLIENT`) | R$ 60/mês         |
| `bolten.conversions` | Conversões   | por projeto        | `PER_CLIENT_MONTHLY` | projetos (`CLIENT`) | R$ 20/mês         |
| `bolten.social`      | Social       | por projeto        | `PER_CLIENT_MONTHLY` | projetos (`CLIENT`) | R$ 10/mês         |

`provider` é `BOLTEN`, mesma grafia de `POSTIZ`/`UMAMI` e do
`IntegrationPlatform`; a comparação ignora maiúsculas.

- **Unidade.** O enum `ExternalAddonCapacityUnit` não tem `PROJECT` e não
  foi criado: um projeto Bolten pertence a exatamente um cliente (índice do
  PR 2), então "por projeto" é "por cliente". A unidade fica no catálogo em
  código, não em `ExternalAddon.capacityUnit`: aquele campo é o teto de um
  plano compartilhado (Postiz) e a tela o limpa nos outros modos de cobrança.
- **Lista fechada.** O prefixo `bolten.` só aceita as quatro chaves; o
  fornecedor `BOLTEN` só aceita essas chaves; o modo de cobrança é o da
  tabela (é ele que diz o que a quantidade conta). A `featureKey` de um
  add-on Bolten já gravado não muda: os entitlements copiam a chave e
  passariam a apontar para outra ferramenta. Custo, margem, preço manual,
  nome e ativação continuam editáveis pela tela.

### Custo de Repasse × preço de venda

- O `costAmount` é o que a Bolten cobra da LeadForge pela ferramenta:
  **custo da agência**, não preço ao cliente.
- O preço de venda é outra decisão: o preço manual do add-on, o sugerido pela
  margem (`custo / (1 − margem)`), ou o preço do combo quando a ferramenta vem
  incluída. A margem de 30% do seed é só ponto de partida (a mesma da
  migration de Postiz/Umami).
- O seed cria os quatro **inativos**: nenhum aparece em proposta nem pode ser
  ligado a combo até o admin revisar preço e ativar.
- Nada aqui cria fatura ou cobrança; `Invoice` e `Payment` não mudam.
- O nome comercial e a descrição vão para a proposta do cliente: não dizem
  "Bolten" (white label) nem o custo.

### Como entra no banco

`npm run db:seed-comercial` (`Back_end/database/seed-comercial.ts`) cria em
`leadforge`/`marketing` os add-ons que faltarem. É idempotente pela
`featureKey` e não sobrescreve o que o admin já ajustou; slug ocupado por
outro add-on é avisado e não é criado. Alternativa: cadastrar pela tela
(Configurações → Precifica → Recursos externos) com os dados da tabela; a
validação recusa chave, fornecedor ou cobrança fora do catálogo.

### Combos

Existem no seed comercial, sem serviço, add-on nem preço ("Combo de revenda
Bolten (detalhar)"):

| Combo                                    | Status     |
| ---------------------------------------- | ---------- |
| LeadForge Bolten Start                   | `ANALYSIS` |
| LeadForge Bolten Growth                  | `ANALYSIS` |
| LeadForge Bolten Scale                   | `ANALYSIS` |
| Ecossistema Bolten · CRM + IA + WhatsApp | `ACTIVE`   |

**A composição é decisão pendente do proprietário**: quais ferramentas e
quantos usuários cada combo inclui. Nada foi preenchido por suposição.
Decidido, o admin liga as ferramentas no formulário do combo (recursos
externos, modo **Incluído**, quantidade) — sem código novo.

### Do combo ao entitlement

Fluxo que já existia, sem código novo:

1. Combo com a ferramenta **Incluída** e `quantity` (usuários no CRM; 1 nas
   ferramentas por projeto).
2. A proposta congela a ferramenta em `includedAddons` (origem `COMBO`). A
   quantidade da linha multiplica: 2 combos com 3 usuários dão 6.
3. O contrato congela `externalAddonsSnapshot`.
4. Contrato `SIGNED` → `syncContractFeatureEntitlements` (chamado por
   `releaseBillingForSignedContract`) faz upsert por tenant, espaço, cliente,
   `featureKey`, contrato e origem. Reprocessar não duplica; a receita
   atribuída (`attributedMonthlyPrice`) fica congelada na primeira gravação.
5. Cancelamento → `active = false` e `endedAt`; a linha fica. Reprocessar
   depois não reativa (o contrato já não está `SIGNED`).

Ferramenta **Opcional** no combo não gera direito pelo combo: é vendida como
linha própria da proposta (origem `DIRECT`). Mudar o combo depois da
assinatura não altera o que foi contratado.

O entitlement diz só "o cliente contratou esta ferramenta nesta quantidade".
Não é estado de licença.

### Significado de `quantity`

- `bolten.crm`: usuários contratados. Não é conferido na Bolten — a API não
  expõe usuários.
- Ferramentas por projeto: 1. O campo aceita mais (padrão do sistema), e o
  custo multiplica junto; use 1.

### Custo da agência

`getExternalAddonCapacityMetrics` (`external-addons/capacity-metrics.ts`)
reconhece o fornecedor `BOLTEN`:

- consumo = `quantity` dos entitlements ativos (contrato `SIGNED`) de
  clientes com projeto vinculado (`ClientIntegration` BOLTEN `CONNECTED`, sem
  soft delete);
- custo do mês = unidades × custo unitário (R$ 20 × usuários no CRM; o valor
  cheio por projeto nas demais). No plano com capacidade (Postiz) continua o
  valor fixo do plano.

As duas pontas valem como na Postiz: contrato sem projeto vinculado não entra,
e projeto vinculado sem contrato ativo também não — achar esse segundo caso
(a Bolten cobrando ferramenta que ninguém contratou) é da reconciliação.

O painel "Assinaturas com capacidade" segue listando só planos com teto: a
Bolten ainda não aparece na tela (o texto do painel e o botão "Testar
conexão" são da Postiz). Exibir é decisão de tela, separada.

### Limites que a API impõe

Não existe endpoint de usuários, ferramentas, planos nem cobrança. A
LeadForge não confere na Bolten quantos usuários ou quais ferramentas o
cliente tem: o que vale é o contratado. Ativar ferramenta ou usuário na
Bolten continua manual, na Área do Parceiro.

## Custo previsto e margem estimada (PR 4D.1)

Estimativa do mês corrente, calculada ao vivo e somente leitura. Não é custo
real: o custo real é a fatura da Bolten, conciliada em etapa posterior (4D.2).

- **Onde:** funções puras em `external-addons/bolten-cost-forecast.ts`;
  montagem a partir do banco em `external-addons/bolten-cost-live.ts`; rota
  `GET /api/painel/precifica/external-addons/custo-previsto` (admin do
  tenant); painel `BoltenCostForecastPanel` na aba de recursos externos.
- **Pró-rata:** `custo mensal × dias ativos ÷ dias do mês`. O dia de início
  conta; o dia de término não. Dias no fuso da operação
  (`operationTimeZone`, o mesmo do ciclo de vida).
- **CRM (por usuário):** soma a `quantity` dos entitlements ativos, cada um em
  pró-rata. **Por projeto:** o cliente conta uma vez por ferramenta, mesmo com
  várias origens do entitlement; os dias são a união das vigências.
- **Margem estimada:** `receita prevista − custo Bolten previsto − outros
  custos conhecidos`. A receita é a `attributedMonthlyPrice` do entitlement
  (snapshot do contrato), em pró-rata. Receita não apurada não vira zero: a
  margem do cliente fica em branco. Receita zero dá margem negativa e
  percentual em branco (sem divisão por zero).
- **Fora desta etapa:** "outros custos conhecidos" entra como 0 (não há custo
  por cliente disponível sem risco de contar o Repasse duas vezes); taxa do
  Mercado Pago não é calculada; nada vira `Invoice` PAYABLE nem entra no lucro
  realizado.
- **Limitação (4B, superada no 4D.2 para a apuração):** a LeadForge ainda não registra a desativação real do
  projeto na Bolten. Enquanto houver vínculo, o projeto conta como ativo —
  a estimativa tende a superestimar o custo de quem foi desativado.
- **Vigência:** o custo usa o `ExternalAddon.costAmount` ATUAL (previsto ao
  vivo, não congelado). O congelamento por competência é do 4D.2.

## Ações manuais no projeto (PR 4B.1)

> **5B.1:** a fila destas ações converge para a fila genérica do Provider
> Framework por `BOLTEN_QUEUE` (`legacy` padrão → `shadow` → `framework`), com
> cópia idempotente, shadow, cutover e rollback — ver
> `docs/architecture/provedores.md`, "Convergência do Bolten". Enquanto o modo
> for `legacy`, tudo abaixo vale como está.

A Bolten não tem API para ativar ou desativar projeto. A LeadForge **não
executa nada**: registra o que o operador precisa fazer na Área do Parceiro
(`BoltenProjectAction`) e, a partir do 4B.2, quando ele fez. Nenhum
POST/PATCH/DELETE à Bolten nasce daqui — o módulo `Back_end/src/lib/bolten-acoes` nem
importa o adapter.

### Modelo

`BoltenProjectAction`: `action` (`DEACTIVATE_PROJECT`/`REACTIVATE_PROJECT`),
`status` (`PENDING`/`APPLIED`/`CANCELLED`), `sequence`, `requestedAt`, `reason`
(estado do ciclo que pediu), `appliedAt`/`confirmedAt`/`confirmedById`
(confirmação, 4B.2), `cancelledAt`/`cancelReason`, `note`, mais `clientId`,
`dealId`, `integrationId` e `externalProjectId`.

- **Sem `FAILED`**: o sistema não executa, então não há falha dele. "Ainda não
  fiz" é `PENDING`; "já fiz" será `APPLIED` com `appliedAt` retroativo.
- **Cancelamento só sistêmico** (`SYSTEM_STALE`, `LINK_REMOVED`,
  `PROJECT_CHANGED`). Não há cancelamento manual.
- **`unique(tenantId, dedupKey)`**, com `dedupKey = "<clientId>:<sequence>"`.
- **No máximo uma `PENDING` por cliente** (índice único parcial em
  `tenantId, space, clientId`). Por cliente, e não por integração:
  `ClientIntegration` é uma linha por cliente+plataforma, reaproveitada ao
  trocar de projeto, então integração e cliente são 1:1 — e é o cliente que o
  ciclo de vida governa. O **projeto** é identificado por `externalProjectId`
  (snapshot gravado no pedido); o id da integração não muda quando o projeto
  muda.
- **No máximo uma `PENDING` por projeto** (índice único parcial em
  `tenantId, space, externalProjectId`). A ação é executada no projeto, e um
  projeto pode mudar de cliente: sem este índice, A poderia ter um DEACTIVATE
  pendente de P1 ao mesmo tempo que B, novo dono de P1, tivesse outra ação
  pendente do mesmo P1. `externalProjectId` é `NOT NULL` e a tabela não tem soft
  delete, então nenhuma linha escapa do índice. Por tenant + espaço: o mesmo
  project_id em outro tenant ou espaço não colide.

### Invariante

    desejado ≠ aplicado  ⇔  existe exatamente UMA ação PENDING, a que leva o
                             projeto ao estado desejado

**Em condições normais** ela vale ao fim de toda reconciliação: estado do ciclo
e fila são gravados na mesma transação. **Se a sync falhar por erro interno**, a
garantia deixa de ser imediata e passa a ser eventual:

1. o ciclo de vida conclui sem a fila (pagamento, cobrança, suspensão e e-mail
   não são derrubados — ver "Savepoint" abaixo);
2. a falha fica registrada em `TechnicalLogEvent` (nunca é engolida);
3. a próxima reconciliação tenta de novo — a fila é refeita a partir dos fatos,
   não depende de "pegar" a transição;
4. depois da recuperação a invariante volta a valer, com exatamente uma
   `PENDING`.

O que não acontece é a divergência ficar sem ação indefinidamente.

- **Desejado** (`desiredExternalState`): SUSPENSO e CANCELADO → desligado; todo
  estado com acesso → ligado; fora do ciclo → sem opinião.
- **Aplicado** (`appliedExternalState`): a última ação `APPLIED` **do projeto
  vinculado agora** (por `externalProjectId`, no tenant + espaço). Um projeto
  que muda de cliente leva o próprio histórico; um projeto novo recomeça da
  premissa.
- A decisão (`decideBoltenAction`, pura) cancela a pendência que ficou velha e
  abre a que falta. Não cria a ação contrária "por reflexo": só nasce ação se
  ainda houver divergência.

| Situação | Resultado |
| --- | --- |
| DEACTIVATE pendente, cliente paga antes | cancela (`SYSTEM_STALE`); **não** cria REACTIVATE |
| DEACTIVATE aplicado, cliente paga | REACTIVATE pendente |
| REACTIVATE pendente, volta a inadimplir | cancela; **não** cria DEACTIVATE (já está desligado) |
| Pendência necessária some (cancelada por fora) | recriada no reconcile seguinte |
| Vínculo removido | cancela (`LINK_REMOVED`); religar o mesmo projeto reabre |
| Projeto trocado | cancela (`PROJECT_CHANGED`) e abre a do novo, se preciso |
| Projeto religado a OUTRO cliente antes de o antigo ser reconciliado | o novo dono cancela a pendência do antigo e só então abre a dele — nunca duas `PENDING` do mesmo projeto |
| Cliente sai do ciclo | cancela (`SYSTEM_STALE`) |

### Estado inicial (premissa) e trava de implantação

Não dá para ler na Bolten se um projeto está ativo: a API de projetos devolve
só id, nome e data de criação. Para projeto **sem nenhuma ação confirmada**, a
premissa é **ligado** (`BASELINE_EXTERNAL_STATE = "ON"`). É a que não gera
pedido destrutivo errado: o pior caso é pedir a desativação de um projeto que o
operador já desativou à mão, resolvido com uma confirmação retroativa. A
premissa inversa pediria a reativação de todo cliente ativo no primeiro dia.

Como é premissa, a criação automática fica atrás de
`BOLTEN_PROJECT_ACTIONS_ENABLED` (default **desligada**; só `"true"` liga).
Desligada, o ciclo se comporta como antes do 4B: só o evento
`lifecycle.bolten_action_required` na trilha, nenhuma linha na tabela.

**Antes de ligar em produção**, o admin abre
`GET /api/painel/bolten-acoes/previsao` (somente leitura): quantos clientes
vinculados estão suspensos/cancelados, quantos `DEACTIVATE` a primeira rodada
criaria e quais clientes/projetos.

A prévia calcula o estado de cada cliente pelos **fatos** — teste, faturas,
contratos e cadastro —, com a mesma função do reconcile (`loadLifecycleFacts` →
`computeCustomerLifecycleState`), e monta o plano com a mesma leitura da sync
(`planBoltenAction`). **A etapa do negócio no CRM não decide nada**: é só a
projeção do que a última rodada aplicou. Negócio ainda em "Suspenso" cujo
cliente já pagou não gera pedido de desativação; negócio ainda em "Ativo" cuja
fatura venceu além do prazo gera. A resposta traz os dois (`lifecycleState`, o
que decide, e `stageState`, a etapa) para a diferença ficar visível.

É estritamente somente leitura: só `SELECT`. Não move negócio, não cria fatura,
não enfileira e-mail, não altera `billingBlocked`, não grava ação, não toma lock
e não chama a Bolten.

### Integração com o ciclo de vida

`syncBoltenAction` roda **dentro da transação** de `reconcileDealLifecycle`, em
**todo** reconcile (não só na mudança de estado) — cobre vínculo criado depois
da suspensão, ação ausente e ação velha.

- **Locks, nesta ordem:** o do Deal (`acquireStageTransitionLock`, já tomado),
  o do cliente (`acquireBoltenClientLock`) e o do projeto
  (`acquireBoltenProjectLock`). O do Deal não basta: um cliente pode ter dois
  negócios no ciclo, e a fila é do cliente. O do projeto serializa dois clientes
  decidindo sobre o mesmo projeto; como o vínculo pode mudar enquanto se espera,
  ele é relido depois do lock. A confirmação (4B.2) tem de tomar os três na
  mesma ordem.
- **Projeto que muda de cliente:** o plano do novo dono inclui as pendências que
  OUTRO cliente deixou para aquele projeto. Elas são canceladas sempre — haja ou
  não ação nova a abrir — e antes da criação: com motivo `LINK_REMOVED` se o
  dono anterior ficou sem projeto, `PROJECT_CHANGED` se passou a apontar para
  outro; o evento vai para a trilha do negócio do dono anterior. Assim ninguém
  confirma, no 4B.2, a desativação de um projeto que hoje é de um cliente ativo.
- **Conflito de unicidade não é engolido:** a ação é gravada com `create` puro
  (sem `ON CONFLICT`). Sob os três locks e com o que estava velho já cancelado,
  o banco não tem por que recusar; se recusar, há um escritor fora deste fluxo e
  o erro sobe para o savepoint.
- **Savepoint:** a fila é secundária ao ciclo. Se a sync falhar, só o que ELA
  escreveu volta atrás (`ROLLBACK TO SAVEPOINT`); pagamento, cobrança, suspensão
  e e-mail seguem.
- **Observabilidade da falha:** o erro capturado no savepoint é registrado por
  `logWarn` — `TechnicalLogEvent` com `scope = "ciclo-vida"`,
  `action = "bolten-action-sync"`, `tenantId`, `space`, `errorName`, stack
  sanitizada e `metadata.dealId`. Sem e-mail, sem id de projeto, sem payload. O
  registro está no `finally` da transação: sai mesmo que o ciclo venha a falhar
  depois por outro motivo. A varredura de fim de rodada também registra a
  própria falha (`action = "bolten-actions-sweep"`) e a soma em `errors` do
  resultado do cron.
- **Trilha:** `lifecycle.bolten_action_required` ao abrir e
  `lifecycle.bolten_action_cancelled` ao cancelar — um evento por ação, nunca
  por reconcile.
- **Varredura:** ao fim de cada rodada do ciclo, pendências de clientes que
  saíram do ciclo (negócio excluído) são canceladas — sem isso ficariam presas,
  porque ninguém mais reconcilia esses clientes.

### Para o custo real (4D.2)

`listBoltenOffPeriods(scope)` devolve os períodos em que o projeto do cliente
esteve desligado: `DEACTIVATE.appliedAt` abre, o `REACTIVATE.appliedAt` seguinte
do mesmo projeto fecha (`offUntil` nulo = segue desligado). O 4D.1 **não** foi
alterado e continua tratando projeto vinculado como ativo.

## Confirmação manual das ações (PR 4B.2)

Tela **Configurações → Precifica → Custos externos → "Ações Bolten"**
(`BoltenActionsPanel`): pendentes e histórico paginados (20 por página), em
cards. O único botão é **"Confirmar que executei na Bolten"** — a LeadForge não
executa nada na Bolten e não há cancelamento manual (cancelar é sempre da
sync). "Já executei antes" = confirmar com `appliedAt` retroativo.

- **Rotas (admin; tenant e espaço da sessão, nunca do corpo):**
  `GET /api/painel/bolten-acoes?view=pending|history&page=N` e
  `POST /api/painel/bolten-acoes/[id]/confirmar` com `{ appliedAt?, note? }`
  (`.strict()`: qualquer outro campo é 400).
- **Confirmação** (`operacao.ts`): locks Deal → cliente → projeto (os da sync);
  relê a ação, o vínculo e os fatos do ciclo (`loadLifecycleFacts`) e repete a
  decisão de `status.ts`. Ainda necessária → `APPLIED` com `appliedAt`,
  `confirmedAt = agora`, `confirmedById`, `note`. Velha (ciclo mudou, vínculo
  removido, projeto trocado) → a própria `syncBoltenAction` cancela na mesma
  transação e a rota responde **409**; nunca vira `APPLIED`.
- **Idempotente:** ação já `APPLIED` devolve o estado atual (`alreadyApplied`)
  sem novo evento nem auditoria; duas confirmações simultâneas aplicam uma vez.
- **`appliedAt`:** nunca futuro (folga de 2 min de relógio; grava no máximo
  "agora"), não anterior a 2020 e não anterior ao `appliedAt` da última ação
  confirmada do mesmo projeto — assim `listBoltenOffPeriods` (4D.2) nunca vê a
  linha do tempo embaralhada.
- **Trava desligada** (`BOLTEN_PROJECT_ACTIONS_ENABLED`): a tela mostra o aviso
  "ainda estão em modo de prévia" e a prévia do rollout; confirmar responde 409.
- **Auditoria:** `UserActivityEvent` tipo `BOLTEN_ACTION_CONFIRMED` (módulo
  `configuracoes`) com ação, status, `appliedAt` e `clientId` — nunca a `note`.
  Na trilha do negócio, um `lifecycle.bolten_action_applied` por confirmação.
- **Ainda manual:** ligar a trava em produção, conferir a prévia e confirmar a
  primeira rodada. Nenhuma chamada à Bolten.


## Apuração mensal e conciliação do custo Bolten (PR 4D.2)

O 4D.1 mostra o previsto do mês corrente ao vivo. O 4D.2 grava o histórico por
competência, desconta os períodos em que o projeto esteve desligado e concilia
com o custo REAL — que é a conta a pagar da Bolten, não a apuração.

**Regra de ouro:** `ExternalAddonCostAccrual` é analítico. Não é Invoice, não é
PAYABLE e não entra no lucro. O custo real entra no lucro uma única vez, pela
Invoice PAYABLE **paga** da competência (`getRealizedProfit` só soma PAYABLE
pago, por vencimento).

**Model** (`ExternalAddonCostAccrual`): uma linha por competência ("YYYY-MM",
fuso da operação) × cliente × add-on, única no banco. Guarda dias ativos, dias
OFF, usuários-dia, o **custo unitário congelado** (`unitCostSnapshot`), o
previsto, `linkEstimated`, e — só na conciliação — o real rateado, a conta
(`realPayableInvoiceId`) e `reconciledAt`. `lockedAt` é gravado no
**fechamento**: dali em diante nada do previsto muda, mesmo que o
`ExternalAddon`, um entitlement ou o vínculo mudem depois.

**Dias ativos** = vigência do entitlement ∩ períodos REALMENTE vinculados ∖
projeto desligado (o OFF vale para o projeto dele: desligar o A não desliga o B
após uma troca). Os períodos OFF vêm das ações confirmadas (`BoltenProjectAction`
APPLIED, via `listBoltenOffPeriods`): o dia do `DEACTIVATE.appliedAt` já é OFF; o
do `REACTIVATE.appliedAt` volta a contar. CRM soma a quantidade por dia;
ferramentas por projeto contam uma vez por cliente (combo + avulso não
duplicam).

**Ciclo da competência:**

- **EM ANDAMENTO** — sem fechamento; cálculo ao vivo, nada gravado, pode mudar.
- **FECHADO** — o fechamento mensal gravou as linhas com `lockedAt`: previsto,
  custo unitário, dias ativos/OFF e usuários-dia ficam **congelados**. Fechar
  de novo é idempotente e não recalcula; só mantém a conta a pagar.
- **CONCILIADO** — o real foi informado e rateado. O previsto continua
  idêntico; a conciliação só acrescenta `realAmount`, `realPayableInvoiceId` e
  `reconciledAt`.

Só se fecha mês encerrado (o corrente é ao vivo). Não existe reabertura.

**Histórico de vínculo.** `ClientIntegration` é uma linha por cliente e é
reaproveitada ao desvincular/revincular e ao trocar de projeto, então não
preserva períodos. A tabela append-only `ClientIntegrationLinkEvent` (LINKED /
UNLINKED, gravada junto da mudança em `integracoes/bolten-link`) é a fonte; a
troca de projeto vira UNLINKED(antigo)+LINKED(novo). Antes dela não há evento e
nada é inventado: sem eventos usa-se a linha de `ClientIntegration` e o mês é
marcado `linkEstimated` ("vínculo estimado" na tela).

**Fechamento** (`POST /api/cron/bolten-apuracao`, dia 1º, `x-cron-secret`):
fecha o mês civil anterior em cada espaço, sob lock por competência. Também há
"Fechar apuração" no painel.

**Conta real.** O fechamento garante UMA Invoice PAYABLE por competência,
ligada à ferramenta **"Repasse Bolten"** (reaproveitada se existir; senão criada
INATIVA e sem custo), com o previsto como valor PROVISÓRIO e vencimento no dia
10 do mês seguinte. **Não é recorrente**: uma série PAYABLE sem cliente entraria
no custo/hora do Precifica e seria clonada pelo motor genérico. O módulo
Ferramentas não gera série para essa ferramenta. O admin ajusta o valor ao que a
Bolten cobrou e marca como paga no Financeiro.

**Conciliação** (`POST …/custo-bolten/apuracao`, `{ action: "reconcile" }`,
admin): exige a conta PAGA; usa `paidAmount ?? amount`; rateia pelo previsto de
cada linha em centavos inteiros pelo método dos maiores restos (empate pela
chave, determinístico; previsto zero divide por igual), de modo que a soma bate
exatamente com o total; grava `realAmount` e trava. Idempotente. A conta
conciliada não aceita mais mudança de valor, status ou vencimento nem exclusão.

**Painel** (Configurações → Precifica → Custos externos): seletor de
competência, previsto × real × diferença (R$ e %), status e as linhas com dias
ativos/OFF, custo unitário congelado, previsto e real rateado. Real não
conciliado aparece como "Não conciliado", nunca zero. Margem completa é do 4D.3.

**Pendências/limites:** o histórico de vínculo só existe de agora em diante; o
que veio antes é estimado pela linha de `ClientIntegration` (um desvínculo
seguido de novo vínculo ANTES do histórico não é recuperável e conta como
vinculado, marcado estimado). Competência fechada/conciliada só muda por
processo explícito de reabertura (não existe ainda).

## Margem por cliente e plano (PR 4D.3)

Painel "Margem por cliente" (Precifica → Add-ons externos), somente leitura:
`GET /api/painel/precifica/external-addons/custo-bolten/margem` (admin do
tenant; tenant e espaço da sessão). Código: `bolten-margin.ts` (puro) e
`bolten-margin-repository.ts`. Sem tabela nova, sem chamada à Bolten, sem
recalcular o custo do 4D.2.

**Receita.** `Invoice` RECEIVABLE com cliente, do tenant+espaço, não excluída
e não CANCELLED, na competência pelo mês do `dueDate` (UTC) — a mesma regra do
Financeiro (`stats.ts`). Prevista = `amount`; realizada = `paidValueOf`
(PAID = `paidAmount ?? amount`; parcial = o que entrou). Nunca
`Deal.estimatedValue`, preço do catálogo ou `attributedMonthlyPrice`. Sem
fatura na competência = "Receita não apurada" (≠ receita 0).

**Fórmulas.**

- estimada = receita prevista − Bolten previsto (`forecastAmount`) − outros
  previstos (`amount`);
- realizada = receita realizada − Bolten real (`realAmount`) − outros pagos
  (`paidValueOf`) — **só** com a competência CONCILIADA; antes, `null`
  ("Não conciliado"). A estimativa nunca é chamada de margem real;
- percentual = margem ÷ receita da mesma base; receita 0 → sem percentual.

**Custo Bolten.** Só `ExternalAddonCostAccrual` via `getCompetenceReport`
(EM ANDAMENTO = ao vivo; FECHADO = previsto congelado; CONCILIADO = real).

**Outros custos (auditoria dos PAYABLE).** Entra apenas PAYABLE com `clientId`
explícito (o mesmo vínculo que o Financeiro usa para tirar a despesa do custo
operacional: ferramenta "repassada a um cliente"), não cancelado, não
excluído, sem `userSpaceRoleId` (folha) e não confidencial. Ficam fora, sem
rateio: aluguel, ferramentas gerais, folha, custos corporativos (todos sem
`clientId`) e o "Repasse Bolten" (já no custo Bolten). Sem vínculo confiável =
0. Nenhuma heurística por descrição. Limite conhecido: um PAYABLE com
`clientId` lançado à mão entra como custo do cliente — o vínculo é a única
evidência.

**Plano.** Identificador congelado, na ordem: itens (`service`/`combo`) do
snapshot da versão aceita (`ProposalVersion` em `Proposal.acceptedVersion`, ou
`Proposal.items`) da proposta da fatura (`proposalId`, ou `Contract.proposalId`
via `contractId`); senão `ContractedService` (nome congelado na contratação).
Nunca o nome atual do catálogo. Sem origem = "Plano não identificado"; faturas
de planos diferentes no mês = "Mais de um plano". O custo Bolten é por cliente
(não por plano), então a margem é por cliente e o plano é atributo dele.

**Riscos para o 4D.4.** Competência da receita pelo `dueDate`, não por
regime de competência do serviço; entrada/avulsa e mensalidade na mesma
competência contam juntas; cliente com vários planos no mês não tem a margem
repartida por plano; custo Bolten de cliente sem fatura aparece como perda;
sem taxa de gateway (Mercado Pago) e sem reabertura.

## Fora deste PR (fases seguintes, separadas)

1. ~~Confirmação das ações manuais pelo operador (`APPLIED`, com a data em que
   foi feito) e a tela "Ações Bolten pendentes"~~ — feito no PR 4B.2. O estado de licença
   (PR 4A) e a fila (PR 4B.1) já existem.
2. Reconciliação somente leitura (projetos e módulos × vínculos ×
   entitlements).
3. CRM espelho (Contacts/Opportunities), só se aprovado e depois do teste
   real, com idempotência e o resultado incerto tratado como na Postiz.
4. Upgrade/downgrade de contrato (não existe aditivo).

Bloqueio de cliente, plano, usuários e ferramentas **via API** só quando a
Bolten publicar esses endpoints.
