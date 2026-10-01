#!/usr/bin/env bash
# Roda o pipeline de qualidade completo (prisma generate, format, typecheck,
# lint, test, build) e só commita/envia pro GitHub se tudo passar. Em caso de
# falha, grava um relatório em .make-reports/erros.md em vez de commitar.
#
# Uso:
#   scripts/ship.sh                  # roda tudo e, se passar, commita + push
#   scripts/ship.sh --check          # roda tudo, mas nunca commita/push (dry run)
#   scripts/ship.sh --stage=estatico # só uma fase (estatico|testes|build); nunca commita
#
# As fases rodam em ordem (estatico -> testes -> build). Se uma fase falha, as
# seguintes são puladas: um erro de lint não espera 15 min de testes e build.
# Uma fase parcial não substitui o gate completo antes de commit/push/deploy.

set -uo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

CHECK_ONLY=0
MODE="todos"
for arg in "$@"; do
  case "$arg" in
    --check) CHECK_ONLY=1 ;;
    --stage=*)
      MODE="${arg#--stage=}"
      CHECK_ONLY=1
      ;;
    *)
      echo "Opção desconhecida: $arg"
      exit 2
      ;;
  esac
done
case "$MODE" in
  todos | estatico | testes | build) ;;
  *)
    echo "Fase inválida: $MODE (use estatico, testes ou build)"
    exit 2
    ;;
esac

REPORT_DIR=".make-reports"
REPORT_FILE="$REPORT_DIR/erros.md"

# Os testes incluem integração destrutiva. Reutilizar o guard existente ANTES
# de formatar, gerar Prisma ou executar qualquer teste; nunca usar .env como fallback.
if [ "$MODE" = "todos" ] || [ "$MODE" = "testes" ]; then
  if ! npx --no-install tsx -e 'import { requireTestDatabaseUrl } from "./test/guard-database"; requireTestDatabaseUrl();'; then
    mkdir -p "$REPORT_DIR"
    printf '%s\n' '# Verificação não iniciada' '' 'Configure TEST_DATABASE_URL para um banco dedicado _test/_ci com schema aplicado. O guard de test/guard-database.ts recusou o ambiente; nenhuma etapa do pipeline foi executada.' > "$REPORT_FILE"
    echo "Pré-requisito de banco não atendido. Consulte $REPORT_FILE."
    exit 1
  fi
fi

# Passos na ordem: mais rápido/barato primeiro, build por último.
# prisma generate vem primeiro: sem ele, o typecheck acusa erro falso sempre
# que o schema.prisma mudou e o client local ficou desatualizado (o "npm run
# build" já regenera via "prisma generate && next build", mas isso é tarde
# demais pro typecheck, que roda antes).
# format usa --write (auto-fix) de propósito: evita o CI quebrar depois
# só porque um arquivo ficou desformatado (já aconteceu antes neste projeto).
PRISMA_STEP="Prisma Client (generate)|npx prisma generate"
ESTATICO_STEPS=(
  "$PRISMA_STEP"
  "Prettier (format)|npm run format"
  "TypeScript (typecheck)|npm run typecheck"
  "ESLint (lint)|npm run lint"
)
TESTES_STEPS=("Testes (vitest, gate serial)|npm run test:gate")
# "npm run build" já regenera o Prisma Client ("prisma generate && next build").
# Mesmo heap do CI e do Dockerfile (6 GB): com o padrão do Node (~2 GB), a
# checagem de tipos do next build estoura a memória e o gate falha sem erro
# de código. Um NODE_OPTIONS já definido por quem roda tem precedência.
BUILD_STEPS=("Build (next build)|NODE_OPTIONS=\"\${NODE_OPTIONS:---max-old-space-size=6144}\" npm run build")

if [ "$MODE" = "todos" ]; then
  STAGES=(estatico testes build)
else
  STAGES=("$MODE")
  # Rodando isolada, a fase de testes precisa do client atualizado com o schema.
  if [ "$MODE" = "testes" ]; then
    TESTES_STEPS=("$PRISMA_STEP" "${TESTES_STEPS[@]}")
  fi
fi

mkdir -p "$REPORT_DIR"
rm -f "$REPORT_FILE"

FAILED=0
FAILED_STEPS=()
SKIPPED_STAGES=()

run_step() {
  local name="${1%%|*}"
  local cmd="${1#*|}"
  echo ""
  echo "==> $name"
  local tmp_out
  tmp_out="$(mktemp)"
  eval "$cmd" 2>&1 | tee "$tmp_out"
  local status=${PIPESTATUS[0]}
  if [ "$status" -ne 0 ]; then
    FAILED=1
    FAILED_STEPS+=("$name")
    echo "-- FALHOU: $name"
    {
      echo "## FALHOU: $name"
      echo ""
      echo '```'
      cat "$tmp_out"
      echo '```'
      echo ""
    } >> "$REPORT_FILE"
  else
    echo "-- OK: $name"
  fi
  rm -f "$tmp_out"
}

for stage in "${STAGES[@]}"; do
  if [ "$FAILED" -ne 0 ]; then
    SKIPPED_STAGES+=("$stage")
    continue
  fi
  case "$stage" in
    estatico) steps=("${ESTATICO_STEPS[@]}") ;;
    testes) steps=("${TESTES_STEPS[@]}") ;;
    build) steps=("${BUILD_STEPS[@]}") ;;
  esac
  for step in "${steps[@]}"; do
    run_step "$step"
  done
done

if [ "$FAILED" -ne 0 ]; then
  {
    echo "# Relatório de erros — $(date '+%Y-%m-%d %H:%M:%S')"
    echo ""
    echo "Etapas que falharam: ${FAILED_STEPS[*]}"
    if [ "${#SKIPPED_STAGES[@]}" -gt 0 ]; then
      echo ""
      echo "Fases não executadas (falha anterior): ${SKIPPED_STAGES[*]}"
    fi
    echo ""
    cat "$REPORT_FILE"
  } > "${REPORT_FILE}.tmp"
  mv "${REPORT_FILE}.tmp" "$REPORT_FILE"

  echo ""
  echo "Falhas encontradas em: ${FAILED_STEPS[*]}"
  if [ "${#SKIPPED_STAGES[@]}" -gt 0 ]; then
    echo "Fases não executadas (falha anterior): ${SKIPPED_STAGES[*]}"
  fi
  echo "Relatório salvo em: $REPORT_FILE"
  echo "Nada foi commitado."
  exit 1
fi

rm -f "$REPORT_FILE"
rmdir "$REPORT_DIR" 2>/dev/null || true

if [ "$MODE" != "todos" ]; then
  echo ""
  echo "Fase '$MODE' passou. Não substitui o make check completo antes de commit/push/deploy."
  exit 0
fi

echo ""
echo "Tudo passou: prisma generate, format, typecheck, lint, test e build."

if [ "$CHECK_ONLY" -eq 1 ]; then
  echo "Modo --check: não commita nem envia pro GitHub."
  exit 0
fi

# Nunca commita/publica direto na branch principal: o fluxo é branch -> PR ->
# merge, e o CI só roda no push pra main (ver CLAUDE.md). Sem esta trava, um
# "make ship" rodado sem querer na main empurraria o commit direto pro
# repositório publicado.
CURRENT_BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [ "$CURRENT_BRANCH" = "main" ] || [ "$CURRENT_BRANCH" = "master" ]; then
  echo ""
  echo "Você está na branch '$CURRENT_BRANCH' — o ship não commita direto nela."
  echo "Crie uma branch antes:  git checkout -b minha-alteracao"
  echo "As verificações passaram; nada foi commitado."
  exit 1
fi

if [ -z "$(git status --porcelain)" ]; then
  echo "Nada para commitar (working tree limpa)."
  exit 0
fi

git add -A
echo ""
git status --short

echo ""
read -r -p "Mensagem do commit: " COMMIT_MSG
if [ -z "$COMMIT_MSG" ]; then
  echo "Commit cancelado (mensagem vazia). As alterações continuam staged."
  exit 0
fi

git commit -m "$COMMIT_MSG"

if git rev-parse --abbrev-ref --symbolic-full-name '@{u}' >/dev/null 2>&1; then
  git push
else
  git push -u origin "$CURRENT_BRANCH"
fi
