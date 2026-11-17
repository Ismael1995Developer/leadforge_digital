# infra

Infraestrutura do backend:

- `docker/Dockerfile` — imagem do Next/website (migrations + `API_NEST_*` no build)
- `docker/Dockerfile.api` — imagem do NestJS (`leadforge-api`, Fase 10)
- `docker/entrypoint.sh` — aplica predeploy + `prisma migrate deploy` e sobe o Next
- `docker/entrypoint.api.sh` — sobe o Nest (`tsx`); sem migrate
- `docker/entrypoint.local.sh` — variante do ambiente local de prospecção
- `docker/docker-compose.yml` — compose da VPS (`website` + `api` + postgres + …)
- `nest-api-prefixos.txt` — prefixos desviados (`API_NEST_PREFIXOS` no CD)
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

O CI roda no push da branch (`ci.yml`). O deploy (`main.yml`) roda sozinho a
cada merge na `main`, e também por `workflow_dispatch`; o portão `ci-verde` só
libera código cuja árvore passou no CI do PR (Feature-040).
