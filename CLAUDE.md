# CLAUDE.md — Regras permanentes de engenharia (LeadForge)

Valem para qualquer agente ou pessoa que altere este repositório. Não são
sugestões: são o contrato de trabalho no projeto.

## Regra fundamental — busca prévia obrigatória

**Nova tabela, service, helper, endpoint, componente ou dependência exige busca
prévia por implementação existente.**

Sem exceção. Antes de criar qualquer um dos seis, procure o que já existe
(`local_search` primeiro, depois Grep/leitura). Se algo parecido existir,
estenda em vez de criar ao lado. Se criar mesmo assim, diga na resposta o que
foi encontrado e por que não serviu.

O sistema já tem muito mais pronto do que parece: dezenas de módulos em
`Back_end/src/lib/`, no padrão `repository.ts` / `types.ts` / `validation.ts` /
`status.ts`. O briefing quase sempre pede algo que já existe sob outro nome.
O mapa dos domínios está em `docs/architecture.md`; o das pastas (Back_end,
Front_End, WebSite, database, infra, cybersecurity) e a stack de cada uma em
`docs/arquitetura-pastas.md`; o catálogo de componentes e helpers em
`docs/padroes-de-reuso.md`.

## Antes de implementar

- Analise o código existente antes de escrever código novo.
- Reutilize componentes, services, schemas Zod, hooks e helpers já existentes.
- Não crie arquitetura paralela nem biblioteca/helper duplicado.
- Não instale dependência sem justificar por que nada no projeto resolve.
- Entenda o fluxo inteiro antes de mexer numa ponta dele.

## Planejar, documentar, depois executar

- **Toda feature nova começa por um plano escrito** em
  `docs/features/Feature-NNN-nome-curto.md` (modelo em `_TEMPLATE.md`; número
  sequencial de três dígitos, nunca reutilizado; regras em
  `docs/features/README.md`). O plano registra a arquitetura escolhida, o que
  foi reutilizado e as etapas de entrega.
- Sequência: auditar o código → planejar a melhor arquitetura dentro da que
  existe → apresentar o plano → **executar só depois da aprovação**, etapa por
  etapa, atualizando o "Andamento" do plano. Detalhe das etapas:
  `docs/engineering-workflow.md`.
- O identificador acompanha o trabalho: branch `feat/feature-NNN-nome-curto`,
  commits `Feature-NNN.x`.

## Stack e reuso

- **TypeScript em todo código novo.** Next.js no painel (`Front_End`), NestJS
  na borda da API (`Back_end/src/<dominio>`), regra de negócio em TypeScript
  puro (`Back_end/src/lib`), Astro + React no site (`WebSite`). Tabela
  completa por área: `docs/arquitetura-pastas.md` ("Stack por área").
- **Reutilize por peça com nome, não por cópia.** Interface: `Button`,
  `Card`, `BentoGrid`, `Badge`, `PanelPage`, `Modal`… de
  `Front_End/src/components/ui` e `panel/shared` (o site usa os próprios, em
  `WebSite/src/components/ui`, porque não importa o `Front_End`). Backend: helpers de
  `Back_end/src/lib/shared`, guards e a forma padrão de domínio. Na segunda
  vez que a mesma marcação ou regra aparece, ela vira componente ou helper
  compartilhado. Catálogo e critério de extração: `docs/padroes-de-reuso.md`.
- Cada área tem um `CLAUDE.md` curto (`Front_End/`, `Back_end/`, `WebSite/`)
  com o que é específico dela.

## Documentos de análise obrigatória

Qualquer agente de IA (Claude, Codex ou outro) lê o documento antes de agir:

| Situação                                                                                              | Documento                                                                                          |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Feature nova                                                                                          | `docs/features/README.md` e o plano `Feature-NNN`                                                  |
| Bug, teste vermelho, CI quebrado, comportamento inesperado                                            | `docs/bugs/README.md`: reproduzir, classificar, causa raiz, teste que reproduz, registro `Bug-NNN` |
| Autenticação, 2FA, senha, sessão, permissão, rota pública, webhook, segredo, dado pessoal ou dinheiro | `cybersecurity/padrao-de-seguranca.md`: regra vigente, lacunas `SEC-NNN` e roteiro de análise      |

Antes de alterar código, leia `.agents/skills/leadforge-engineering/SKILL.md`:
ela aponta o documento de cada pilar (infraestrutura, backend, frontend,
UX/UI, segurança, website) sem repetir as regras. Claude Code não lista essa
pasta como skill; a leitura é por este caminho.

## Escopo da mudança

- Faça a menor alteração que resolve o problema.
- Não refatore o que está fora do escopo pedido.
- Não altere funcionalidade que está funcionando sem necessidade.
- Preserve compatibilidade com os dados já gravados — os módulos usam soft
  delete (`deletedAt`) e snapshots congelados (itens de proposta, cálculo,
  versões); não quebre nem "limpe" esses registros. Exceções, decididas
  pelo proprietário: pesquisa de prospecção pode ser excluída de vez por admin
  (2026-10-06) e o reset único das versões de oferta do LegisPro
  (2026-11-23, Feature-050) — escopo e garantias em `docs/architecture.md`
  ("Exclusão definitiva na Prospecção" e "Reset das versões de oferta do
  LegisPro").
- Trabalhe em features e prompts pequenos: uma mudança coerente por vez, que
  caiba numa revisão. Tarefa grande vira etapas encadeadas, não um commit único.

## Backend é a autoridade

- Nunca confie em valor vindo do frontend. Preço, total, desconto, permissão e
  status são recalculados/validados no servidor (padrão já usado em
  `createProposalFromQuote`, que re-executa o motor de preço no backend).
- Toda regra financeira crítica é validada no backend, sempre.
- Valide entrada nas bordas com Zod (`validation.ts` do módulo) e trate erro
  com `handleApiError`; não invente formato de resposta novo.
- Toda rota passa por um guard explícito: `requireAuth`, `requireAdmin` ou
  `requireMachineAuth`. Rota pública é decisão consciente, não esquecimento.

## Tenant e espaço

Todo dado é escopado por **tenant e espaço** — os dois, não só um.

- Leitura e escrita filtram por `tenantId` e `space`; use `getCurrentTenantId()`
  e `getActiveSpaceId()`, ou receba o espaço explicitamente quando não houver
  sessão/cookie (rotas públicas, de máquina e crons — passe `spaceOverride`).
- Nunca deixe o espaço cair no padrão por omissão num fluxo público: isso grava
  o registro no espaço errado silenciosamente.
- Verifique permissão além do escopo: pertencer ao tenant não é autorização.
  Conta cuja titularidade não é comprovada nunca ganha operação sensível (senha,
  papel, exclusão, 2FA) por estar autenticada: nega-se.
- **Escopo desta fase (decisão do proprietário, 2026-09-21): Tickets MyFamily é
  single-tenant, dono `leadforge`.** Não implemente seletor de tenant, onboarding
  SaaS nem a adaptação multi-tenant completa dos Tickets; não exija
  `DEFAULT_TENANT_ID` novo na VPS; não execute inventário de produção nem
  backfill de vínculos. Vale só para os Tickets — não altere os outros módulos.
  O que é garantido e onde: `docs/architecture.md` ("Escopo multi-tenant desta
  fase"); o projeto futuro: `docs/PLANO-EVOLUCAO-SAAS.md`.

## Gravação crítica: transação e idempotência

Fluxos de dinheiro, contrato, cobrança e webhook precisam suportar repetição —
duplo clique, replay de webhook e reprocessamento manual acontecem.

- Torne a operação idempotente por uma checagem explícita antes de gravar (ex.:
  "já existe fatura desta proposta?", "já existe contrato ativo desta
  proposta?").
- Gravações que precisam ser tudo-ou-nada vão em transação.
- Efeito colateral que não pode derrubar a ação principal (e-mail, automação,
  N8N) é engolido e registrado na trilha (`logCommercialEvent`), nunca lançado.
- A ação do cliente sempre se completa: falha em etapa secundária vira pendência
  registrada, não rollback do aceite/assinatura.

## Banco e migrations

- Mudança de schema gera arquivo de migration (`prisma migrate dev`). `db push`
  não é usado contra banco compartilhado ou de produção.
- Nunca edite uma migration já aplicada — crie outra por cima.
- Migration destrutiva é feita em etapas: adicionar coluna nova (nullable ou com
  default) → backfill → só então restringir/remover a antiga.
- Depois de mexer no `schema.prisma`, rode `prisma generate` antes do typecheck
  (o `make check` já faz isso; sem ele o TypeScript acusa erro falso).

## Segurança e secrets

- Segredo mora em variável de ambiente. Nunca em código, log, mensagem de
  commit, arquivo de teste, documentação ou artefato de saída.
- Nunca commite `.env` / `.env.local`. Ao revisar o que foi staged, confira o
  conteúdo de qualquer arquivo suspeito antes do push, mesmo com nome inocente.
- Token, chave ou credencial recebido no chat não é salvo em arquivo.
- Não logue dado pessoal de cliente nem payload cru de webhook.

## Testes

- **Quando e quanto validar** — testes focados durante o desenvolvimento,
  validação intermediária, gate completo uma vez antes de commit/push/deploy,
  repetição de falhas e a trava de SMTP: **`docs/politica-de-validacao.md`**,
  fonte única. Não repita essas regras em outro lugar.
- Nenhum teste alcança e-mail real, banco de produção ou serviço externo real;
  testes de segurança críticos nunca são pulados para ganhar tempo.
- Lógica pura (cálculo, máquina de estados, mapeamento) tem teste unitário
  Vitest ao lado do arquivo (`*.test.ts`).
- Teste de integração usa Postgres real e dedicado, não mock: configure
  `TEST_DATABASE_URL` com banco `_test`/`_ci` e schema aplicado antes de rodar
  suítes ou `make check`. Confira `vitest.setup.ts` e `test/guard-database.ts`.
  `leadforge_dev` contém dados reais e não é descartável; subir o Postgres de
  `docker-compose.dev.yml` sozinho não atende a esse requisito. Não contorne
  a proteção nem use fallback para `.env`/`DATABASE_URL` nos testes.
- Ao corrigir bug em fluxo crítico, o teste que reproduz o bug vem junto.
- Mudança de UI não se dá por concluída sem ver funcionando no navegador; se
  não deu para testar, diga isso explicitamente em vez de afirmar sucesso.

## Makefile — caminho único de verificação e envio

    make check-rapido   # etapa 1 — a cada etapa de um plano: arquivos alterados + testes afetados (~1-3 min)
    make check-feature  # etapa 2 — ao fechar uma feature: estático + todos os unitários + schema + integração afetada (~5 min)
    make check          # etapa 3 — plano terminado, antes de push/PR: tudo, com build (não commita)
    make ship           # o mesmo; passando tudo, pede a mensagem de commit e envia
    make merge PR=N     # mescla o PR só com o CI da branch verde e a branch em dia com a main

    make check-fast  # prisma generate + prettier + typecheck + lint + trava de SMTP + unitários (sem banco/build)
    make check-full  # schema Prisma + integração serial + build; exige TEST_DATABASE_URL e o mesmo estado do check-fast

    make check-estatico  # só prisma generate + prettier + typecheck + lint (~2-3 min)
    make check-testes    # só vitest serial (~11 min; exige TEST_DATABASE_URL)
    make check-build     # só next build (~5 min)

- `check` e `ship` rodam as fases em ordem (estático → unitários → schema →
  integração → build) e param na primeira fase que falhar. As fases isoladas servem para validação
  intermediária e nunca commitam; não substituem o `make check` completo antes
  de commit, push ou deploy.

- Use sempre o Makefile para verificar e para subir ao GitHub. **Plano com
  várias etapas: só o `check-rapido` por etapa; o `make check` completo roda uma
  vez, com o plano terminado, antes do push/PR** (decisão do dono, 2026-11-17,
  Feature-040). Frequência, repetição e dispensa para mudança só de
  documentação: `docs/politica-de-validacao.md`.
- Falha em qualquer etapa grava o relatório em `.make-reports/erros.md` e
  **nada é commitado**. Leia o relatório e corrija a causa.
- O CI roda `format:check` como passo separado: código desformatado quebra o CI
  mesmo com lint e tsc passando. O `make check` já formata.

## Git seguro

- Trabalhe em branch; não commite direto na `main`.
- **Não use `git worktree`** (decisão do proprietário, 2026-10-27): uma branch
  por vez na pasta principal. Para trocar de frente, commit WIP ou
  `git stash push -u -m "<tag>"` antes do `checkout`. As pastas que já existem
  em `.worktrees/` não são apagadas sem pedido do dono.
- Commit e push só quando pedido.
- Revise o que está staged antes de commitar (`git status` depois de um `git add`
  amplo).
- Nunca use `--no-verify` nem pule hooks/assinatura para "fazer passar".
- Antes de qualquer comando que descarte trabalho (`checkout`, `restore`,
  `reset`, `clean`, `rm -rf`), rode `git status` e preserve o que houver.
- **CI na branch, deploy na main** (decisão do dono, 2026-11-17, Feature-040;
  substitui "CI só na main" e "deploy manual"). O CI (`ci.yml`) roda no **push
  da branch** (não na `main`); push novo cancela o anterior e `[skip ci]` evita
  o run. Fluxo: plano pronto → `make check` local → push → CI da branch verde →
  `make merge PR=N` (recusa CI vermelho/pendente, branch atrás da `main`,
  rascunho ou fork; a `main` também exige pull request e o check `ci`) →
  o merge publica a imagem por SHA. Isso não troca o container em produção:
  a troca continua na fila aprovada da FORGE. O portão `ci-verde` só libera
  código cuja árvore passou no CI do PR. Mudança só
  de documentação não gera deploy. Merge fora do `make merge` ou hotfix:
  dispare o CI à mão na `main` (workflow_dispatch) e reexecute o deploy.
  Detalhes: `docs/politica-de-validacao.md`.

## Divisão de trabalho entre modelos

- Modelo local (Ollama): busca, leitura, comparação e análise repetitiva.
- Modelo principal: arquitetura, regra de negócio, trade-offs e edição de
  código.

Qual agente e modelo usar (Claude é o padrão; Codex só a pedido; Haiku, Sonnet
ou Opus conforme a tarefa) e a operação, comandos e limites do modelo local
estão no **`AGENTS.md`** — não duplique aqui.

## Repositório público

O GitHub deste projeto é público. Antes de qualquer commit ou push:

- Revise `git diff` e os arquivos novos. Não use `git add .` nem `git add -A`.
- Com as mudanças já no stage, rode `powershell -File scripts/verificar-segredos.ps1`. A saída não mostra o valor de segredo.
- O push só sai depois da mesma checagem nos commits novos, pelo hook `.githooks/pre-push`. Ative uma vez por clone: `git config core.hooksPath .githooks`. Sem gitleaks no PATH (ou em `GITLEAKS_PATH`), o push é bloqueado. Não use `--no-verify`.
- Não versione `.env` real, token, chave privada, certificado, dump, backup, dado de cliente, peça jurídica, preço, margem, roadmap interno ou relatório da FORGE.
- Documentação necessária ao desenvolvimento usa exemplo fictício. O original sensível fica fora do Git, em disco privado.
- Não publique relatório de auditoria de segurança.
- Não reescreva histórico e não faça force push. Não rotacione credencial de produção sem a FORGE.
- A `main` exige pull request e o check `ci`. Publicar a imagem não troca o container em produção.
