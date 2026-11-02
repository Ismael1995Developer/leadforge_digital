# Bug-004 — Painel sem dados: site em produção sem acesso ao NestJS (`api`)

| Campo       | Valor                                                                      |
| ----------- | -------------------------------------------------------------------------- |
| Status      | Corrigido em produção (verificado de fora em 2026-11-02)                  |
| Gravidade   | S1 (painel de produção sem dados)                                          |
| Tipo        | Ambiente (ligação `frontcode` → `leadforge_api` no deploy) + falha de detecção no healthcheck |
| Área        | infra                                                                      |
| Branch      | `fix/bug-004-painel-sem-dados-api-nest-inacessivel`                        |
| Aberto em   | 2026-10-29                                                                 |
| Relacionado | Fase 10 (#489), Feature-003 / Fase 11 (#495), imagens `88e7820f` e `11b0e686` |

## 1. Relato

Com a imagem `leadforge-digital:88e7820f` o container subia, o healthcheck e
a home respondiam 200, o Postgres estava conectado com as 147 migrations em
dia, mas as telas do painel não carregavam dados. Com a imagem `11b0e686`, o
mesmo banco, `.env` e compose voltaram a funcionar. Nenhuma exceção
conclusiva nos logs coletados. Banco intacto.

## 2. Reprodução

Com as **imagens publicadas** do commit `88e7820f` (Docker Hub), banco
`leadforge_test`, `AUTH_SECRET` descartável e um cookie
`__Secure-authjs.session-token` de um admin de teste, numa rede Docker isolada:

| Cenário                                   | `/` (o que o healthcheck testava) | `/api/painel/clientes`, `meu-dia`, `notificacoes` |
| ----------------------------------------- | --------------------------------- | ------------------------------------------------- |
| site sem host `api` na rede               | 200                               | **500**                                           |
| site + `leadforge-api` com alias `api`    | 200                               | **200 com dados**                                 |
| `api` parado em seguida                   | 200                               | **500**                                           |

Log do site nos casos 500 (o que procurar na VPS):

```
Failed to proxy http://api:4000/api/painel/notificacoes [Error: getaddrinfo ENOTFOUND api]
Failed to proxy http://api:4000/api/painel/clientes [Error: getaddrinfo EAI_AGAIN api]
```

Teste de regressão: `Back_end/infra/docker/docker-compose.test.ts`.

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| `11b0e686` (#488) é anterior à Fase 10 (#489) | Primeiro deploy com o painel desviado para o Nest foi depois dele; rollback para ela não depende do `api` |
| CD de #493, #494 e #495 | Os três builds passaram `API_NEST_PREFIXOS` (687 caracteres, 32 prefixos) e `API_NEST_URL=http://api:4000` |
| Imagens no Docker Hub | `leadforge-api` e `leadforge-digital` com tag `88e7820f…` publicadas; `:latest` de ambas = `88e7820f` |
| Código Nest de `88e7820f` local (`tsx`, `NODE_ENV=production`) | 200 com dados em clientes, notificações, meu-dia, tarefas, propostas, projetos, equipe, tickets |
| Imagem `leadforge-api:88e7820f` com `-m 384m --cpus 0.5` | Sobe em ~22 s; 20 rotas × 2 rodadas paralelas sem OOM nem reinício |
| Memória da imagem `api` ociosa | 335 MiB de 384 MiB (87%): `npm exec` 66 MB + CLI `tsx` 52 MB + Nest 259 MB + esbuild 17 MB |
| Remoção das reservas (Fase 11) | Não muda o roteamento: os rewrites são `beforeFiles` e já mandavam esses prefixos ao Nest em #489–#494 |
| Sessão no Nest | Lê o mesmo cookie `__Secure-` com `AUTH_SECRET`; tenant e espaço não dependem do `Host` trocado pelo proxy |

## 4. Causa raiz

**Mecanismo (provado):** desde a Fase 10, o build do site embute rewrites de
32 prefixos (`/api/painel/**`, `/api/pagamentos`, `/api/webhooks`,
`/api/whatsapp-webhooks`, `/api/cron`) para `http://api:4000`
(`Front_End/next.config.ts`, `desviosParaNest`). Quando o host `api` não
resolve ou não responde na rede `db_internal`, o proxy do Next devolve 500 em
toda chamada de dados. A home não passa pelo Nest, então o healthcheck do
`website` (`wget http://127.0.0.1:3000`) continuava verde.

**Hipótese (falta confirmar na VPS):** qual dos dois estados de produção
deixou o `api` inacessível.

1. O compose da VPS não tem o serviço `api` (ou o container nunca foi criado).
   O Watchtower só atualiza containers existentes, nunca cria um novo; e o
   relato "o mesmo compose funciona com a imagem anterior" é compatível com
   isso, porque `11b0e686` não precisa do `api`.
2. O `leadforge_api` existe, mas estava parado, reiniciando ou fora da rede
   `db_internal` do `frontcode`.

O código das duas imagens funciona junto; não há defeito de consulta,
autenticação, tenant ou serialização.

### Checagem somente leitura para a VPS (dono)

Rodar na pasta do compose de produção. Nenhum comando altera estado.

```sh
grep -c '^  api:' docker-compose.yml                       # 0 = compose sem o serviço api
docker ps -a --filter name=leadforge_api --format '{{.Names}} {{.Image}} {{.Status}}'
docker inspect leadforge_api --format 'OOMKilled={{.State.OOMKilled}} Restarts={{.RestartCount}} Health={{if .State.Health}}{{.State.Health.Status}}{{end}}'
docker inspect frontcode --format '{{range $n, $_ := .NetworkSettings.Networks}}{{$n}} {{end}}'
docker inspect leadforge_api --format '{{range $n, $_ := .NetworkSettings.Networks}}{{$n}} {{end}}'
docker exec frontcode wget -qO- http://api:4000/health/ready; echo " exit=$?"
docker logs --since 2026-10-29T00:30:00 frontcode 2>&1 | grep -m5 'Failed to proxy'
docker logs --tail 50 leadforge_api 2>&1
grep -E '^(IMAGE_TAG|API_IMAGE_TAG)=' .env
```

## 5. Correção

- `Back_end/infra/docker/docker-compose.yml`: o healthcheck do `website`
  passa a exigir também `http://api:4000/health/ready` (Nest no ar e banco
  respondendo) — a mesma origem do `API_NEST_URL` do build. Com o `api`
  inacessível o `frontcode` fica `unhealthy` em vez de verde. Testado dentro
  da imagem real do site: `api` parado → exit 1; `api` no ar → exit 0.
- Teste `docker-compose.test.ts`: falhou antes (healthcheck só com
  `127.0.0.1:3000`) e passa depois; amarra a URL ao `ARG API_NEST_URL` do
  `Dockerfile`.

O healthcheck só detecta; não reinicia nem impede o Watchtower de trocar a
imagem. Restabelecer o serviço é o procedimento abaixo.

### Volta para `88e7820f` (dono, na VPS)

1. Substituir o compose da VPS pelo do repositório (arquivo inteiro, como
   manda o cabeçalho dele) e manter o `.env` atual.
2. `docker compose pull api && docker compose up -d api`; esperar
   `docker ps` mostrar `leadforge_api` como `healthy`.
3. `docker exec frontcode wget -qO- http://api:4000/health/ready` → `{"status":"ok"}`.
4. Só então voltar o `IMAGE_TAG` do site e `docker compose up -d website`;
   conferir uma tela do painel com dados.

Atenção: `leadforge-digital:latest` hoje é `88e7820f`. Se o rollback foi
feito só recriando o container com a tag antiga e o `.env` continua em
`latest`, o Watchtower volta a puxar `88e7820f` sem o `api` no ar.

## 6. Alcance

- Todas as telas do painel, pagamentos, webhooks (inclusive
  `wa-sync`/`flow-message` do gateway, que chamam `http://website:3000`) e os
  crons (`/api/cron`) dependem do `api` desde a Fase 10.
- Dados: nenhum registro corrompido; chamadas falharam antes de chegar ao
  domínio. Webhooks recebidos durante a janela devolveram 500 e dependem do
  reenvio do provedor.
- Folga de memória do `api` (incluída a pedido do dono): o
  `entrypoint.api.sh` trocou `npx tsx` por `node --import tsx`. Ocioso, de
  335 MiB (87% do `mem_limit: 384m`; `npm exec` 66 MB + CLI `tsx` 52 MB +
  Nest 259 MB) para 222 MiB (58%). Com o node como PID 1, o `docker stop`
  terminava em SIGKILL (exit 137 após 10 s); `app.enableShutdownHooks()` no
  `main.ts` deixa a parada limpa (exit 0 em ~0,6 s). Validado na imagem
  publicada com o `main.ts` novo montado: rotas 200, sem sessão 401.

## 7. Andamento

| Data       | O que aconteceu                                                                 | PR |
| ---------- | ------------------------------------------------------------------------------- | -- |
| 2026-10-29 | Reproduzido com as imagens publicadas; healthcheck do `website` cobre o Nest; teste de regressão | —  |
| 2026-11-02 | Produção conferida de fora, sem login: `POST /api/pagamentos/webhook` responde `401 assinatura inválida` (resposta do Nest) e `/api/painel/*` responde `401 Não autenticado`, em vez do 500 `Failed to proxy`; o `api` está no ar e alcançável pelo site | — |
