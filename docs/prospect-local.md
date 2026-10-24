# Prospecção Google Maps — ambiente local

Este ambiente sobe a aplicação, o worker e dois bancos Postgres isolados. Ele
não usa `.env`, banco remoto, VPS ou credenciais de produção.

## Preparação única

No PowerShell, na raiz do repositório:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/setup-prospect-local.ps1
docker compose --env-file .env.prospect.local -f Back_end/infra/docker-compose.local.yml up --build -d
docker compose --env-file .env.prospect.local -f Back_end/infra/docker-compose.local.yml ps
```

O script cria chaves aleatórias e os arquivos ignorados
`.env.prospect.local` e `.env.prospect.test.local`. Se ambos já existirem, ele
os preserva. O login local está em `ADMIN_EMAIL`/`ADMIN_PASSWORD` no primeiro
arquivo.

A interface fica em `http://localhost:3000`. O serviço `website-local` aplica
as migrations e reutiliza o seed oficial antes de iniciar. O worker só recebe
a URL interna e a chave de autenticação dele; não recebe URL nem senha do
banco.

## Separação dos bancos

- `leadforge_local`, porta `127.0.0.1:55432`: navegação e testes manuais. Usa
  volume persistente do Docker.
- `leadforge_test`, porta `127.0.0.1:55433`: testes automatizados destrutivos.
  Usa `tmpfs` e desaparece quando o container é removido.

Para aplicar migrations e executar os testes focados:

```powershell
make local-migrate-test
make test-prospect
```

O guard de testes exige `TEST_DATABASE_URL` explícita e aceita o banco
`leadforge_test`. Nunca aponte essa variável para `leadforge_local` ou para um
banco sem sufixo seguro.

## Operação e diagnóstico

```powershell
make local-status
make local-logs
make local-down
```

O `maxResults` representa empresas válidas persistidas e distintas dentro do
job. Cada candidata é confirmada pelo backend antes de consumir a meta, porque
place ids diferentes ainda podem representar a mesma identidade por domínio,
CNPJ, telefone ou e-mail. URLs repetidas, fichas inválidas, identidades já
contadas no job e erros individuais não consomem a meta. O painel mostra o
motivo de término e as contagens descobertas, processadas, válidas, ignoradas,
falhas, duplicadas, criadas e mescladas.

Os motivos possíveis são `TARGET_REACHED`, `END_OF_RESULTS`, `TIMEOUT`,
`CANCELLED`, `NO_RESULTS` e `ATTEMPT_LIMIT`. A coleta também tem limites de
tempo, tentativas, rolagens e rolagens sem progresso; portanto, uma mudança no
Google Maps não deixa o job em loop infinito.

Para comprovar que a imagem do worker roda sem root e consegue abrir o
Chromium instalado:

```powershell
bash Back_end/workers/google-maps-scraper/tests/docker_smoke_test.sh
```

## Limpeza total local

O comando abaixo apaga apenas os volumes nomeados deste Compose local. Use-o
quando quiser recriar `leadforge_local` do zero:

```powershell
docker compose --env-file .env.prospect.local -f Back_end/infra/docker-compose.local.yml down -v
```
