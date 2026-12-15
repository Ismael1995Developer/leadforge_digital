# Dockerfile (run Next as Node app — compatível com builds padrão)
FROM node:24-alpine AS builder
WORKDIR /app

# tools for some native deps if needed
RUN apk add --no-cache python3 make g++ bash openssl

# copy lockfiles first for caching
COPY package*.json ./
RUN npm ci --prefer-offline --no-audit --maxsockets=1

# copy sources and build
COPY . .
# Definir variável para indicar que estamos em Docker durante o build
ENV DOCKER=true
# NEXT_PUBLIC_* precisa estar presente NO BUILD (o Next inlina no bundle do
# client) — colocar só no .env da VPS não tem efeito nenhum, porque o build
# roda no GitHub Actions, que não enxerga aquele .env. São públicas por
# natureza (aparecem no navegador/HTML), mas passam por secret do GitHub pra
# ficar fácil de trocar/rotacionar sem editar código.
ARG NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY
ENV NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY=$NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY
ARG NEXT_PUBLIC_GA_ID
ENV NEXT_PUBLIC_GA_ID=$NEXT_PUBLIC_GA_ID
ARG NEXT_PUBLIC_META_PIXEL_ID
ENV NEXT_PUBLIC_META_PIXEL_ID=$NEXT_PUBLIC_META_PIXEL_ID
ARG NEXT_PUBLIC_UMAMI_WEBSITE_ID
ENV NEXT_PUBLIC_UMAMI_WEBSITE_ID=$NEXT_PUBLIC_UMAMI_WEBSITE_ID
ARG NEXT_PUBLIC_GOOGLE_SEARCH_CONSOLE
ENV NEXT_PUBLIC_GOOGLE_SEARCH_CONSOLE=$NEXT_PUBLIC_GOOGLE_SEARCH_CONSOLE
ARG NEXT_PUBLIC_BING_VERIFICATION
ENV NEXT_PUBLIC_BING_VERIFICATION=$NEXT_PUBLIC_BING_VERIFICATION
ARG NEXT_PUBLIC_YANDEX_VERIFICATION
ENV NEXT_PUBLIC_YANDEX_VERIFICATION=$NEXT_PUBLIC_YANDEX_VERIFICATION
ARG NEXT_PUBLIC_FACEBOOK_VERIFICATION
ENV NEXT_PUBLIC_FACEBOOK_VERIFICATION=$NEXT_PUBLIC_FACEBOOK_VERIFICATION
# Desvio Next → Nest (Fase 10). Rewrites são avaliados no BUILD.
# Padrão: api na rede interna do compose. Lista vazia = nenhum desvio.
ARG API_NEST_URL=http://api:4000
ENV API_NEST_URL=$API_NEST_URL
ARG API_NEST_PREFIXOS=
ENV API_NEST_PREFIXOS=$API_NEST_PREFIXOS
# next build type-check estoura o heap padrão (~2 GB) neste monólito.
ENV NODE_OPTIONS="--max-old-space-size=6144"
RUN npm run build

# -------- runtime image --------
FROM node:24-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

# SEC-009: IP do cliente só pelo X-Real-IP que o proxy reverso grava (ele
# resolve o IP real pelas faixas da Cloudflare). O .env pode sobrescrever.
ENV TRUSTED_PROXY=x-real-ip

# Diretório de uploads (montado como volume persistente no docker-compose).
ENV UPLOAD_DIR=/app/uploads

# Variáveis de ambiente para otimização
ENV NEXT_PRIVATE_BUILD_WORKER_COUNT=1
ENV NODE_OPTIONS="--max-old-space-size=256"

# wget para healthcheck + openssl para o Prisma detectar a versão correta
RUN apk add --no-cache wget openssl

# copy production-needed artifacts from builder
COPY --from=builder /app/package*.json ./
COPY --from=builder --chown=node:node /app/Front_End/.next ./Front_End/.next
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/Front_End/public ./Front_End/public
COPY --from=builder /app/Back_end/database ./Back_end/database

# Entrypoint aplica as migrations (prisma migrate deploy) antes de subir o
# Next. sed remove CR caso o arquivo venha com CRLF (editado no Windows).
COPY Back_end/infra/docker/entrypoint.sh ./entrypoint.sh
RUN sed -i 's/\r$//' ./entrypoint.sh && chmod +x ./entrypoint.sh

# SEC-006 (Feature-069.4): o processo roda como `node` (uid 1000), nunca root.
# Código e node_modules ficam com o root (só leitura para o processo); só
# uploads, logs e o cache do Next são graváveis. Volumes antigos criados por
# root precisam do ajuste único de dono na VPS (docs/padroes-infraestrutura.md).
RUN mkdir -p /app/uploads /app/logs && chown node:node /app/uploads /app/logs
USER node

EXPOSE 3000

# Aplica migrations + sobe o Next (ver Back_end/infra/docker/entrypoint.sh)
CMD ["./entrypoint.sh"]
