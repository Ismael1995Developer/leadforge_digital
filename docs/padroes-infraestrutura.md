# Padrão de infraestrutura — LeadForge

Docker, Compose, CI/CD, ambientes, recursos, observabilidade, backup e
rollback. Complementa, sem repetir:

- `CLAUDE.md`: secrets, migrations (`migrate dev`, nunca `db push` em banco
  compartilhado; destrutiva em etapas), Git e fluxo de CI;
- `docs/politica-de-validacao.md`: quando rodar cada gate;
- `cybersecurity/padrao-de-seguranca.md`, seção 10: dependências e infra;
- `Back_end/infra/README.md` e os comentários de
  `Back_end/infra/docker/docker-compose.yml`, que explicam cada serviço.

Caso que motivou este documento: `docs/bugs/Bug-004-painel-sem-dados-api-nest-inacessivel.md`.

Para publicar ou reverter o login com Google entre LeadForge e LegisPro, seguir a ordem das flags, o backfill e os critérios de homologação do [checklist da Feature-076](features/Feature-076-login-social.md#checklist-da-0769-para-a-forge).

## Mapa atual

| Peça            | Onde                                                          | Imagem / origem                                     |
| --------------- | ------------------------------------------------------------- | --------------------------------------------------- |
| Site + painel   | serviço `website`, container `frontcode`                      | `leadforge-digital` (`Back_end/infra/docker/Dockerfile`) |
| API NestJS      | serviço `api`, container `leadforge_api`                      | `leadforge-api` (`Dockerfile.api`)                  |
| Banco           | `postgres` (16-alpine), só na rede interna                    | oficial                                             |
| WhatsApp        | `wpp-gateway`                                                 | `gateway.yml`                                       |
| Prospecção      | `prospect-scraper-worker`, sem `.env` de propósito            | `prospect-scraper-worker.yml`                       |
| Build e publish | `.github/workflows/main.yml` (push na `main` + manual)        | tags `:latest` e `:<sha>`                           |
| Atualização     | Watchtower na VPS, pelos rótulos dos containers               | —                                                   |

Na VPS, desde a reorganização de 23/11/2026, o compose de produção (site, API, Postgres, wpp-gateway, worker, umami) fica em `/srv/sistemas/leadforge` (antes `/opt/projects/static-sites/personal-portfolio/frontcode`). O n8n fica em `/srv/sistemas/leadforge/n8n`. Os projetos Compose têm `name:` fixo; rode `docker compose` a partir da pasta nova. Backups em `/srv/backups` (manuais em `/srv/backups/manual/<app>/`, antigos em `/srv/backups/antigos/`). O Watchtower global permanece em `/opt/projects/watchtower`.

## Obrigatório

### Imagens e build

1. **Variável de build é diferente de variável de execução.** `NEXT_PUBLIC_*`
   e `API_NEST_URL`/`API_NEST_PREFIXOS` são embutidas no `next build`
   (`Dockerfile`, `main.yml`). Mudar o `.env` da VPS não as altera: exige
   novo build.
2. **Toda imagem publicada tem duas tags:** `:<sha>` (imutável, a que se usa
   para rollback e diagnóstico) e `:latest` (a que o Watchtower acompanha).
   Comparar o digest das duas é como se confirma o que está em produção
   (`docker buildx imagetools inspect`).
3. **Dependência nova entre serviços exige que o serviço exista antes do
   deploy da imagem que depende dele.** O Watchtower só atualiza containers
   que já existem: não cria serviço novo, não aplica mudança de compose e
   ignora `depends_on`. Serviço novo ou compose alterado é passo manual do
   dono, feito antes, e registrado no PR.
4. Imagem roda **um processo por container**, iniciado com `exec` para
   receber o SIGTERM. Node como PID 1 precisa tratar o sinal (no Nest,
   `app.enableShutdownHooks()` em `Back_end/src/main.ts`); sem isso o
   `docker stop` termina em SIGKILL depois de 10 s.
   O processo **nunca roda como root** (SEC-006, Feature-069.4): `USER node`
   (uid 1000) no estágio final das imagens do site, da API e do gateway.
   Código e `node_modules` ficam com o root (só leitura para o processo);
   graváveis são só `uploads/`, `logs/`, o cache do Next e as sessões do
   WhatsApp.

### Compose, rede e volumes

5. **O compose de produção é substituído inteiro**, nunca anexado (cabeçalho
   de `docker-compose.yml`). Antes de substituir, compare com o da VPS e
   confira **nomes de volume e de rede**: nome diferente aponta o serviço para
   um volume vazio.
6. **Rede:** só o `website` fica na rede pública do proxy (`npm_default`);
   banco, `api`, gateway e worker só em `db_internal`. Nenhum serviço interno
   publica porta no host.
7. **Volumes nomeados para o que precisa sobreviver ao deploy**:
   `postgres_data`, `leadforge_uploads`, `leadforge_logs`, `wpp_sessions`.
   Quem grava upload ou log monta o mesmo volume (`website` e `api` montam
   `leadforge_uploads` e `leadforge_logs`). `wpp_sessions` guarda as
   credenciais do WhatsApp: perder o volume obriga a ler o QR de novo.
   **Dono dos volumes:** `leadforge_uploads`, `leadforge_logs` e
   `wpp_sessions` pertencem ao uid 1000. Volume criado quando os containers
   rodavam como root (antes da Feature-069) precisa, **uma vez e antes** da
   primeira imagem sem root, do ajuste de dono na VPS (o nome real do volume
   tem o prefixo do projeto Compose; confira com `docker volume ls`):

       docker volume ls | grep -E 'leadforge_uploads|leadforge_logs|wpp_sessions'
       docker run --rm -v <volume>:/d alpine chown -R 1000:1000 /d

   Feito com os containers antigos ainda no ar, não causa parada: o root
   continua gravando em arquivo de qualquer dono. Sem o ajuste, a imagem nova
   sobe, mas upload, log e a sessão do WhatsApp falham com `Permission denied`.
8. Não renomeie o container `frontcode`: o proxy aponta para ele pelo nome.

### Variáveis, secrets e permissões

9. Segredo só em variável de ambiente (`CLAUDE.md`). O `.env` de produção é
   compartilhado pelos serviços que precisam dele; serviço exposto a conteúdo
   de terceiros não recebe o `.env` inteiro (modelo:
   `prospect-scraper-worker`, com cada variável explícita).
10. Variável nova entra em `env.example` com comentário e valor de exemplo
    seguro, no mesmo PR que passa a lê-la. Nome com sinônimo (ex.:
    `AUTH_SECRET` × `NEXTAUTH_SECRET`) é lido pelo mesmo nome em todos os
    serviços: o Nest lê só `AUTH_SECRET`.
11. O workflow tem a menor permissão que basta (`permissions: contents:
    read` no `ci.yml`); secret do GitHub só no passo que o usa.

### Ambientes isolados

12. **Desenvolvimento:** `leadforge_dev` tem dados reais e não é descartável.
    Migration nele só por `migrate deploy`, depois de backup.
13. **Teste:** banco dedicado `_test`/`_ci`, barrado pelo
    `test/guard-database.ts`; nenhum teste alcança dev, produção, SMTP real
    ou serviço externo (`docs/politica-de-validacao.md`).
14. **Produção:** nada de teste, seed nem script de reparo sem script
    revisado e aprovação do dono (`docs/bugs/README.md`, regra 5). Leitura de
    banco e log de produção vai como script **somente leitura** para o dono
    rodar.

### Healthcheck e observabilidade

15. **Healthcheck testa o que o usuário precisa, não só o processo.** Serviço
    que depende de outro para responder confere também a dependência: o
    `website` testa `/` **e** `http://api:4000/health/ready`
    (`docker-compose.yml`), porque o painel inteiro passa pelo Nest.
16. Todo serviço HTTP novo expõe `/health` (vivo) e, se depende de banco,
    `/health/ready` (banco respondendo), públicos e sem dado
    (`Back_end/src/platform/health.controller.ts`).
17. **Log técnico** pelo logger estruturado
    (`@backend/lib/observability/logger`: console + JSONL em `LOG_DIR` +
    `TechnicalLogEvent` para WARN ou acima), nunca `console.log` solto em
    código de servidor novo. Trilha de negócio é `logCommercialEvent`, outra
    coisa.
18. Erro de infraestrutura tem que aparecer em log: sintoma "tela vazia" com
    healthcheck verde se investiga por `docker logs <container> | grep
    'Failed to proxy'` antes de suspeitar do código.

### CPU e memória

19. Todo serviço tem `mem_limit` e `cpus`. Limite novo ou alterado vem com a
    medição que o justifica (`docker stats` ocioso e sob carga). Valores
    atuais: `website` 512m/0,50, `api` 384m/0,50, `postgres` 256m/0,25,
    `wpp-gateway` 320m/0,35, worker 1g/0,50.
20. Margem mínima: uso ocioso abaixo de 70% do `mem_limit`. Em 2026-10-29 a
    `api` ociosa caiu de 87% para 58% ao trocar `npx tsx` por
    `node --import tsx` (Bug-004).
21. Build pesado (`next build`, typecheck) roda com `--max-old-space-size=6144`
    no CI e no gate; não rode build, suíte de integração e modelo local ao
    mesmo tempo nesta máquina (`AGENTS.md`).

### Migrations e deploy

22. O `website` aplica `prisma migrate deploy` no boot, fail-closed
    (`Back_end/infra/docker/entrypoint.sh`); a `api` não migra. Migration tem
    que ser compatível com a imagem **anterior** ainda no ar durante a troca:
    adicionar (nullable ou com default) → backfill → restringir/remover em
    outro deploy (`CLAUDE.md`).
23. **Deploy só com CI verde do mesmo conteúdo** (Feature-040). O CI roda no
    push da branch; o deploy roda na `main` (push, automático, ou manual). O job
    `ci-verde` do `main.yml` só libera o build quando um PR **mesclado** na
    `main`, do próprio repositório (nunca de fork), gerou o commit
    (`github.sha`), a execução mais recente do `ci.yml` por `push` para o
    commit de cabeça desse PR terminou com `success` **e** a árvore do commit
    da `main` é igual à do commit de cabeça (o merge não trouxe nada que o CI
    não viu). Rota alternativa para hotfix e merge fora do `make merge`: uma
    execução do `ci.yml` disparada à mão (`workflow_dispatch`) na própria
    `main` para o mesmo SHA, com `success`. Ausente, pendente, falha,
    cancelamento, fork ou árvore diferente bloqueiam (`scripts/ci-verde.mjs`).
    Mudança só de documentação não dispara o deploy. CI ainda rodando: espere
    ficar verde e reexecute o deploy. A mesma
    conferência (`scripts/ci-verde.sh`) roda de novo depois do build e
    imediatamente antes do push das imagens; "Re-run failed jobs" também passa
    por ela. **Conferir o portão sem publicar nada** (só lê a API; exige `gh`
    autenticado):

    ```bash
    GITHUB_REPOSITORY=Ismael1995Developer/leadforge_digital \
    GITHUB_SHA=$(git rev-parse origin/main) GITHUB_REF=refs/heads/main \
    GITHUB_EVENT_NAME=push bash scripts/ci-verde.sh
    ```

    Sai com 0 e mostra a execução do CI aprovada, ou com 1 e "Deploy
    bloqueado: <motivo>". Troque `GITHUB_SHA` por um commit fora da `main`
    para ver o bloqueio (um commit da `main` anterior à Feature-040 também
    bloqueia: não teve CI na branch). As regras têm simulações em
    `scripts/ci-verde.test.ts` e a coleta, em `scripts/gh-coleta.test.ts`. No GitHub, disparar o `main.yml` a partir de
    uma branch que não é a `main` para no `ci-verde`, antes de qualquer build.
    Limite: quem consegue fazer push numa branch pode editar o `main.yml`
    dela e disparar sem o portão; a defesa contra isso é configuração do
    repositório (Environment com branch `main` guardando os secrets do Docker
    Hub), não código.
24. Depois do deploy, confirme de fora: digest de `:latest` = `:<sha>`, e uma
    API do painel sem sessão responde 401 em JSON (500 em texto puro = o
    proxy do Next não alcança o Nest).

### Backup e rollback

25. **Backup antes de qualquer migration ou reparo manual** em banco com
    dados reais: `pg_dump` no container do Postgres, guardado fora do volume
    do banco, com a data no nome.
26. **Rollback = voltar o `IMAGE_TAG` para o `:<sha>` anterior** e recriar só
    o serviço. Cuidados:
    - com `IMAGE_TAG=latest` e Watchtower ligado, o rollback dura até a
      próxima verificação: fixe o SHA enquanto investiga;
    - imagem do site da Fase 10 em diante precisa da `api` no ar; a anterior
      a ela (`11b0e686`, #488) não;
    - migration já aplicada não volta com a imagem: o rollback de schema é
      outra migration, nunca edição da aplicada.

## Mais de uma instância: o que impede hoje (Feature-045.14)

Hoje roda **uma** instância de cada serviço numa VPS. Antes de pôr dois `api`
ou dois `website` atrás de um balanceador, ou de espalhar por mais de uma
máquina, estes pontos precisam ser resolvidos ou aceitos:

| Peça | Como está | Com 2+ instâncias |
| --- | --- | --- |
| Agendador (`lib/agendador/runner.ts`) | `setInterval` no processo, mas cada rotina é reivindicada no banco (`claimJob`: `lockedUntil` + `lockedBy`) | **Já é seguro**: cada rotina roda uma vez, mesmo com várias instâncias ligadas. |
| Limite de requisições `rateLimit` (`lib/rate-limit.ts`) | Em memória, por processo; 32 arquivos usam | O limite efetivo multiplica pelo número de instâncias. Trocar os pontos sensíveis (login, recuperação de senha, rotas públicas) por `consumeSharedRateLimit`, que já existe e grava no banco (19 arquivos usam). |
| Uploads (`UPLOAD_DIR=/app/uploads`) | Volume `leadforge_uploads` no disco da VPS, compartilhado por `website` e `api` | Funciona com várias instâncias **na mesma máquina**. Em mais de uma máquina, precisa de armazenamento de objetos (S3 ou similar). |
| WhatsApp (`wpp-gateway`, Baileys) | Sessões no volume `wpp_sessions`, um container | **Precisa continuar com uma instância só**: duas abrindo a mesma sessão derrubam uma à outra. |
| Cache em memória (`lib/shared/ttl-cache.ts`, aviso de lentidão da 045.10) | Por processo | Aceitável: cada instância tem o seu, e só se perde eficiência, nunca correção. |
| Log em arquivo (`LOG_DIR`) | Volume `leadforge_logs` por container | Cada instância grava o seu; a tela de Observabilidade lê o banco (`TechnicalLogEvent`), que é único. |
| Postgres | Um container, `cpus: "0.25"`, 256 MB | Antes de multiplicar a aplicação, subir CPU e memória do banco (ver a seção Feature-045.10 em `servidor-ajustes-pendentes.md`). Mais instâncias também significam mais conexões (`connection_limit`). |

Em resumo: o caminho mais barato para aguentar mais carga **hoje** é dar mais
CPU ao Postgres e à aplicação na mesma VPS. Multiplicar instâncias exige antes
o limite de requisições compartilhado e manter o gateway do WhatsApp único.

## Recomendações futuras (não bloqueiam entrega)

- **Alinhar o compose da VPS ao do repositório** (pendência do Bug-004),
  depois de comparar volumes, redes e o `docker-compose.override.yml` de lá.
- Backup agendado do Postgres de produção com retenção e teste de
  restauração periódico. Não há rotina documentada neste repositório;
  confirmar com o dono o que existe na VPS.
- Healthcheck no `prospect-scraper-worker` (hoje não tem).
- Fixar `IMAGE_TAG` por SHA também no fluxo normal, deixando o Watchtower só
  para serviços sem migração.
- Fixar a versão do Node do desenvolvimento local em 20, a mesma do CI e
  das imagens (hoje a máquina principal usa 24; o `check-fast` avisa).
