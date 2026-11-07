#!/usr/bin/env bash
# Trava de gitlink do ship (scripts/ship.sh), chamada antes do `git add -A`.
#
# Um repositório Git aninhado na pasta do projeto (ex.: outro projeto clonado
# dentro dela) entra no `git add -A` como gitlink (modo 160000). O Git só
# avisa, e o commit e o push seguiriam com um subprojeto quebrado (Bug-017).
#
# Como funciona: o mesmo índice temporário do gate-fingerprint.sh recebe
# `git add -A`. Todo gitlink resultante que não esteja declarado como
# submódulo no .gitmodules é recusado. O índice real não é tocado.
#
# Uso como biblioteca: source scripts/guard-gitlinks.sh; guard_gitlinks
# Uso direto: scripts/guard-gitlinks.sh (sai 1 se houver gitlink recusado)

# Imprime, um por linha, os gitlinks que o `git add -A` deixaria no índice e
# que não são submódulos declarados. Retorna 2 se não conseguir inspecionar.
gitlinks_nao_autorizados() {
  local top gitdir idx autorizados
  top="$(git rev-parse --show-toplevel)" || return 2
  gitdir="$(git -C "$top" rev-parse --absolute-git-dir)" || return 2
  idx="$(mktemp)" || return 2
  if [ -f "$gitdir/index" ]; then
    cp "$gitdir/index" "$idx"
  else
    rm -f "$idx"
  fi
  if ! GIT_INDEX_FILE="$idx" git -C "$top" add -A >/dev/null 2>&1; then
    rm -f "$idx" "$idx.lock"
    return 2
  fi
  autorizados=""
  if [ -f "$top/.gitmodules" ]; then
    autorizados="$(git config -f "$top/.gitmodules" --get-regexp '^submodule\..*\.path$' 2>/dev/null | awk '{print $2}')"
  fi
  GIT_INDEX_FILE="$idx" git -C "$top" ls-files -s |
    awk -F '\t' '{ split($1, campo, " "); if (campo[1] == "160000") print $2 }' |
    while IFS= read -r caminho; do
      printf '%s\n' "$autorizados" | grep -Fxq -- "$caminho" || printf '%s\n' "$caminho"
    done
  rm -f "$idx" "$idx.lock"
}

# 0 sem gitlink recusado; 1 com gitlink recusado ou falha na inspeção.
guard_gitlinks() {
  local lista
  if ! lista="$(gitlinks_nao_autorizados)"; then
    echo "Trava de gitlink: não foi possível inspecionar o que o git add -A incluiria."
    echo "Nada foi adicionado ao índice nem commitado."
    return 1
  fi
  [ -z "$lista" ] && return 0
  echo ""
  echo "Trava de gitlink: o git add -A incluiria repositório Git aninhado"
  echo "(gitlink) que não é submódulo declarado no .gitmodules:"
  printf '%s\n' "$lista" | sed 's/^/  /'
  echo ""
  echo "Nada foi adicionado ao índice nem commitado. Tire a pasta da árvore do"
  echo "projeto (ou declare o submódulo, se for intencional) e rode de novo."
  return 1
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  guard_gitlinks
fi
