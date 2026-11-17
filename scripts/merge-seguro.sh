#!/usr/bin/env bash
# make merge PR=N — mescla um PR só com o CI da branch verde (Feature-040).
# O GitHub Free não tem proteção de branch; esta é a trava de merge. A decisão é
# de scripts/merge-seguro.mjs (testada sem rede), que também coleta os dados
# com o `gh` (scripts/gh-coleta.mjs). Se liberado, este script mescla o commit
# EXATO que o CI aprovou (`--match-head-commit`): um push novo no meio do
# caminho derruba o merge.
#
# Uso: bash scripts/merge-seguro.sh <numero-do-PR> [--simular]
#   --simular  decide e explica, mas não mescla.
set -euo pipefail

pr="${1:-}"
simular=0
[ "${2:-}" = "--simular" ] && simular=1
if ! [[ "$pr" =~ ^[0-9]+$ ]]; then
  echo "Uso: make merge PR=<numero>   (ex.: make merge PR=591)"
  exit 2
fi

sha_liberado="$(node "$(dirname "$0")/merge-seguro.mjs" --pr "$pr")"

if [ "$simular" -eq 1 ]; then
  echo "Simulação: o merge seria liberado para $sha_liberado (nada foi mesclado)."
  exit 0
fi

gh pr merge "$pr" --merge --match-head-commit "$sha_liberado"
echo "PR #$pr mesclado. O deploy da main roda sozinho (main.yml)."
