# Dockerfile (run Next as Node app — compatível com builds padrão)
FROM node:20-alpine AS builder
WORKDIR /app

# tools for some native deps if needed
RUN apk add --no-cache python3 make g++ bash

# copy lockfiles first for caching
COPY package*.json ./
RUN npm ci --prefer-offline --no-audit --maxsockets=1

# copy sources and build
COPY . .
# Definir variável para indicar que estamos em Docker durante o build
ENV DOCKER=true
# NEXT_PUBLIC_* precisa estar presente NO BUILD (o Next inlina no bundle do
# client). A chave pública do Mercado Pago (Payment Brick) vem como build-arg
# do workflow. É pública por natureza (aparece no navegador), mas passa por
# secret do GitHub pra ficar fácil de trocar/rotacionar.
ARG NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY
ENV NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY=$NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY
RUN npm run build

# -------- runtime image --------
FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

# Diretório de uploads (montado como volume persistente no docker-compose).
ENV UPLOAD_DIR=/app/uploads

# Variáveis de ambiente para otimização
ENV NEXT_PRIVATE_BUILD_WORKER_COUNT=1
ENV NODE_OPTIONS="--max-old-space-size=256"

# wget para healthcheck + openssl para o Prisma detectar a versão correta
RUN apk add --no-cache wget openssl

# copy production-needed artifacts from builder
COPY --from=builder /app/package*.json ./
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/public ./public
COPY --from=builder /app/prisma ./prisma

# Entrypoint sincroniza o schema (prisma db push) antes de subir o Next.
# sed remove CR caso o arquivo venha com CRLF (editado no Windows).
COPY docker/entrypoint.sh ./entrypoint.sh
RUN sed -i 's/\r$//' ./entrypoint.sh && chmod +x ./entrypoint.sh

EXPOSE 3000

# Sincroniza schema + sobe o Next (ver docker/entrypoint.sh)
CMD ["./entrypoint.sh"]

