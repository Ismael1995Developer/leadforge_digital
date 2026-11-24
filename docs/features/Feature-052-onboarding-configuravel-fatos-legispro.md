# Feature-052 — Onboarding configurável e fatos de uso do LegisPro

| Campo        | Valor |
| ------------ | ----- |
| Status       | Mesclada na main (#613 e #614, 2026-11-24); telas conferidas pelo dono; deploy e migrations na VPS por conta dele |
| Área         | Back_end + Front_End + database + legispro |
| Branch       | `feat/feature-052-onboarding-configuravel` (LeadForge) e `feat/feature-052-facts` (legispro) |
| Criado em    | 2026-11-24 |
| Responsável  | dono (pedido) / Claude (execução) |
| Relacionados | Feature-021.3 (onboarding derivado de fatos), 021.4 (risco), 044 (ponte de suporte), Features 053–057 (mesma evolução da Gestão SaaS) |

## 1. Objetivo

O cliente do LeadForge Flow e do LegisPro vê um checklist de primeiros passos
configurado pela LeadForge (por produto, plano e perfil). O checklist reconhece
o que já foi feito sem obrigar a repetir nada e pode ser retomado depois. O
administrador mede conclusão e abandono. De quebra, o uso do LegisPro passa a
ser conhecido pela LeadForge, o que hoje deixa o risco de cancelamento cego para
esse produto.

## 2. Escopo

- **Entra:** fatos de uso do LegisPro pela ponte; foto (snapshot) dos fatos na
  LeadForge; passos configuráveis; progresso e "continuar depois"; tela
  Experiência do Cliente › Onboarding; cartão no painel do LegisPro; nova aba
  **Experiência do Cliente** em `SaasTabs` (com Visão geral provisória).
- **Fica de fora:** passos manuais forjáveis pelo navegador (todo passo vem de
  um fato do servidor); IA generativa; vídeo/tutorial hospedado (só texto e
  link de ajuda); passos sobre canal de atendimento e atendimentos do Flow
  (o módulo não existe: `flow.whatsapp`/`flow.automacao` são "planned").

## 3. Fluxo atual

- Flow: `GET api/flow/onboarding` → `loadOnboarding` →
  `loadOnboardingFacts` conta `CrmContact`, `Deal`, `Task`, `SpaceFile` e
  membros no `SAAS_SPACE` (`Back_end/src/lib/saas-onboarding/checklist.ts:73`)
  → `buildChecklist` com 5 passos fixos (`:35`) → `FlowOnboarding.tsx` em
  `FlowHome.tsx:47`, some ao completar.
- LegisPro: não há onboarding. A LeadForge só envia dados pela ponte
  (`saas-legispro-bridge/sync.ts:27`, job `saas-legispro-sincronizar` a cada
  15 min); nada de uso volta.
- Risco: `saas-risk/repository.ts:42` lê `User.lastLoginAt` e contagens só do
  Flow.

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Regra de checklist | `buildChecklist`/`loadOnboardingFacts` | Estender: passos vêm da configuração; fatos viram catálogo fechado |
| Cliente HTTP da ponte | `saas-legispro-bridge/client.ts`, `platform-auth.ts` | Usar (mesmo segredo, slug `org-<id>`) |
| Job de sincronização | `saas-legispro-sincronizar` | Estender: depois do sync, buscar os fatos |
| Leitura do LegisPro na LeadForge | `api/platform/legispro/read-route.ts` (`withLegisproOrganization`) | Usar para a rota de onboarding do LegisPro |
| Risco | `scoreRisk`/`listOrganizationRisks` | Estender: ler fatos do LegisPro do snapshot |
| Ajuda | `SaasHelpArticle` | Usar como destino de "saiba mais" |
| Interface | `TabBar`, `PanelPage`, `DataTable`, `ProgressBar`, `Badge`, `panel/Modal`, `FlowStates` | Usar |

## 5. Arquitetura escolhida

- **legispro:** `GET /api/platform/tenants/[slug]/facts` (segredo da
  plataforma, `platform-secret.ts`). Devolve só números e datas: último login
  de membro, total de `Client`, `Process`, `DataImportBatch` concluídos,
  OAB configurada (`getDjenOabs`), perfil do titular e dados do escritório
  completos. Nenhum nome ou documento.
- **LeadForge, `lib/saas-onboarding/`:**
  - `facts.ts`: catálogo fechado `FACT_CATALOG` por produto (`flow.contact`,
    `flow.deal`, `flow.task`, `flow.file`, `flow.team`, `lp.profile`,
    `lp.office`, `lp.client`, `lp.process`, `lp.monitoring`). Cada fato
    tem rótulo e verificação pura.
  - `repository.ts`: passos, progresso, métricas.
  - `validation.ts`: Zod dos passos (href interno de lista permitida por
    produto; link externo só https de domínio permitido).
- **Tabelas novas** (não há equivalente; o checklist atual é constante no
  código):
  - `SaasProductUsageSnapshot` (organização × produto, `facts` Json,
    `capturedAt`).
  - `SaasOnboardingStep` (produto, `packages[]`, `roles[]`, ordem, título,
    texto, `href`, `helpArticleId?`, `factKey`, ativo, soft delete).
  - `SaasOnboardingProgress` (organização × passo: `firstDoneAt`,
    `snoozedUntil`).
- **Nest:** `api/painel/saas/onboarding` (Master) para passos e métricas.
  **Next:** `api/flow/onboarding` (estendida) e
  `api/platform/legispro/onboarding` (nova, leitura).
- **Alternativas descartadas:** checklist só no LegisPro (duplicaria a regra);
  marcar passo pelo navegador (forjável).

## 6. Regras de negócio

- Passo concluído = fato verdadeiro no servidor. Nunca por clique.
- `firstDoneAt` grava a primeira vez em que o fato foi visto verdadeiro
  (métrica), mas a tela sempre mostra o estado atual.
- Abandono = organização com mais de N dias (configurável, padrão 14) sem
  completar, e sem passo novo concluído nos últimos 7 dias.
- Semente inicial do Flow = os 5 passos de hoje, mesma ordem e textos.
- Fluxo sugerido do LegisPro: completar cadastro → configurar escritório →
  primeiro cliente → primeiro processo (cadastro ou importação) → monitoramento
  (OAB cadastrada). Fluxo sugerido do Flow: organização → equipe → funil →
  primeiro negócio → primeira tarefa. Os dois só valem depois de conferidos
  os fatos.

## 7. Dados e migrations

Uma migration aditiva (`down.sql`) com as três tabelas e a semente do Flow.
Nenhuma coluna existente muda. Aplicada só no `leadforge_test`. A rota do
legispro é só leitura, sem migration.

## 8. Segurança

Rotas admin: `requireMasterAdmin`. Flow: `withTenantScope`, organização da
sessão, teste A×B. Ponte: segredo + slug → organização; nunca id no corpo.
Fatos sem dado pessoal. `href` validado no servidor. Falha da ponte vira
`logWarn` e não derruba o sync nem a tela (mostra o último snapshot).

## 8.1 UX/UI e performance

Editor de passos com ordem (subir/descer, teclado), prévia por produto e
plano, quatro estados. Métricas em `Card` + `DataTable`. Snapshot evita
chamar o LegisPro a cada abertura de tela. 360 e 1280 px.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| --- | --- | --- | --- | --- |
| 052.1 | Fatos do LegisPro + snapshot + risco | legispro `api/platform/tenants/[slug]/facts`; `saas-legispro-bridge/{client,sync}.ts`, `saas-risk/repository.ts`, migration | Médio | Fatos chegam em teste; ponte fora do ar não derruba o sync; slug de outra organização recusado |
| 052.2 | Passos configuráveis + progresso, Flow idêntico | `lib/saas-onboarding/*`, `api/flow/onboarding`, `FlowOnboarding.tsx` | Médio | Semente reproduz o checklist atual; passo feito aparece feito; "continuar depois" persiste |
| 052.3 | Aba Experiência do Cliente + editor + métricas | `SaasTabs.tsx`, `dashboard/saas/experiencia/*`, controller Nest | Baixo | Master cria, reordena e desativa; métricas de conclusão e abandono |
| 052.4 | Onboarding no LegisPro | `api/platform/legispro/onboarding`; legispro `DashboardHome` | Médio | Cartão mostra passos e progresso; some ao completar |

## 10. Validação

Unitários: catálogo de fatos, `buildChecklist` configurável, regra de abandono.
Integração: snapshot, A×B, ponte com falha. Navegador: Flow, LegisPro e aba
nova. `check-rapido` por etapa, `check-feature` ao fechar.

## 11. Riscos e pontos em aberto

- Ordem de publicação: legispro antes da LeadForge (a LeadForge tolera 404).
- Definir com o dono o que é "perfil completo" e "escritório configurado" no
  LegisPro (campos exatos).

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-24 | Plano | Auditoria (Etapa 1 da evolução da Gestão SaaS) e plano | — | Aguarda aprovação |
| 2026-11-24 | 052.1 | legispro: `GET /api/platform/tenants/[slug]/facts` (só números e datas, 3 testes). LeadForge: `SaasProductUsageSnapshot` (migration `20261211120000_usage_snapshot_052` + `down.sql`, aplicada só no `leadforge_test`, diff vazio), `facts.ts` (parser que descarta qualquer campo fora do catálogo), `fetchLegisproFacts`, gravação no sync (`captureUsageSnapshot`, falha ignorada) e `saas-risk` lendo o acesso do LegisPro | — | Sem commit. A migration das tabelas de passos fica para a 052.2 (duas migrations em vez de uma, para a 052.1 poder sair sozinha). Uso do LegisPro não tem série de 30 dias: "tem clientes/processos" vale uso mínimo (aproximação anotada no código). Campos de "perfil/escritório completo" ainda a definir com o dono |
| 2026-11-24 | 052.2 | `SaasOnboardingStep` e `SaasOnboardingProgress` (migration `20261211130000_onboarding_steps_052` + `down.sql`, aplicada só no `leadforge_test`, diff vazio) com a semente dos 5 passos de hoje; `saas-onboarding/facts.ts` (catálogo fechado), `configured.ts` (`loadConfiguredOnboarding`, `snoozeOnboarding`); `GET` do `api/flow/onboarding` lê a configuração (sem passo configurado, volta ao checklist fixo) e novo `POST` "continuar depois" (3 dias); botão no `FlowOnboarding` | — | Sem commit. Teste prova que a semente reproduz o checklist fixo, A×B e snooze idempotente. Desvio: `packages[]` e `roles[]` ficam fora da tabela por ora (nada os aplica ainda; entram em migration aditiva na 052.3 junto do editor). Passo "organização/equipe/funil" do plano segue sendo definido no editor (052.3) |
| 2026-11-24 | 052.3 | Gestão dos passos: `saas-onboarding/admin.ts` (Zod, link só interno ou https, criar/editar/reordenar/apagar lógico, métricas de conclusão e abandono por regra pura `computeMetrics`), controller Nest `api/painel/saas/onboarding` (Master, trilha `saas.onboarding_step_changed`) e módulo registrado; aba **Experiência do Cliente** com sub-aba Onboarding (`SaasOnboardingAdmin`: métricas, passos, subir/descer, ativar, editar, remover, adicionar) | — | Sem commit. 23 testes do módulo (unitário + integração), 4 do componente, `tsc` e eslint limpos; 284 testes das áreas afetadas passam em série. **Não visto no navegador** (exige Master com 2FA). Sem migration nova: `packages[]`/`roles[]` seguem fora até haver quem os aplique. Apagar e recriar o mesmo fato reaproveita o registro, mantendo o progresso |
| 2026-11-24 | 052.4 | Onboarding no LegisPro. LeadForge: catálogo de fatos `lp.office`, `lp.client`, `lp.process`, `lp.monitoring` (`isLegisproFactDone`, sobre a foto da 052.1), `loadLegisproOnboarding`/`snoozeOnboardingFor` (carregador generalizado, Flow inalterado), semente `20261211140000_onboarding_legispro_steps_052` (4 passos, só dados, aplicada só no `leadforge_test`) e rota de máquina `api/platform/legispro/onboarding` (GET e POST "continuar depois", organização pelo slug autenticado); seletor de produto no editor. legispro: `fetchOnboardingView`/`postOnboardingSnooze`, `GET/POST /api/painel/onboarding` (só ADMIN, slug da sessão), `OnboardingCard` no `DashboardHome` e `safePanelHref` (só `/painel/...`) | — | Sem commit. Sem foto de uso ou sem passos o cartão não aparece (nada é dado como pendente por falta de dado). 30 testes do módulo e 318 das áreas afetadas passam (LeadForge); 13+ no legispro; `tsc` e eslint limpos nos dois. **Não visto no navegador.** Fato `lp.office` ainda provisório (contato do escritório preenchido): a definição de "perfil/escritório completo" é decisão do dono. A branch do legispro foi reapontada para `origin/main` (o `main` local estava 45 commits atrás). Ordem de publicação: legispro antes da LeadForge |
