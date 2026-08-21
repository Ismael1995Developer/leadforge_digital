#!/bin/sh
# Aplica as migrations do Postgres a cada boot do container (`prisma migrate
# deploy`) — banco de produção baselinado com `migrate resolve --applied`
# (P0 Prisma, 2026-08-23); antes disso o boot rodava `prisma db push`, sem
# histórico de migration nenhum (ver docstring de
# scripts/repair-production-data.ts pro contexto de por que isso mudou).
#
# Retry curto (5x, 5s) cobre só o banco ainda não estar de pé no boot — nunca
# uma 2ª chance pra migration com erro de verdade. Qualquer falha real de
# `migrate deploy` (SQL inválido, drift, migration pendente com problema)
# interrompe o entrypoint com `exit 1`: a app NUNCA sobe com uma migration
# falhada ou pendente.
set -u

echo "[entrypoint] Aplicando migrations (prisma migrate deploy)..."
i=1
while [ "$i" -le 5 ]; do
  if npx prisma migrate deploy; then
    echo "[entrypoint] Migrations em dia."
    break
  fi
  if [ "$i" -eq 5 ]; then
    echo "[entrypoint] ERRO: migrate deploy falhou após $i tentativas — app NÃO vai subir."
    exit 1
  fi
  echo "[entrypoint] Tentativa $i/5 falhou (banco indisponível?). Aguardando 5s..."
  i=$((i + 1))
  sleep 5
done

echo "[entrypoint] Iniciando Next..."
exec npm start
