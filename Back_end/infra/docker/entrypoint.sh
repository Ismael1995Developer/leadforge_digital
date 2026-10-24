#!/bin/sh
# Aplica as migrations do Postgres a cada boot do container (`prisma migrate
# deploy`) — banco de produção baselinado com `migrate resolve --applied`
# (P0 Prisma, 2026-08-23); antes disso o boot rodava `prisma db push`, sem
# histórico de migration nenhum (ver docstring de
# scripts/repair-production-data.ts pro contexto de por que isso mudou).
#
# Retry curto (5x, 5s) cobre só o banco ainda não estar de pé no boot — nunca
# uma 2ª chance pra migration com erro de verdade. Qualquer falha real
# (SQL inválido, drift, migration pendente com problema) interrompe o
# entrypoint com `exit 1`: a app NUNCA sobe com uma migration falhada ou
# pendente.
set -u

# --- PREDEPLOY temporário de compatibilidade PR10 (2026-09-05) -----------
# A migration `20260905012831_meeting_legacy_tenant_backfill` já está
# aplicada no banco de dev e commitada na main — CLAUDE.md proíbe editar o
# `.sql` de uma migration já aplicada (mudaria o checksum, quebrando
# `migrate deploy` em qualquer banco que já a tenha registrado). Prisma
# 5.22 não envolve `migrate deploy` numa transação implícita (confirmado
# na doc oficial), então rodar essa migration crua via `migrate deploy`
# arriscaria deixar produção parcialmente migrada se o assertion
# fail-closed disparar, além de gravar um registro FAILED em
# `_prisma_migrations` que exigiria `prisma migrate resolve` pra destravar
# — comando que este projeto nunca usa.
#
# Solução: rodar o CONTEÚDO ORIGINAL do arquivo (sem alterá-lo) antes do
# `migrate deploy`, envolvido num `BEGIN`/`COMMIT` construído aqui via
# `prisma db execute` — que executa SQL direto, sem tocar
# `_prisma_migrations`. Se o assertion disparar, o Postgres desfaz os dois
# UPDATEs (rollback real) e o `db execute` sai com erro. Se tiver sucesso
# (ou já estiver tudo corrigido — os predicados são idempotentes, rodar de
# novo não muda nada), o `migrate deploy` seguinte aplica a MESMA migration
# original como no-op e grava o checksum de sempre em `_prisma_migrations`
# — nenhum histórico é reescrito.
#
# Remover este bloco (e só ele) num PR separado depois que produção
# confirmar `20260905012831_meeting_legacy_tenant_backfill` como
# APPLIED_SUCCESS em `_prisma_migrations` pela primeira vez.
LEGACY_BACKFILL_SQL="./Back_end/database/migrations/20260905012831_meeting_legacy_tenant_backfill/migration.sql"

run_legacy_tenant_predeploy() {
  if [ ! -f "$LEGACY_BACKFILL_SQL" ]; then
    # Arquivo removido num futuro cleanup — nada a fazer.
    return 0
  fi
  {
    echo "BEGIN;"
    cat "$LEGACY_BACKFILL_SQL"
    echo "COMMIT;"
  } | npx prisma db execute --stdin --schema Back_end/database/schema.prisma
}
# --- fim do predeploy temporário -------------------------------------------

# Predeploy e migrate deploy rodam na MESMA tentativa do MESMO retry — não é
# um segundo sistema de retry: se o predeploy falhar (banco ainda de pé,
# mismatch ambíguo, ou qualquer outro erro), o `&&` já pula o `migrate
# deploy` nesta tentativa (fail-closed, nunca aplica migrations parciais); o
# predeploy é idempotente, então repeti-lo a cada tentativa é seguro.
echo "[entrypoint] Aplicando predeploy + migrations (prisma migrate deploy)..."
i=1
while [ "$i" -le 5 ]; do
  if run_legacy_tenant_predeploy && npx prisma migrate deploy; then
    echo "[entrypoint] Migrations em dia."
    break
  fi
  if [ "$i" -eq 5 ]; then
    echo "[entrypoint] ERRO: predeploy ou migrate deploy falharam após $i tentativas — app NÃO vai subir."
    exit 1
  fi
  echo "[entrypoint] Tentativa $i/5 falhou (banco indisponível, mismatch ambíguo, ou erro de migration). Aguardando 5s..."
  i=$((i + 1))
  sleep 5
done

echo "[entrypoint] Iniciando Next..."
exec npm start
