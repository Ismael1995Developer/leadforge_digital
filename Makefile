.DEFAULT_GOAL := ship

.PHONY: ship merge check check-rapido check-feature check-fast check-full check-estatico check-testes check-build agent-status agent-summary agent-review agent-bench check-agent local-init local-up local-down local-status local-logs local-migrate-test test-prospect

## ship: roda format, typecheck, lint, test e build; se tudo passar, pede a
## mensagem de commit e envia pro GitHub. Se algo falhar, grava o relatório
## em .make-reports/erros.md e não commita nada.
ship:
	@bash scripts/ship.sh

## As 3 etapas do gate (Feature-040, docs/politica-de-validacao.md):
##   1. check-rapido   a cada etapa do plano (arquivos alterados; 1-3 min)
##   2. check-feature  ao fechar uma feature (estático + todos os unitários +
##                     schema + integração afetada; sem build)
##   3. check          plano terminado, antes de push/PR (tudo, com build)

## check-rapido: etapa 1. Prettier e ESLint só nos arquivos alterados em relação
## à main, tsc incremental, trava de SMTP e os testes afetados pelo diff. A
## integração afetada entra se TEST_DATABASE_URL estiver carregada. Não grava
## selo e não faz build.
check-rapido:
	@bash scripts/ship.sh --stage=rapido

## check-feature: etapa 2. Estático completo com cache, todos os unitários,
## schema Prisma (validate, migrations, drift) e a integração afetada pelo diff.
## Exige TEST_DATABASE_URL _test/_ci. Grava o selo: o "check" seguinte reaproveita.
check-feature:
	@bash scripts/ship.sh --stage=feature

## check: etapa 3 (check-fast -> check-full), nunca commita/envia (dry run).
## Mesma cobertura do "ship". Reaproveita o selo se os arquivos não mudaram
## desde o check-feature/check-fast. Para na primeira fase que falhar.
check:
	@bash scripts/ship.sh --check

## merge: mescla o PR so com o CI da branch verde (Feature-040). O GitHub Free
## nao tem protecao de branch; esta e a trava. Recusa PR atras da main, em
## rascunho, de fork ou com CI vermelho/pendente. Uso: make merge PR=591
## (SIMULAR=1 decide e explica, sem mesclar).
merge:
	@bash scripts/merge-seguro.sh "$(PR)" $(if $(SIMULAR),--simular,)

## check-fast: prisma generate, prettier --write, typecheck, lint, trava de SMTP
## e testes unitários. Sem banco, Docker ou build. Grava o selo da revisão.
check-fast:
	@bash scripts/ship.sh --stage=fast

## check-full: schema Prisma (validate, migrations, drift), testes de integração
## (serial) e next build. Exige TEST_DATABASE_URL _test/_ci. Só vale sobre a
## mesma revisão do check-fast: se o selo não bater, roda o check-fast antes.
check-full:
	@bash scripts/ship.sh --stage=full

## Fases isoladas para validação intermediária; nunca commitam e não
## substituem o "check" completo antes de commit/push/deploy.
## check-estatico: prisma generate, format, typecheck e lint.
check-estatico:
	@bash scripts/ship.sh --stage=estatico

## check-testes: vitest serial (exige TEST_DATABASE_URL _test/_ci).
check-testes:
	@bash scripts/ship.sh --stage=testes

## check-build: next build.
check-build:
	@bash scripts/ship.sh --stage=build

## Orquestração local: FILES contém 1 ou 2 caminhos explícitos, sem globs.
agent-status:
	@node scripts/local-agent.mjs status

agent-summary:
	@node scripts/local-agent.mjs summary $(FILES)

agent-review:
	@node scripts/local-agent.mjs review $(FILES)

agent-bench:
	@node scripts/local-agent.mjs benchmark

## Testes isolados do orquestrador; não toca banco nem chama Ollama.
check-agent:
	@node --test scripts/local-agent.node-test.mjs

## Stack local isolada da produção e do antigo leadforge_dev.
local-init:
	@powershell -NoProfile -ExecutionPolicy Bypass -File scripts/setup-prospect-local.ps1

local-up:
	@docker compose --env-file .env.prospect.local -f Back_end/infra/docker-compose.local.yml up --build -d

local-down:
	@docker compose --env-file .env.prospect.local -f Back_end/infra/docker-compose.local.yml down

local-status:
	@docker compose --env-file .env.prospect.local -f Back_end/infra/docker-compose.local.yml ps

local-logs:
	@docker compose --env-file .env.prospect.local -f Back_end/infra/docker-compose.local.yml logs --tail=100 website-local prospect-worker-local

## Migrations destrutivas/testes usam somente leadforge_test na porta 55433.
local-migrate-test:
	@set -a; . ./.env.prospect.test.local; set +a; DATABASE_URL="$$TEST_DATABASE_URL" npx prisma migrate deploy

test-prospect: local-migrate-test
	@set -a; . ./.env.prospect.test.local; set +a; npm test -- prospect scrape import identity guard-database
	@cd Back_end/workers/google-maps-scraper && python -m pytest -q
