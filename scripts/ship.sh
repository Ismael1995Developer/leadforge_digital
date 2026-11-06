#!/usr/bin/env bash
# Roda o pipeline de qualidade em dois níveis e só commita/envia pro GitHub se
# tudo passar. Em caso de falha, grava um relatório em .make-reports/erros.md
# em vez de commitar.
#
#   check-fast  prisma generate, prettier --write, tsc, ESLint, trava de SMTP,
#               testes unitários. Sem banco, sem Docker, sem build.
#   check-full  schema Prisma (validate, migrations em dia, drift), testes de
#               integração (serial) e next build. Só vale sobre a MESMA revisão
#               que o check-fast aprovou (scripts/gate-fingerprint.sh).
#   check       check-fast -> check-full.
#
# Uso:
#   scripts/ship.sh                  # roda tudo e, se passar, commita + push
#   scripts/ship.sh --check          # roda tudo, mas nunca commita/push (dry run)
#   scripts/ship.sh --stage=fast     # só o check-fast; nunca commita
#   scripts/ship.sh --stage=full     # só o check-full; nunca commita
#   scripts/ship.sh --stage=estatico # fase isolada (estatico|testes|build); nunca commita
#
# As fases rodam em ordem. Se uma falha, as seguintes são puladas: um erro de
# lint não espera 15 min de testes e build. Uma fase parcial não substitui o
# gate completo antes de commit/push/deploy (docs/politica-de-validacao.md).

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
  todos | fast | full | estatico | testes | build) ;;
  *)
    echo "Fase inválida: $MODE (use fast, full, estatico, testes ou build)"
    exit 2
    ;;
esac

REPORT_DIR=".make-reports"
REPORT_FILE="$REPORT_DIR/erros.md"

# Impressão digital da revisão: prova que o check-full roda sobre os mesmos
# arquivos que o check-fast aprovou.
# shellcheck source=scripts/gate-fingerprint.sh
source "$ROOT_DIR/scripts/gate-fingerprint.sh"
# Trava de gitlink: repositório aninhado não entra no commit (Bug-017).
# shellcheck source=scripts/guard-gitlinks.sh
source "$ROOT_DIR/scripts/guard-gitlinks.sh"

# Versão de Node de referência (a do CI e do Dockerfile). Diferença só avisa:
# nada nos testes exige a mesma major, e o aviso não reprova o gate.
NODE_REFERENCIA=20
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo "?")"
NODE_AVISO=""
if [ "$NODE_MAJOR" != "$NODE_REFERENCIA" ]; then
  NODE_AVISO="AVISO: Node $NODE_MAJOR local; o CI e a imagem usam Node $NODE_REFERENCIA. O resultado aqui pode divergir do CI."
fi

# Os testes incluem integração destrutiva. Reutilizar o guard existente ANTES
# de formatar, gerar Prisma ou executar qualquer teste; nunca usar .env como fallback.
if [ "$MODE" = "todos" ] || [ "$MODE" = "testes" ] || [ "$MODE" = "full" ]; then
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
# No CI (CI=true, definido pelo GitHub Actions) é só --check: o gate valida o
# commit como ele é, sem corrigir arquivo no meio da validação.
# typecheck com o mesmo heap do build: o tsc do projeto chega perto do padrão
# do Node (OOM intermitente, exit 134, no runner e com .next/types local).
PRISMA_STEP="Prisma Client (generate)|npx prisma generate"
FORMAT_STEP="Prettier (format)|npm run format"
if [ "${CI:-}" = "true" ]; then
  FORMAT_STEP="Prettier (format:check)|npm run format:check"
fi
ESTATICO_STEPS=(
  "$PRISMA_STEP"
  "$FORMAT_STEP"
  "TypeScript (typecheck)|NODE_OPTIONS=\"\${NODE_OPTIONS:---max-old-space-size=6144}\" npm run typecheck"
  "ESLint (lint)|npm run lint"
)
TESTES_STEPS=("Testes (vitest, gate serial)|npm run test:gate")

# check-fast, parte 2: a trava de SMTP vem antes de qualquer suíte
# (docs/politica-de-validacao.md) e a suíte unitária roda sem banco. O selo da
# revisão só é gravado depois do último passo que altera arquivos (prettier).
SMTP_GUARD_CMD="npx vitest run test/guard-smtp.test.ts Back_end/src/lib/email/smtp-guard.test.ts Back_end/src/lib/email/sender.reset-modules.test.ts"
UNITARIOS_STEPS=(
  "Trava de SMTP (guard)|$SMTP_GUARD_CMD"
  "Testes unitários (vitest)|npm run test:gate:unit"
  "Revisão aprovada no check-fast (selo)|gate_fast_record"
)

# check-full. O banco é o de teste (o guard já recusou qualquer outro) e o
# DATABASE_URL é forçado para ele: sem isso o Prisma leria o .env (dev).
# Nada aqui grava no banco: validate, status e diff são só leitura.
prisma_drift_check() {
  DATABASE_URL="$TEST_DATABASE_URL" npx prisma migrate diff \
    --from-url "$TEST_DATABASE_URL" --to-schema-datamodel Back_end/database/schema.prisma --exit-code
  local rc=$?
  if [ "$rc" -eq 2 ]; then
    echo ""
    echo "O schema.prisma tem mudança que as migrations não produzem (acima)."
    echo "Crie a migration (prisma migrate dev) e aplique no banco de teste"
    echo "(make local-migrate-test). Comentário e formatação não causam isto."
    return 1
  fi
  return "$rc"
}
VERIFICACAO_STEPS=(
  "Prisma schema (validate)|DATABASE_URL=\"\$TEST_DATABASE_URL\" npx prisma validate"
  "Migrations aplicadas no banco de teste (status)|DATABASE_URL=\"\$TEST_DATABASE_URL\" npx prisma migrate status"
  "Schema × migrations (drift)|prisma_drift_check"
)
INTEGRACAO_STEPS=("Testes de integração (vitest, serial)|npm run test:gate:integration")
CONFIRMA_STEPS=("Revisão inalterada durante o check-full|gate_fast_confirm")
# "npm run build" já regenera o Prisma Client ("prisma generate && next build").
# Mesmo heap do CI e do Dockerfile (6 GB): com o padrão do Node (~2 GB), a
# checagem de tipos do next build estoura a memória e o gate falha sem erro
# de código. Um NODE_OPTIONS já definido por quem roda tem precedência.
BUILD_STEPS=("Build (next build)|NODE_OPTIONS=\"\${NODE_OPTIONS:---max-old-space-size=6144}\" npm run build")

FULL_STAGES=(verificacao integracao build confirma)
FAST_REUSADO=0
case "$MODE" in
  todos) STAGES=(estatico unitarios "${FULL_STAGES[@]}") ;;
  fast) STAGES=(estatico unitarios) ;;
  full)
    # O check-fast já aprovou estes mesmos arquivos? Então não repete.
    if gate_fast_valid; then
      FAST_REUSADO=1
      STAGES=("${FULL_STAGES[@]}")
    else
      STAGES=(estatico unitarios "${FULL_STAGES[@]}")
    fi
    ;;
  *)
    STAGES=("$MODE")
    # Rodando isolada, a fase de testes precisa do client atualizado com o schema.
    if [ "$MODE" = "testes" ]; then
      TESTES_STEPS=("$PRISMA_STEP" "${TESTES_STEPS[@]}")
    fi
    ;;
esac

# Um novo check-fast invalida o selo antigo antes de mexer em qualquer arquivo.
case " ${STAGES[*]} " in *" unitarios "*) gate_fast_clear ;; esac

[ -n "$NODE_AVISO" ] && echo "$NODE_AVISO"
[ "$FAST_REUSADO" -eq 1 ] && echo "check-fast já aprovado para estes mesmos arquivos: não será repetido."

mkdir -p "$REPORT_DIR"
rm -f "$REPORT_FILE"

FAILED=0
FAILED_STEPS=()
SKIPPED_STAGES=()
SUMMARY=()
GATE_START=$SECONDS

print_summary() {
  echo ""
  echo "Resultado consolidado (duração por etapa):"
  local line
  for line in "${SUMMARY[@]}"; do
    echo "  $line"
  done
  echo "  Total: $((SECONDS - GATE_START))s"
  [ -n "$NODE_AVISO" ] && echo "  $NODE_AVISO"
  # No GitHub Actions, o mesmo resumo vai para a página da execução.
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    {
      echo "### Gate: ${MODE}"
      echo ""
      for line in "${SUMMARY[@]}"; do
        echo "- \`$line\`"
      done
      echo "- Total: $((SECONDS - GATE_START))s"
    } >>"$GITHUB_STEP_SUMMARY"
  fi
  return 0
}

run_step() {
  local name="${1%%|*}"
  local cmd="${1#*|}"
  echo ""
  echo "==> $name"
  local tmp_out started
  tmp_out="$(mktemp)"
  started=$SECONDS
  eval "$cmd" 2>&1 | tee "$tmp_out"
  local status=${PIPESTATUS[0]}
  local elapsed=$((SECONDS - started))
  if [ "$status" -ne 0 ]; then
    FAILED=1
    FAILED_STEPS+=("$name")
    SUMMARY+=("FALHOU ${elapsed}s  $name")
    echo "-- FALHOU: $name (${elapsed}s)"
    {
      echo "## FALHOU: $name"
      echo ""
      echo '```'
      cat "$tmp_out"
      echo '```'
      echo ""
    } >> "$REPORT_FILE"
  else
    SUMMARY+=("OK     ${elapsed}s  $name")
    echo "-- OK: $name (${elapsed}s)"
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
    unitarios) steps=("${UNITARIOS_STEPS[@]}") ;;
    verificacao) steps=("${VERIFICACAO_STEPS[@]}") ;;
    integracao) steps=("${INTEGRACAO_STEPS[@]}") ;;
    confirma) steps=("${CONFIRMA_STEPS[@]}") ;;
    testes) steps=("${TESTES_STEPS[@]}") ;;
    build) steps=("${BUILD_STEPS[@]}") ;;
  esac
  for step in "${steps[@]}"; do
    run_step "$step"
    # Só a análise estática junta todos os erros num relatório. Nas demais, um
    # passo que falha impede o seguinte (a trava de SMTP antes da suíte; o
    # status de migrations antes do drift), sem gastar tempo em ruído.
    if [ "$FAILED" -ne 0 ] && [ "$stage" != "estatico" ]; then break; fi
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
  print_summary
  echo "Nada foi commitado."
  exit 1
fi

rm -f "$REPORT_FILE"
rmdir "$REPORT_DIR" 2>/dev/null || true

print_summary

if [ "$MODE" = "full" ]; then
  echo ""
  echo "check-full passou sobre os mesmos arquivos do check-fast: equivale ao make check."
  exit 0
fi

if [ "$MODE" != "todos" ]; then
  echo ""
  echo "Fase '$MODE' passou. Não substitui o make check completo antes de commit/push/deploy."
  exit 0
fi

echo ""
echo "Tudo passou: check-fast (prisma generate, format, typecheck, lint, SMTP, unitários) e check-full (schema, integração, build)."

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

# Antes de tocar o índice: repositório Git aninhado viraria gitlink no
# `git add -A` e seguiria no commit e no push com só um aviso do Git.
guard_gitlinks || exit 1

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
