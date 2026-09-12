.DEFAULT_GOAL := ship

.PHONY: ship check agent-status agent-summary agent-review agent-bench check-agent local-init local-up local-down local-status local-logs local-migrate-test test-prospect

## ship: roda format, typecheck, lint, test e build; se tudo passar, pede a
## mensagem de commit e envia pro GitHub. Se algo falhar, grava o relatório
## em .make-reports/erros.md e não commita nada.
ship:
	@bash scripts/ship.sh

## check: mesma checagem completa do "ship", mas nunca commita/envia (dry run).
check:
	@bash scripts/ship.sh --check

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
	@docker compose --env-file .env.prospect.local -f docker-compose.local.yml up --build -d

local-down:
	@docker compose --env-file .env.prospect.local -f docker-compose.local.yml down

local-status:
	@docker compose --env-file .env.prospect.local -f docker-compose.local.yml ps

local-logs:
	@docker compose --env-file .env.prospect.local -f docker-compose.local.yml logs --tail=100 website-local prospect-worker-local

## Migrations destrutivas/testes usam somente leadforge_test na porta 55433.
local-migrate-test:
	@set -a; . ./.env.prospect.test.local; set +a; DATABASE_URL="$$TEST_DATABASE_URL" npx prisma migrate deploy

test-prospect: local-migrate-test
	@set -a; . ./.env.prospect.test.local; set +a; npm test -- prospect scrape import identity guard-database
	@cd workers/google-maps-scraper && python -m pytest -q
