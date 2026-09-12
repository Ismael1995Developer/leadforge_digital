#!/bin/sh
# Entrada exclusiva do compose local. Banco vazio e descartável: aplica as
# migrations normalmente e reutiliza o seed oficial para criar o login local.
set -eu

echo "[local] Aplicando migrations em leadforge_local..."
npx prisma migrate deploy

echo "[local] Criando/atualizando usuário de teste pelo seed oficial..."
npx prisma db seed

echo "[local] Iniciando Next.js..."
exec npm start
