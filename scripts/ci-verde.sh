#!/usr/bin/env bash
# Portão do deploy (main.yml): reúne na API do GitHub o que prova que o código
# da main passou no CI e decide com scripts/ci-verde.mjs (regra da Feature-040:
# CI da branch do PR + mesma árvore, ou CI manual na própria main). Roda duas
# vezes no deploy: no job ci-verde, antes do build, e de novo imediatamente
# antes de publicar as imagens.
#
# Só lê a API do GitHub (actions: read, contents: read, pull-requests: read).
# Erro de token ou rede falha aqui, e o deploy para. A coleta é em Node
# (scripts/gh-coleta.mjs), sem depender de jq. Fora do GitHub (conferência
# local, sem publicar nada):
#   GITHUB_REPOSITORY=dono/repo GITHUB_SHA=<sha da main> GITHUB_REF=refs/heads/main \
#   GITHUB_EVENT_NAME=workflow_dispatch bash scripts/ci-verde.sh
set -euo pipefail

: "${GITHUB_REPOSITORY:?defina GITHUB_REPOSITORY}"
: "${GITHUB_SHA:?defina GITHUB_SHA}"

exec node "$(dirname "$0")/ci-verde.mjs" --coletar
