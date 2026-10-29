#!/usr/bin/env bash
# Impressão digital do estado dos arquivos, usada pelo gate (scripts/ship.sh)
# para provar que o check-full roda sobre a MESMA revisão que o check-fast
# aprovou — inclusive com alteração não commitada e arquivo novo.
#
# Como funciona: um índice temporário do Git (cópia do real, só para
# acelerar) recebe `git add -A` e o `git write-tree` devolve o hash da árvore.
# Cobre o que está no disco e não é ignorado; não depende do SHA do HEAD e não
# toca o índice real. O selo fica dentro de .git, fora de qualquer commit.
#
# Uso como biblioteca: source scripts/gate-fingerprint.sh
# Uso direto: scripts/gate-fingerprint.sh print|record|valid|clear

gate_fingerprint() {
  local gitdir idx fp rc
  gitdir="$(git rev-parse --git-dir)" || return 1
  idx="$(mktemp)" || return 1
  if [ -f "$gitdir/index" ]; then
    cp "$gitdir/index" "$idx"
  else
    rm -f "$idx"
  fi
  fp="$(GIT_INDEX_FILE="$idx" git add -A >/dev/null 2>&1 && GIT_INDEX_FILE="$idx" git write-tree 2>/dev/null)"
  rc=$?
  rm -f "$idx" "$idx.lock"
  [ "$rc" -eq 0 ] && [ -n "$fp" ] || return 1
  printf '%s\n' "$fp"
}

gate_stamp_file() {
  git rev-parse --git-path leadforge-check-fast.ok
}

# Grava o selo da revisão atual. Chamar só depois do último passo que pode
# alterar arquivos (o prettier --write).
gate_fast_record() {
  local fp
  fp="$(gate_fingerprint)" || {
    echo "Não foi possível calcular a impressão digital da revisão."
    return 1
  }
  printf '%s\n' "$fp" >"$(gate_stamp_file)" || return 1
  echo "check-fast aprovado para a revisão $fp"
}

# 0 se o selo existe e bate com o estado atual dos arquivos.
gate_fast_valid() {
  local stamp current saved
  stamp="$(gate_stamp_file)"
  [ -f "$stamp" ] || return 1
  saved="$(cat "$stamp")"
  current="$(gate_fingerprint)" || return 1
  [ "$saved" = "$current" ]
}

# Fim do check-full: a revisão não pode ter mudado durante a execução (teste
# ou build que grave arquivo rastreável é defeito, não detalhe).
gate_fast_confirm() {
  if gate_fast_valid; then
    echo "Revisão inalterada: o check-fast e o check-full valem para os mesmos arquivos."
    return 0
  fi
  echo "Os arquivos mudaram depois do check-fast (ou o selo não existe)."
  echo "Veja o que mudou com 'git status' e rode o make check de novo."
  return 1
}

gate_fast_clear() {
  rm -f "$(gate_stamp_file)"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  case "${1:-}" in
    print) gate_fingerprint ;;
    record) gate_fast_record ;;
    valid) gate_fast_valid ;;
    confirm) gate_fast_confirm ;;
    clear) gate_fast_clear ;;
    *)
      echo "Uso: gate-fingerprint.sh print|record|valid|confirm|clear"
      exit 2
      ;;
  esac
fi
