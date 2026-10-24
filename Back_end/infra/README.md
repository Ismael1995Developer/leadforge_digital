# infra

Infraestrutura do backend:

- `docker/Dockerfile` — imagem do app (copia `Back_end/database/` para rodar as migrations)
- `docker/entrypoint.sh` — aplica predeploy + `prisma migrate deploy` e sobe o Next
- `docker/entrypoint.local.sh` — variante do ambiente local de prospecção
- `docker/docker-compose.yml` — compose da VPS
- `docker-compose.local.yml` — ambiente local de prospecção
  (`make prospect-local-up`). Tem `name: leadforge-prospect-local` fixo, então
  os volumes `leadforge-prospect-local_*` continuam os mesmos em qualquer pasta;
  os caminhos internos são relativos a esta pasta.

Ficam **na raiz** de propósito:

- `docker-compose.dev.yml` — não tem `name:`, e o Postgres de desenvolvimento
  em uso (`leadforge_db_dev`) nem nasceu dele: foi criado pelo projeto Compose
  `personal-portfolio`, volume `personal-portfolio_postgres_data`. Mover ou dar
  nome ao arquivo arriscaria recriar o contêiner — gerencie-o com
  `docker start`/`docker stop`.
- `.github/` — o GitHub só lê workflows ali.

Deploy é manual e separado: `main.yml` (`workflow_dispatch`).
