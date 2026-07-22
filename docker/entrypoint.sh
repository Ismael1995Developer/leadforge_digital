#!/bin/sh
# Sincroniza o schema do Postgres a cada boot do container.
# Workflow do projeto = `prisma db push` (sem pasta de migrations).
# Idempotente: no-op quando já está em sync (~300ms). Assim CADA deploy aplica
# mudanças de schema sozinho — nunca mais precisa rodar db push na mão na VPS.
#
# Sem --accept-data-loss de propósito: mudanças aditivas aplicam; mudanças
# destrutivas FALHAM (trava de segurança) em vez de apagar dados.
# Exceção OPT-IN: exporte PRISMA_ACCEPT_DATA_LOSS=1 no compose para UM deploy
# que precisa passar por um aviso do prisma (ex.: trocar índice único — caso
# do PricingSettings por espaço em 2026-07-22) e remova depois.
set -u

PUSH_FLAGS="--skip-generate"
if [ "${PRISMA_ACCEPT_DATA_LOSS:-0}" = "1" ]; then
  echo "[entrypoint] PRISMA_ACCEPT_DATA_LOSS=1 — aplicando com --accept-data-loss."
  PUSH_FLAGS="$PUSH_FLAGS --accept-data-loss"
fi

echo "[entrypoint] Sincronizando schema (prisma db push)..."
i=1
while [ "$i" -le 5 ]; do
  if npx prisma db push $PUSH_FLAGS; then
    echo "[entrypoint] Schema em sync."
    break
  fi
  echo "[entrypoint] Tentativa $i/5 falhou (banco indisponível?). Aguardando 5s..."
  i=$((i + 1))
  sleep 5
done

if [ "$i" -gt 5 ]; then
  echo "[entrypoint] AVISO: schema não sincronizado; subindo a app mesmo assim."
fi

echo "[entrypoint] Iniciando Next..."
exec npm start
