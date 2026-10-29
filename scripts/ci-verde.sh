#!/usr/bin/env bash
# Portão do deploy (main.yml): busca as execuções do ci.yml deste commit e
# decide com scripts/ci-verde.mjs. Roda duas vezes no deploy: no job ci-verde,
# antes do build, e de novo imediatamente antes de publicar as imagens.
#
# Só lê a API do GitHub (actions: read). Erro de token ou rede falha aqui, e
# o deploy para. Fora do GitHub (conferência local, sem publicar nada):
#   GITHUB_REPOSITORY=dono/repo GITHUB_SHA=<sha> GITHUB_REF=refs/heads/main \
#   GITHUB_EVENT_NAME=workflow_dispatch bash scripts/ci-verde.sh
set -euo pipefail

: "${GITHUB_REPOSITORY:?defina GITHUB_REPOSITORY}"
: "${GITHUB_SHA:?defina GITHUB_SHA}"

runs="$(mktemp "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/ci-runs.XXXXXX")"
trap 'rm -f "$runs"' EXIT

# Filtro no servidor por SHA, evento e branch; o verificador confere tudo de
# novo, sem confiar no filtro.
gh api -X GET "repos/${GITHUB_REPOSITORY}/actions/workflows/ci.yml/runs" \
  -f head_sha="${GITHUB_SHA}" -f event=push -f branch=main -F per_page=100 \
  > "$runs"

node "$(dirname "$0")/ci-verde.mjs" "$runs"
