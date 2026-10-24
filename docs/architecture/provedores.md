# Provider Framework (PR 5A)

Como a LeadForge revende software de terceiros (white-label) **sem** criar um
fluxo comercial, de cobrança, de ciclo de vida ou de checkout por fornecedor.

Código: `Back_end/src/lib/provedores/`. Telas: Configurações → **Provedores**. Rotas:
`api/painel/provedores/*` (admin) e `api/cron/provedores-operacoes`.

## O que o framework NÃO faz

- Não decide acesso, preço, trial, cobrança nem checkout. Isso é do ciclo de
  vida, do `SitePackage` e do fluxo self-service (4E), exatamente como antes.
- Não é autoridade de nada: o provider é **efeito colateral** do ciclo de vida.
  Erro, atraso ou queda de um provider nunca altera `Invoice`, `Payment`,
  estado do ciclo, recorrência 4C, e-mail nem entitlement.
- Não substitui o Bolten por conta própria. O Bolten tem fila própria
  (`legacyQueue`, `BoltenProjectAction`) e só passa para a fila genérica no
  cutover explícito (`BOLTEN_QUEUE=framework`, ver "Convergência do Bolten").

## Fontes da verdade

| Pergunta | Fonte |
| --- | --- |
| O cliente contratou? | `ClientFeatureEntitlement` (contrato assinado **ou** `SITE_PACKAGE`) |
| O acesso está liberado agora? | ciclo de vida (`computeCustomerLifecycleState` sobre os **fatos**) |
| O provider está ligado/desligado? | `ProviderOperation` aplicada (última do vínculo) |
| Qual conta é do cliente no provider? | `ClientIntegration` (+ `ClientIntegrationLinkEvent`) |
| Que recurso/fornecedor/custo? | `ExternalAddon` (`provider`, `featureKey`, custo) |

A etapa do negócio no CRM é só projeção e **nunca** é lida para decidir.

## Registry (`registry.ts`)

Um provider = uma `ProviderDefinition` em código, chave = valor de
`IntegrationPlatform`. Declara, **por capability**, quem executa:

| Capability | Significado | Execução |
| --- | --- | --- |
| `PROVISION` | cria a conta/projeto do cliente | `API` ou `MANUAL` |
| `SUSPEND` / `REACTIVATE` | desliga / religa | `API` ou `MANUAL` |
| `CANCEL` | encerra | `API` ou `MANUAL` |
| `READ_STATUS` | lê o estado (resolve resultado incerto) | só `API` |

O modo `API` / `MANUAL` / `HYBRID` é **derivado** (`deriveProviderMode`), nunca
gravado. Capability ausente = não suportada: nenhuma operação nasce e nada
quebra. `createProviderRegistry` valida: capability `API` ⇔ método no adapter;
`MANUAL` exige `manualInstructions`; `cancelFallback: "SUSPEND"` exige
`SUSPEND`. Provider **não registrado** continua válido como `ExternalAddon` de
custo, sem operação externa. Fora do registry e dos adapters não existe
`if (provider === "X")`.

## Adapter (`adapter.ts`, `errors.ts`, `http.ts`)

Todo método é opcional (`provision`, `suspend`, `reactivate`, `cancel`,
`readStatus`) e recebe `{ idempotencyKey, requestId }` — a chave é o
`ProviderOperation.id`, estável entre tentativas. O adapter **nunca** recebe
tenant nem espaço e **nunca** conhece preço, trial ou estado do ciclo.

`providerFetch` (HTTP seguro): HTTPS; **host fixo no código do adapter**;
`redirect: "error"`; timeout de 10 s; path validado antes de montar a URL; o
erro é só um código (`ProviderError`), sem corpo, header ou token. Numa
**escrita**, 5xx / timeout / rede / resposta ilegível = `OUTCOME_UNKNOWN`.

## Estado desejado × aplicado (`status.ts`, função pura)

| Estado do ciclo | Desejado |
| --- | --- |
| fora do ciclo | sem opinião (cancela pendências) |
| `TRIAL`, `ACTIVE`, `GRACE_PERIOD` | ligado |
| `AWAITING_PAYMENT`, `READ_ONLY` | **mantém como está** (não cria conta nova, não religa) |
| `SUSPENDED` | desligado |
| `CANCELLED` | `CANCEL`; sem a capability, **fallback `SUSPEND`** |

`PROVISION` só nasce para provider **"querido"**: entitlement ativo **ou**
add-on em `Deal.metadata.purchase.addons` (cobre o teste grátis). Pendência
velha é cancelada pelo sistema; a operação contrária **não** nasce por reflexo.

## Fila: `ProviderOperation`

Uma migration aditiva (`20261019100000_provider_operation`). Invariantes no
banco (índices únicos parciais): no máximo **uma `PENDING` por cliente +
provider** e **uma por conta** (`externalRef`); `dedupKey` único por tenant.
Status: `PENDING` / `APPLIED` / `CANCELLED` (sem `FAILED`: falha de API é
`PENDING` com tentativas, e depois **escalada** ao operador).

**Locks** (advisory, de transação), sempre nesta ordem: cliente+provider →
conta (`externalRef`), relendo o vínculo depois do lock. Operação com **lease**
(em execução) ou com **resultado incerto** nunca é cancelada em silêncio.

## Quem escreve na fila

1. **Planner** (`sync.ts`) — chamado **depois do commit** de
   `reconcileDealLifecycle` (e pelo cron `ciclo-vida`), nunca dentro do lock do
   Deal. Uma transação por provider; relê os fatos com `loadLifecycleFacts` sob
   lock. Falha vira log técnico e a próxima rodada refaz.
2. **Executor** (`executor.ts`, cron `provedores-operacoes`, a cada 5 min).
   Claim por CAS com lease (e revalidação sob lock) → **chamada externa fora de
   transação** → resultado por CAS. Retry com `Retry-After` ou o backoff
   existente (teto 1 h), no máximo 5 tentativas; depois, ou em erro que repetir
   não resolve, **escala para o operador**. Orçamento de 45 s; 3 falhas seguidas
   de um provider param **só esse** provider na rodada.
   - **Resultado incerto nunca é repetido às cegas.** `READ_STATUS` prova se
     aplicou; sem prova, vai para o operador.
   - **Lease vencido** (processo morreu durante a chamada) vira resultado
     incerto: a chamada pode ter ocorrido.
3. **Operador** (`operacao.ts`, admin): confirmar (releitura + decisão sob
   locks; velha → 409), `PROVISION` manual (informa o `externalRef`, validado
   pelo `pattern` do registry, único; cria/revive o `ClientIntegration` e o
   `LINKED` na **mesma transação**) e resolver resultado incerto
   (`APPLIED` / `NOT_APPLIED`, nunca um status arbitrário).

## Rollout

`PROVIDER_OPERATIONS_ENABLED` = **lista explícita** de plataformas. Vazia =
planner, varredura, executor e confirmação não leem nem gravam nada. `true`,
`all` e `*` não ligam nada. `BOLTEN` só conta com `BOLTEN_QUEUE=framework`.
Antes de incluir uma plataforma, conferir
`GET /api/painel/provedores/previsao` (admin, só leitura, zero escrita).
Rollback: tirar a plataforma da lista (as operações ficam como histórico).

## Segurança (resumo do que está travado por teste)

- Tenant e espaço sempre da sessão/escopo do servidor; nenhum provider, corpo
  ou query escolhe escopo. IDOR → 404.
- Corpo `.strict()`; `status`, `kind`, `platform`, `clientId` nunca entram.
- SSRF: host constante no adapter; nada vem de banco ou tela.
- Segredo: só variável de ambiente por provider; nunca em `ExternalAddon`,
  `ClientIntegration.config`, tela, log ou auditoria. A auditoria não leva a
  `note` nem o id da conta.
- Webhook de provider: **não existe rota genérica**. Se um provider tiver
  webhook, a rota é dele (`api/webhooks/<provider>`), com assinatura sobre o
  corpo cru, `timingSafeEqual`, janela de tempo e id de evento (replay); ele só
  registra o estado observado e nunca muda o ciclo.
- A rota genérica de integrações usa **allowlist** (5A.0): só as plataformas da
  ficha genérica são removíveis por ela.

## Produto comercial

`WebSite/src/content/produtos.ts` (configuração em código, sem CMS) → `/produtos/<slug>`
e seção na home. Preço, período, trial, CTA e checkout vêm do `SitePackage`
(4E). Nenhum texto pode citar um fornecedor (`validateProdutos` + teste).
`featureKey` de provider novo é **neutra**; `bolten.*` é histórico imutável.

## Checklist para integrar um provider novo

Resumo abaixo; o template completo (API, sandbox, idempotência, webhook,
custo, trial, segredos, smoke test) é `docs/architecture/provedores-onboarding.md`.

1. **Adapter** — migration (valor em `IntegrationPlatform` + índice único
   parcial do `externalId`), variáveis de ambiente no `env.example`, adapter com
   `providerFetch` (host fixo) e testes de contrato com fetch fake; um script de
   leitura (nunca escrita) para o teste real.
2. **Configuração** — `ProviderDefinition` no registry (capabilities API/manual,
   `manualInstructions`, `externalRef.pattern`, `featureKeys`).
3. **Mapeamento** — `ExternalAddon` (inativo) com `featureKey` neutra, custo e
   modo de cobrança; combo com o add-on **incluído**.
4. **Página comercial** — entrada em `content/produtos.ts`.
5. **SitePackage** — pela tela comercial (preço, CTA, trial, placements).
6. **Testes e rollout** — jornada com fixture, prévia, depois a plataforma em
   `PROVIDER_OPERATIONS_ENABLED`.

## 5B — convergência do Bolten, custo por provider e Postiz

### Convergência do Bolten (5B.1)

`BOLTEN_QUEUE` (declarada no registry, `legacyQueue.env`; ver
`legacy-queue.ts`) escolhe quem manda:

| Modo | Fila que manda | O framework | Tela |
| --- | --- | --- | --- |
| `legacy` (padrão) | `BoltenProjectAction` | ignora o Bolten | Ações Bolten |
| `shadow` | `BoltenProjectAction` | só **decide e compara** (nada gravado) | Ações Bolten |
| `framework` | `ProviderOperation` | planner + confirmação | Provedores (a antiga vira histórico) |

Valor inválido = `legacy` + aviso. `framework` **só** vale com `BOLTEN` também
em `PROVIDER_OPERATIONS_ENABLED`; sem isso = `legacy` + aviso (nunca meio
cutover). A tabela antiga **nunca** é apagada nem alterada pela convergência.

**Cópia** (`bolten-copia.ts`): DEACTIVATE_PROJECT → SUSPEND, REACTIVATE_PROJECT
→ REACTIVATE, PROJECT_CHANGED → BINDING_CHANGED, `executionMode` MANUAL,
`dedupKey` `BOLTEN:<cliente>:<sequence>` — o mesmo formato do planner, então a
sequence segue contínua. Idempotente; acompanha a legada só para a frente;
chave de outra ação, cópia resolvida diferente ou pendência ocupada viram
**conflito no relatório** (nada é sobrescrito, nenhum erro de unicidade é
engolido). Locks: fila legada → cliente+provider.

**Dias OFF**: `listProviderOffPeriods` lê a **união** das duas filas,
deduplicada por cliente + sequence (`off-periods.ts`) — em qualquer modo e
depois de rollback. O golden prova o mesmo centavo com as ações na legada, nas
duas e só na genérica.

**Shadow** (`bolten-shadow.ts`): para cada cliente reconciliado, a decisão da
legada × a decisão do planner genérico sobre o MESMO estado. `MATCH`;
`KNOWN_KEEP_OFF` = divergência **aprovada** (decisão 1: em AWAITING_PAYMENT /
READ_ONLY com o projeto OFF, a legada religa e o framework mantém OFF até o
pagamento); `UNEXPLAINED` = qualquer outra (log técnico WARN). `copyLag` só
avisa que falta rodar a cópia.

**Cutover** (`framework`): o ciclo não chama mais `syncBoltenAction` nem grava o
evento antigo; antes de decidir, o planner copia a fila legada do cliente
(idempotente); a confirmação antiga responde **409**; a tela antiga mostra o
aviso de histórico; o Bolten aparece em Provedores como provider do framework.

**Rollback** (voltar a `legacy`): a fila legada passa a ler as duas filas para
"última ação aplicada do projeto", "linha do tempo do `appliedAt`" e "próxima
sequence" (`bolten-acoes/repository.ts`) — sabe o que o framework aplicou e não
reutiliza sequence; a pendência que o framework deixou aberta é **cancelada
pelo sistema** (SYSTEM_STALE, nota de rollback). Sem operação nativa o
resultado é idêntico ao de antes.

Procedimento (operador; nada disso roda sozinho):

1. `npx tsx scripts/provedores-bolten.ts copia --tenant=… --space=… --confirm-database=…`
   (dry-run) → `--apply`;
2. `… paridade` — faltando, divergentes, nativas e dias OFF divergentes = 0;
3. `BOLTEN_QUEUE=shadow` por alguns ciclos; `… shadow` — **`UNEXPLAINED` = 0**
   (se houver, PARAR);
4. `BOLTEN` em `PROVIDER_OPERATIONS_ENABLED` + `BOLTEN_QUEUE=framework`;
   `… copia --apply` de novo (última cópia, idempotente).

Rollback: `BOLTEN_QUEUE=legacy`. Nada é apagado; a `ProviderOperation` fica
como histórico e a cópia seguinte não colide.

### Custo por provider (5B.2)

Perfil no registry (`ProviderDefinition.cost`): `offDaysBillable` e
`realCost` — `COMPETENCE_PAYABLE` (a apuração lança UMA conta a pagar por
provider/competência: Bolten, "Repasse Bolten") ou `SUBSCRIPTION` (a conta já
existe no Financeiro; a apuração **nunca** lança outra e a conciliação aponta
para ela, que tem de ser da ferramenta do perfil, paga e não pode conciliar
outra competência). Provider sem perfil (ou fora do registry) = **"custo não
configurado"** — erro explícito, nunca custo zero.

| Provider | Dia OFF conta? | Custo real |
| --- | --- | --- |
| Bolten | não | `COMPETENCE_PAYABLE` "Repasse Bolten" |
| Postiz | sim | `SUBSCRIPTION` da ferramenta "Postiz" |

Motor puro (`provider-cost-accrual.ts`, `computeProviderAccruals`):
PER_UNIT_MONTHLY = Σ unidade × dia; PER_CLIENT_MONTHLY = dia ativo;
MONTHLY_FIXED_WITH_CAPACITY = só a capacidade **usada** vai ao cliente (unidade
= plano ÷ teto) e a **ociosa é overhead do provider**; MONTHLY_FIXED = 100%
overhead, nunca rateado. **Teste grátis entra no custo** (unidades do add-on
congelado em `purchase.addons` quando ainda não há entitlement) e é marcado:
`trialDays`/`trialAmount` na apuração ao vivo e, no fechamento, por linha na
trilha (`metadata.trial` do evento). `computeBoltenAccruals` é o motor com o
perfil do Bolten (golden: mesmo centavo).

Apuração (`bolten-cost-accrual-repository.ts`): fechamento, lock e conciliação
por tenant + espaço + competência + **provider**; migration aditiva
`20261020100000_external_addon_cost_accrual_provider` (`provider` nulável com
backfill `BOLTEN`, `capacityUnitsSnapshot`, índice competência/provider). A
capacidade ociosa entra no rateio do real como peso do provider (sem linha).
Fechada e conciliada continuam imutáveis. As telas e rotas do Bolten usam os
invólucros de sempre e leem só as linhas do Bolten; o cron mensal continua
fechando só o Bolten.

Previsão e capacidade (5B.2.4): fornecedor, `featureKeys`, fonte de consumo
(`usage`) e credencial (`credentialConfigured`) vêm do registry — sem
`if (provider === …)` em `capacity-metrics.ts` e na previsão ao vivo.

### Postiz (5B.6)

Registrado com SUSPEND/REACTIVATE **internos** (`postiz-interno.ts`: modo API,
adapter sem rede — o executor aplica sozinho), sem PROVISION (o grupo é
vinculado à mão) e sem CANCEL (cancelado cai em SUSPEND). `ClientIntegration`
não é tocado. Só age com `POSTIZ` em `PROVIDER_OPERATIONS_ENABLED`; lista vazia
= efeito zero.

Publicação (`social-publications/postiz-pausa.ts`): pausado = SUSPEND/CANCEL
pendente do cliente **ou** última operação aplicada da conta = SUSPEND/CANCEL.
O SQL do dispatcher exclui o pausado (o lote nunca é gasto com quem não pode
sair — sem fome); "Publicar agora" e "Tentar novamente" recusam (409) antes de
qualquer envio. READ_ONLY / AWAITING_PAYMENT mantêm como está. Reativado:
publicação que já tinha vencido há **mais de 24 h** na reativação vira FALHA
`POSTIZ_REVISAO_POS_PAUSA` e só sai pelo "Tentar novamente". A fila legada do
n8n não foi alterada.

### Ficou para depois

5B.1.4 (remover a escrita do Bolten legado), 5B.2.5 (margem por provider —
depende do 4D.4 na main), 5B.2.6, 5B.3.2 (primeiro adapter real), 5B.4.x
(`SYNC`), 5B.5.1 (webhook real). Novo provider: ver o template
`docs/architecture/provedores-onboarding.md`.
