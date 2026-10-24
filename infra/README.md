# infra

Infraestrutura de produção:

- `docker/Dockerfile` — imagem do app (copia `database/` para rodar as migrations)
- `docker/entrypoint.sh` — aplica predeploy + `prisma migrate deploy` e sobe o Next
- `docker/entrypoint.local.sh` — variante do ambiente local de prospecção
- `docker/docker-compose.yml` — compose da VPS

Ficam **na raiz** de propósito: `docker-compose.dev.yml`, `docker-compose.local.yml`
(mover mudaria o nome do projeto e orfanaria o volume do Postgres de dev) e
`.github/` (o GitHub só lê workflows ali).

Deploy é manual e separado: `main.yml` (`workflow_dispatch`).
