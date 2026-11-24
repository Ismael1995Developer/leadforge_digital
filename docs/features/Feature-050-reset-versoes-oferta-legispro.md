# Feature-050 — Recomeçar a numeração das versões de oferta do LegisPro

| Campo        | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Status       | Entregue no código (aguarda o dono rodar na VPS)                      |
| Área         | database (SQL operacional) + docs                                     |
| Branch       | `feat/feature-050-reset-versoes-oferta`                               |
| Criado em    | 2026-11-23                                                            |
| Responsável  | dono (pedido e decisão) / Claude (execução)                           |
| Relacionados | Feature-018.4 (versões), 022.2 (rascunho e liberação), Bug-040, `docs/servidor-ajustes-pendentes.md` |

## 1. Objetivo

O LegisPro (`erp_juridico`) acumulou 10 versões de oferta publicadas durante
os ajustes de preço, antes do lançamento. O dono decidiu (2026-11-23)
recomeçar: a versão em vigor passa a ser a **versão 1** e as versões antigas
sem uso somem. Se qualquer cliente estiver numa versão antiga, nada é apagado.

## 2. Escopo

- **Entra:** um inventário somente leitura e um script de aplicação, em SQL,
  para o dono rodar na VPS; teste de integração dos dois; seção em
  `docs/servidor-ajustes-pendentes.md`; registro da exceção em
  `docs/architecture.md`.
- **Fica de fora:** botão na tela (é uma operação única, não rotina); outros
  produtos (só `erp_juridico`); mudar preço ou conteúdo da versão em vigor;
  o LegisPro (só exibe o número, `legispro/src/lib/landing/offer.ts:48`).

## 3. Fluxo atual

- Cada publicação cria uma linha nova em `SaasOfferVersion`
  (`offer-editing.ts:229`, `publishOfferVersion`), número = maior + 1
  (`offer-editing.ts:62-77`), com trava
  `pg_advisory_xact_lock('saas-offer-publish:<produto>')`.
- A linha é imutável no banco: o trigger `saas_offer_version_immutable`
  recusa **todo UPDATE** e só deixa DELETE com `saas.maintenance = on`
  (`migrations/20261104220000_saas_catalog_persistence/migration.sql:333-349`).
- 13 tabelas apontam para a versão, todas `onDelete: Restrict`
  (`schema.prisma:7086-7093`): organização (`SaasOrganizationProduct`),
  concessões (`SaasPromotionGrant`, `SaasPackageAssignment`,
  `SaasAddonGrant`), `SaasProvision`, `SaasSubscription`,
  `SaasSubscriptionChange`, `SaasSubscriptionAddon`, `SaasCharge`,
  `SaasServiceOrder`, `SaasVersionTransition` (de/para), `SaasOfferRelease`
  (liberação do cadastro) e `SaasOfferDraft` (rascunho).
- `SaasOfferRelease` é livro imutável sem exceção
  (`saas_ledger_reject_mutation`, `20261107120000_saas_billing_audit_hardening`).
- O número só é exibido (histórico, oferta pública, ponte do LegisPro em
  `saas-legispro-bridge/plan-view.ts:73`); tudo o mais usa o `id`.

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| ----------- | -------------------- | ------- |
| SQL operacional rodado pelo dono na VPS | `Back_end/database/sql/*.sql` + teste ao lado (`fix12-duplicidades.sql`, `tickets-multitenant-e0.sql`) | Usar o mesmo formato e local |
| Ler comandos de um .sql no teste | `Back_end/database/sql/statements.ts` (`readSqlStatements`) | Usar no inventário |
| Exceção de manutenção no trigger | `saas.maintenance = on` (`saas_reject_mutation`) | Usar para o DELETE de versão |
| Trava contra publicação simultânea | `pg_advisory_xact_lock(hashtext('saas-offer-publish:'‖id))` | Usar a mesma chave |
| Banco de teste com o catálogo | `saas-catalog.contract.integration.test.ts` / `ledger-test-support.ts` | Reaproveitar o preparo de produto e versões |
| Script TS com `--apply` (`limpar-anexos-orfaos.ts`) | roda com `tsx`, que a imagem de produção não tem | Não serve: SQL via `psql` é o caminho que o dono já usa |

## 5. Arquitetura escolhida

- **Onde mora:** `Back_end/database/sql/saas-reset-versoes-oferta.inventario.sql`
  (somente leitura) e `Back_end/database/sql/saas-reset-versoes-oferta.aplicar.sql`
  (escreve), com `saas-reset-versoes-oferta.integration.test.ts` ao lado.
- **Stack:** SQL/PL-pgSQL rodado com `psql -v ON_ERROR_STOP=1` dentro do
  container do Postgres; teste em Vitest contra o `leadforge_test`.
- **Aplicação = um único bloco `DO`**, portanto atômico: ou tudo, ou nada.
  Passos:
  1. trava de publicação do produto (a mesma do painel);
  2. versão em vigor = a publicada de maior número; antigas = as outras;
  3. **aborta** (`RAISE EXCEPTION`, nada gravado) se alguma das 11 tabelas de
     cliente aponta para versão antiga, ou se a liberação do cadastro em
     vigor é de versão antiga; a mensagem traz só contagens por tabela;
  4. apaga o rascunho cuja base é versão antiga;
  5. apaga as liberações das versões antigas (livro imutável: desliga o
     trigger `saas_offer_release_immutable` só para esse DELETE e religa na
     mesma transação);
  6. apaga as versões antigas (`saas.maintenance = on`);
  7. renumera a versão em vigor para 1 (desliga
     `saas_offer_version_immutable` só para esse UPDATE e religa). O `id` não
     muda, então organizações, cobranças e a liberação dela ficam intactas;
  8. grava a trilha (`saas.offer_versions_reset`, só número antigo e
     contagens) e confere: 1 versão, número 1;
  9. já zerado (só existe a versão 1) → não faz nada (repetir é seguro).
- **Alternativas descartadas:**
  - Copiar a versão atual como nova v1 e apagar todas: troca o `id`, e a
    liberação/organizações da versão atual teriam de ser regravadas.
  - Migration Prisma: rodaria também em dev/test/CI e é decisão de dado, não
    de schema.
  - Botão no painel: operação única; um botão permanente de apagar histórico
    comercial é risco sem ganho.
  - Só esconder na tela: descartado pelo dono.

## 6. Regras de negócio

- Só o produto `erp_juridico`.
- Versão que **algum cliente usa** nunca é apagada: se houver uma, o script
  para inteiro (escolha do dono: "se achar algo em uso, para sem apagar nada").
- A versão em vigor mantém conteúdo, preço, etapa (`approved`) e `id`; só o
  número vira 1. A próxima publicação será a 2.
- Liberação do cadastro em vigor precisa ser da versão em vigor (ou não
  existir); senão aborta.

## 7. Dados e migrations

- Sem migration e sem mudança de schema.
- **Exceção consciente** à regra "snapshots congelados não são limpos",
  decidida pelo dono em 2026-11-23, como a da Prospecção. Vale só para
  versões do `erp_juridico` sem cliente, uma vez. Registrada em
  `docs/architecture.md`.
- Backup obrigatório antes (`pg_dump` das tabelas `Saas*` no container),
  descrito no passo a passo da VPS.
- Os triggers desligados voltam na mesma transação; se o script falhar no
  meio, o `ROLLBACK` também os devolve (DDL é transacional no Postgres).

## 8. Segurança

- Guard/papel/rota: não há rota; só quem tem acesso ao Postgres da VPS roda.
- Tenant/espaço: catálogo SaaS é global da plataforma; filtro por produto.
- Zod/entrada: sem entrada externa; o produto é fixo no arquivo.
- Secrets/logs: nada de segredo; a saída e a trilha só têm ids, números e
  contagens, nenhum dado pessoal.
- Transação/idempotência/concorrência: bloco único, trava de publicação,
  segunda execução não muda nada.
- Dinheiro: cobranças e assinaturas nunca são tocadas; se existirem em
  versão antiga, o script aborta.

## 8.1 UX/UI e performance

Não se aplica (sem tela). O histórico de versões passa a mostrar uma só.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| ----- | -------- | ------------------ | ----- | ------------------ |
| 050.1 | Inventário somente leitura | `sql/saas-reset-versoes-oferta.inventario.sql` + teste | Baixo | Lista versões (número, publicada, etapa) e, por versão, a contagem em cada tabela e a liberação; transação `READ ONLY` |
| 050.2 | Script de aplicação | `sql/saas-reset-versoes-oferta.aplicar.sql` + teste | Médio | No `leadforge_test`: sem cliente em versão antiga → sobra 1 versão, número 1, mesmo `id`, organizações dela intactas, triggers ativos depois; com cliente em versão antiga → erro e nada muda; segunda execução não muda nada; publicar depois gera a v2 |
| 050.3 | Documentação e passo a passo da VPS | `docs/servidor-ajustes-pendentes.md`, `docs/architecture.md`, este plano | Baixo | Backup → inventário → aplicar → conferir, com o comando exato |

## 10. Validação

- 050.1 e 050.2: testes de integração no `leadforge_test` + `make check-rapido`.
- Fim: `make check` antes do push.
- Ensaio real: rodar inventário e aplicação numa cópia do banco de produção
  (dump restaurado num banco descartável local) antes de o dono rodar na
  VPS, se o dono enviar o dump; senão, o inventário na VPS é o primeiro
  passo e decide se a aplicação segue.

## 11. Riscos e pontos em aberto

- **D1 (dono):** organização de teste do próprio dono ligada a versão antiga
  conta como "em uso" e faz abortar. Se o inventário mostrar isso, o dono
  decide antes de aplicar (o script não apaga organização).
- **D2 (dono):** o histórico de liberações das versões antigas é apagado junto
  (é o que impede apagar a versão). Fica a trilha do reset com as contagens.
- Checkout aberto no momento do reset com versão antiga: o pagamento é
  recusado e a pessoa recomeça — aceitável antes do lançamento.
- Desligar trigger exige ser dono da tabela: o usuário `leadforge` da VPS é
  (as migrations rodam com ele); conferir no inventário.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-23 | Plano | Auditoria e plano | — | Aprovado pelo dono no mesmo dia |
| 2026-11-23 | 050.1 | `sql/saas-reset-versoes-oferta.inventario.sql` (Q01–Q05, `READ ONLY`) + teste de integração (produto isolado) | — | `check-rapido` verde |
| 2026-11-23 | 050.2 | `sql/saas-reset-versoes-oferta.aplicar.sql` (um bloco `DO`) + 6 casos no mesmo teste (aborta com cliente, com liberação antiga vigente ou agendada; aplica; travas religadas; idempotente) | — | **Desvio:** a regra de liberação foi ampliada de "cadastro em vigor" para "liberação vigente ou agendada de qualquer canal (`signup_default` e `migration_target`)" numa versão antiga, como em `release.ts` `currentRelease`; Q05 passou a chamar `liberacaoEmVersaoAntiga` |
| 2026-11-23 | 050.3 | Passo a passo em `docs/servidor-ajustes-pendentes.md`, exceção em `docs/architecture.md` e no `CLAUDE.md` | — | Rodar na VPS fica com o dono |
| 2026-11-23 | Gate | `make check`: estático, unitários, schema e build verdes; integração 4470/4471 | — | **Flake registrado:** `financeiro/repository.postpone-recurring.integration.test.ts` estourou 5 s sob carga no gate e passou isolado 2 vezes; sem relação com esta feature (só SQL e docs). Build rodado à parte (`make check-build`) |
