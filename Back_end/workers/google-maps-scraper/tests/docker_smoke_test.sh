#!/usr/bin/env bash
# Smoke test da imagem Docker do worker de prospecção — prova que o bug
# real já visto em produção ("BrowserType.launch: Executable doesn't exist
# at /home/worker/.cache/ms-playwright/...", causado pelo Chromium ser
# instalado como root num cache que o usuário `worker` nunca enxergava) não
# volta num rebuild futuro. Roda 100% local, não sobe nada em produção, não
# precisa de credencial nenhuma (PROSPECT_WORKER_KEY nem é lido — o
# container não chega a rodar worker.py de verdade, só o smoke check).
#
# Uso:
#   cd Back_end/workers/google-maps-scraper
#   bash tests/docker_smoke_test.sh

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

IMAGE_TAG="leadforge-prospect-worker:smoke-test"

echo "==> 1/3 docker build"
docker build -t "$IMAGE_TAG" .

echo ""
echo "==> 2/3 confirmando usuário não-root do container"
CONTAINER_USER=$(docker run --rm "$IMAGE_TAG" whoami)
if [ "$CONTAINER_USER" = "root" ]; then
  echo "FALHOU: container roda como root (esperado: worker)"
  exit 1
fi
echo "OK — usuário: $CONTAINER_USER"

echo ""
echo "==> 3/3 lançando Chromium dentro do container (usuário $CONTAINER_USER)"
if ! OUTPUT=$(docker run --rm -i "$IMAGE_TAG" python - < "$ROOT_DIR/tests/docker_smoke_check.py" 2>&1); then
  echo "FALHOU: smoke check do Chromium"
  echo "$OUTPUT"
  exit 1
fi
echo "$OUTPUT"

if ! echo "$OUTPUT" | grep -q "SMOKE_OK"; then
  echo "FALHOU: smoke check não reportou SMOKE_OK"
  exit 1
fi

echo ""
echo "Smoke test da imagem do worker passou."
