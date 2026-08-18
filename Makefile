.DEFAULT_GOAL := ship

.PHONY: ship check

## ship: roda format, typecheck, lint, test e build; se tudo passar, pede a
## mensagem de commit e envia pro GitHub. Se algo falhar, grava o relatório
## em .make-reports/erros.md e não commita nada.
ship:
	@bash scripts/ship.sh

## check: mesma checagem completa do "ship", mas nunca commita/envia (dry run).
check:
	@bash scripts/ship.sh --check
