# Provider Framework (PR 5A)

Como a LeadForge revende software de terceiros (white-label) **sem** criar um
fluxo comercial, de cobrança, de ciclo de vida ou de checkout por fornecedor.

Código: `src/lib/provedores/`. Telas: Configurações → **Provedores**. Rotas:
`api/painel/provedores/*` (admin) e `api/cron/provedores-operacoes`.

## O que o framework NÃO faz

- Não decide acesso, preço, trial, cobrança nem checkout. Isso é do ciclo de
  vida, do `SitePackage` e do fluxo self-service (4E), exatamente como antes.
- Não é autoridade de nada: o provider é **efeito colateral** do ciclo de vida.
  Erro, atraso ou queda de um provider nunca altera `Invoice`, `Payment`,
  estado do ciclo, recorrência 4C, e-mail nem entitlement.
- Não substitui o Bolten. O Bolten é registrado como provider **legado**
  (`legacyQueue`) e continua na `BoltenProjectAction`, nas ações manuais 4B,
  nos períodos desligados e no custo 4D. A convergência é o 5B.1.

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
`all` e `*` não ligam nada. `BOLTEN` é ignorado enquanto tiver fila própria.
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

`src/content/produtos.ts` (configuração em código, sem CMS) → `/produtos/<slug>`
e seção na home. Preço, período, trial, CTA e checkout vêm do `SitePackage`
(4E). Nenhum texto pode citar um fornecedor (`validateProdutos` + teste).
`featureKey` de provider novo é **neutra**; `bolten.*` é histórico imutável.

## Checklist para integrar um provider novo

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

## Fica para o 5B

Convergência do Bolten (5B.1); custo/apuração por provider e do teste (5B.2);
primeiro adapter real (5B.3); `SYNC` de quantidades/ferramentas (5B.4); primeiro
webhook de provider (5B.5); Postiz respeitar `SUSPENDED` (5B.6).
