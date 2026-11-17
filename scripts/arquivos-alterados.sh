#!/usr/bin/env bash
# Lista os arquivos alterados em relação à base de comparação (a main), um por
# linha: commitados na branch, staged, não staged e novos (não ignorados).
# Arquivo apagado não entra. Usado pelo gate `check-rapido` (scripts/ship.sh).
#
# Base: merge-base de HEAD com origin/main (ou main). Sem base (clone raso, sem
# a main), sai com 3 e não imprime nada: quem chama roda o conjunto completo
# em vez de adivinhar.
#
# Uso como biblioteca: source scripts/arquivos-alterados.sh
# Uso direto:          scripts/arquivos-alterados.sh [regex-de-extensao]
#   ex.: scripts/arquivos-alterados.sh '\.(ts|tsx)$'

# Imprime a base de comparação (um SHA) ou falha. GATE_BASE_REF troca a base
# (um commit, branch ou tag): útil para comparar só com o último commit.
alterados_base() {
  local ref base
  for ref in ${GATE_BASE_REF:+"$GATE_BASE_REF"} origin/main main; do
    if git rev-parse --verify -q "$ref" >/dev/null; then
      base="$(git merge-base HEAD "$ref" 2>/dev/null)" && [ -n "$base" ] && {
        printf '%s\n' "$base"
        return 0
      }
    fi
  done
  return 1
}

# Arquivos alterados que ainda existem no disco; filtro opcional (regex ERE).
arquivos_alterados() {
  local filtro="${1:-}" base list f
  base="$(alterados_base)" || return 3
  list="$(
    {
      git diff --name-only --diff-filter=d "$base"
      git ls-files --others --exclude-standard
    } | LC_ALL=C sort -u
  )" || return 1
  while IFS= read -r f; do
    [ -n "$f" ] && [ -f "$f" ] || continue
    if [ -n "$filtro" ] && ! printf '%s\n' "$f" | grep -Eq "$filtro"; then
      continue
    fi
    printf '%s\n' "$f"
  done <<<"$list"
  return 0
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  arquivos_alterados "${1:-}"
fi
