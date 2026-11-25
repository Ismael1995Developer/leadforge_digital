# Ajustes pendentes no servidor (LeadForge e LegisPro)

Lista do que precisa ser feito na VPS para cada entrega funcionar em
produção. Quem aplica marca a data na coluna "Feito em". Segredo nunca é
escrito aqui: só o nome da variável.

**Pastas na VPS** (reorganização de 23/11/2026; caminhos antigos não existem mais, sem symlink). Os projetos Compose têm `name:` fixo; rode `docker compose` a partir da pasta nova.

- LeadForge (compose e `.env`): `/srv/sistemas/leadforge`
- n8n: `/srv/sistemas/leadforge/n8n`
- LegisPro (compose em `infra/`, secrets em `secrets/`): `/srv/sistemas/legispro`
- Backups: `/srv/backups` (manuais em `/srv/backups/manual/<app>/`, antigos em `/srv/backups/antigos/`)

## Roteiro único (atualizado em 2026-11-19)

Tudo o que está pendente no servidor e nas configurações do sistema, numa
ordem só. Todas as entregas abaixo **já estão publicadas**: as notas de
"ordem do deploy" das seções de cada feature ficaram só como histórico. O
detalhe de cada item está na seção da feature indicada entre parênteses.

### 1. Variáveis de ambiente

Conferir que existem (`printenv NOME` no container, **sem imprimir o valor
dos segredos**: use `printenv NOME | wc -c` para ver só o tamanho).

| Onde | Variável | Valor esperado | Para quê | Feito em |
| ---- | -------- | -------------- | -------- | -------- |
| `.env` da LeadForge | `LEGISPRO_PLATFORM_SECRET` | o **mesmo** do LegisPro, 32+ caracteres | ponte LeadForge ↔ LegisPro (041, 044, 047) | |
| `.env` da LeadForge | `LEGISPRO_BRIDGE_URL` | URL do LegisPro que o container alcança, sem barra final | sincronizar módulos e plano | |
| `.env` da LeadForge | `LEGISPRO_PUBLIC_URL` | `https://<domínio público do LegisPro>` | "Entrar no LegisPro" e link de demo | |
| `.env` da LeadForge | `LEGISPRO_DEMO_TENANT_SLUG` | `demo-afiliados` (igual ao LegisPro) | demonstração dos afiliados (047) | |
| `.env` da LeadForge (containers do site **e** `api`) | `META_CAPI_ACCESS_TOKEN` e `META_CAPI_API_VERSION` | token do pixel institucional `1558366032601563`; versão `vNN.0` | Subscribe da assinatura SaaS pelo servidor (061). O webhook roda no site; o reprocessamento pelo cron roda no `api`. Sem as duas no `api`, esse caminho só pula | |
| `.env` da LeadForge | `SLOW_QUERY_LOG` | vazio (ligado) ou `off` | aviso de consulta lenta (045.10), opcional | |
| `deploy/legispro/.env` | `LEGISPRO_PLATFORM_SECRET` | o **mesmo** da LeadForge | ponte | |
| `deploy/legispro/.env` | `LEADFORGE_BRIDGE_URL` | URL da LeadForge que o container alcança | IA, suporte, plano (041, 044) | |
| `deploy/legispro/.env` | `LEADFORGE_PLANO_URL` | `https://leadforgedigital.com.br/conta/plano?produto=erp_juridico` | cartão "Plano e cobrança" (041) | |
| `deploy/legispro/.env` | `LEGISPRO_DEMO_TENANT_SLUG` | `demo-afiliados` (igual à LeadForge) | demonstração dos afiliados (047) | |
| `deploy/legispro/.env` | `PLATFORM_ADMIN_USER_IDS` | id(s) do Master no LegisPro | entrada de suporte do Master (030) | |

Depois de mudar um `.env`: recriar o container (`docker compose up -d <serviço>`)
para ele ler o valor novo.

### 2. Comandos (uma vez)

| # | Onde | Comando | Como conferir | Feito em |
| - | ---- | ------- | ------------- | -------- |
| 1 | Pasta do compose do LegisPro | `docker compose -f docker-compose.yml run --rm demo_tenant` (cria o escritório de demonstração com dados fictícios; pode rodar de novo sem duplicar) (047) | imprime `PROVISIONED` | |
| 2 | Banco da LeadForge | `prisma migrate status` no container da API: as migrations `…_saas_addon_units_immediate`, `…_affiliate_campaign_demo`, `…_affiliate_commission_per_charge` e `…_perf_indexes_045_8` aplicadas (042.3, 047, 045.8) | "Database schema is up to date" | |
| 3 | Pasta do compose do LegisPro, a cada deploy com migration | `docker compose -f docker-compose.yml run --rm migrate` **antes** de subir a imagem nova: aplica `20261118120000_support_entry_kind` (047) e, depois do merge da Feature-046, `20261123120000_web_vital_sample` (046.9). As duas só acrescentam | sai com código 0; `prisma migrate status` sem pendências | |

### 3. Desempenho do servidor (o ganho mais barato hoje)

| # | O que fazer | Como conferir | Feito em |
| - | ----------- | ------------- | -------- |
| 1 | CPU do banco (045.10): `leadforge_postgres` com `cpus` 0.5 → **1.0** (`mem_limit` já era `1g`); de quebra, `legispro_postgres` com `mem_limit` 512m → **1g** (CPU segue sem limite) e `legispro_app` com `cpus` 0.75 → **1.5** e `mem_limit` 512m → **768m**. Aplicado com `docker update` (sem reinício) e gravado nos compose da VPS | `docker inspect` com os limites novos; `docker stats --no-stream` abaixo do teto no pico | 25/11/2026 |
| 2 | Contar conexões e, só se precisar, fixar `?connection_limit=8&pool_timeout=10` no `DATABASE_URL` (045.10) | sem erro de pool nos logs | |
| 3 | `docker exec leadforge_api wget -qO- http://127.0.0.1:4000/health/ready` (045.10) | `dbMs` de poucos ms | |
| 4 | Uma semana depois: Observabilidade → filtrar `slow_route` e `slow_query` (045.10) | lista do que atacar | |

### 4. Configurações no painel (Master, LeadForge)

| # | Onde | O que fazer | Feito em |
| - | ---- | ----------- | -------- |
| 1 | Gestão SaaS › Planos › Recursos extras | "OAB adicional": soma **OABs monitoradas (DJEN)**, quantidade 1, **máximo por cliente 4**, ligar **"Cobrar proporcional e liberar na hora"**, marcar os planos e o valor; publicar a versão (042, 042.3) | |
| 2 | Gestão SaaS › Planos | "Publicações SIJ" nos itens do Plus e do Premium; para vender ao Basic, o extra "SIJ" com preço; publicar (043) | |
| 3 | Gestão SaaS › Planos | Recursos extras e serviços com preço, para a tela "Upgrade e serviços extras" do LegisPro listar algo (041) | |
| 4 | Gestão SaaS › Crescimento › Indicações | Programa do LegisPro ativo, com as regras desejadas (044) | |
| 5 | Gestão SaaS › Crescimento › Anúncios | Opcional: "Todas as páginas do site" para o aviso aparecer no site (044) | |

### 5. Conferências depois de tudo

| # | Teste | Resultado esperado | Feito em |
| - | ----- | ------------------ | -------- |
| 1 | No LegisPro, como ADMIN: Configurações | aparecem "Plano e cobrança", "Upgrade e serviços extras", "Suporte e sugestões" e "Programa de indicações" (041, 044) | |
| 2 | Afiliação: cadastrar afiliado de teste, "Liberar demo", abrir o link em janela anônima, depois "Revogar demo" | abre o LegisPro com "Modo demonstração"; revogado, cai em "Demonstração indisponível" (047) | |
| 3 | Abrir um chamado pelo LegisPro | o chamado entra na fila da LeadForge (044) | |
| 4 | Depois do deploy do Bug-039: `curl -sI https://leadforgedigital.com.br/imgs/crm-whatsapp-ia/poster-funil.png` duas vezes | sem `Set-Cookie`; na 2ª, `cf-cache-status: HIT` | |
| 5 | Backup do banco de produção antes de qualquer migration do livro financeiro | arquivo de backup com a data | |
| 6 | LegisPro, uma semana depois da Feature-046: como Master, abrir `https://legispro.leadforgedigital.com.br/api/painel/vitals?dias=7` | p75 de LCP, INP e CLS por página (meta: LCP < 2500 ms, INP < 200 ms, CLS < 100, ou seja, 0,1) | |
| 7 | LegisPro: `docker logs legispro_app 2>&1 \| grep "Consulta lenta"` | consultas acima de 1 s, só com tabela e tempo (046.6); o pool fica em 10 conexões por processo (troca com `LEGISPRO_DB_CONNECTION_LIMIT`; `SLOW_QUERY_LOG=off` desliga o aviso) | |

## Feature-045.10 — Pool de conexões, CPU do banco e lentidão

Nada aqui é obrigatório para o deploy funcionar. São medições (todas somente
leitura) para decidir o próximo ajuste com número na mão. Depois do deploy da
045.10, rota acima de 1 s e consulta acima de 1 s aparecem em **Observabilidade**
(ações `slow_route` e `slow_query`, nível WARN), e `/health/ready` passa a
devolver `dbMs`, o tempo de ida e volta até o banco.

Na época da 045.10 o compose tinha o `leadforge_postgres` com `mem_limit: 256m`
e `cpus: "0.25"`. Isso já foi superado: antes de 25/11/2026 ele estava com
`mem_limit: 1g` e `cpus: "0.5"`, e em 25/11/2026 passou para `cpus: "1.0"`
(passo 1 abaixo). Se a CPU voltar a encostar no teto, o próximo gargalo a olhar
é o número de conexões (passos 2 e 3).

| # | Onde | O que fazer | Como conferir | Feito em |
| - | ---- | ----------- | ------------- | -------- |
| 1 | CPU do Postgres | **Feito.** Limites antes → depois: `leadforge_postgres` `cpus` 0.5 → 1.0, `mem_limit` 1g (sem mudança); `legispro_postgres` sem limite de CPU (sem mudança), `mem_limit` 512m → 1g; `legispro_app` `cpus` 0.75 → 1.5, `mem_limit` 512m → 768m (era o mais estrangulado: ~36% dos períodos no teto de CPU). Aplicado com `docker update` (efeito imediato, **sem reinício** de nenhum container) e gravado nos compose da VPS (`/srv/sistemas/leadforge/docker-compose.yml` e `/srv/sistemas/legispro/infra/docker-compose.yml`) para persistir. Parâmetros do Postgres não foram alterados. Backups antes: `pg_dump -Fc` dos dois bancos e cópia dos compose (sufixo `.bak-forge-cpu-20261125`) em `/srv/backups/manual/<app>/` e na pasta do compose do LegisPro. Para medir de novo: `docker stats --no-stream leadforge_postgres legispro_postgres legispro_app` em horário de uso. | `docker inspect` com os limites novos; containers healthy; sites 200; `/health/ready` com `dbMs` ≈ 2,6 ms. | 25/11/2026 |
| 2 | Conexões abertas | `docker exec leadforge_postgres psql -U leadforge -d leadforge -c "SELECT application_name, state, count(*) FROM pg_stat_activity WHERE datname = 'leadforge' GROUP BY 1,2 ORDER BY 3 DESC;"` e `-c "SHOW max_connections;"`. | Total bem abaixo de `max_connections` (padrão 100). | |
| 3 | Limite por processo (só se o passo 2 mostrar muitas conexões ou erro de pool) | O Prisma abre por padrão `núcleos×2+1` conexões **por processo** (`frontcode` e `leadforge_api` contam cada um). Para fixar: `?connection_limit=8&pool_timeout=10` no fim do `DATABASE_URL` do `.env` (os dois containers o leem). | O passo 2 de novo; nenhum `Timed out fetching a new connection` nos logs. | |
| 4 | Ida e volta até o banco | `docker exec leadforge_api wget -qO- http://127.0.0.1:4000/health/ready` | `dbMs` de poucos ms (API e banco no mesmo host); dezenas de ms indicam banco sobrecarregado (passo 1). | |
| 5 | Lentidão real | Uma semana depois do deploy: Observabilidade → filtrar `slow_route` e `slow_query`. Cada rota/tabela aparece no máximo 1 vez por minuto. | Lista das rotas e consultas a atacar na próxima rodada. | |

Para desligar só o aviso de consulta lenta: `SLOW_QUERY_LOG=off` no `.env`.

## Feature-047 — Programa de afiliados e demonstração do LegisPro

As comissões por campanha e a aba Afiliação funcionam só com o deploy (as
migrations `20261207120000_affiliate_campaign_demo` e
`20261208120000_affiliate_commission_per_charge` rodam no deploy da
LeadForge). Os ajustes abaixo são só para o **acesso de demonstração**; sem
eles, o botão "Liberar demo" gera o link, mas o afiliado cai na página
"Demonstração indisponível".

| # | Onde | O que fazer | Como conferir | Feito em |
| - | ---- | ----------- | ------------- | -------- |
| 1 | Ordem do deploy | Publicar **primeiro o LegisPro** (migration `20261118120000_support_entry_kind` e a rota `/api/platform/demo/enter`) e **depois a LeadForge**. | `curl -s -o /dev/null -w "%{http_code}" https://<legispro>/api/platform/demo/enter` dá **503** antes do passo 2 e **401** depois. | |
| 2 | `.env` do LegisPro (`deploy/legispro/.env`) e `.env` da LeadForge | `LEGISPRO_DEMO_TENANT_SLUG=demo-afiliados` (ou outro slug só de letras minúsculas, números e hífen), **o mesmo nos dois**. O compose do LegisPro já repassa a variável. `LEGISPRO_PLATFORM_SECRET` e `LEGISPRO_PUBLIC_URL` já existem (Features 030/041). | `printenv LEGISPRO_DEMO_TENANT_SLUG` nos dois containers mostra o mesmo slug. | |
| 3 | Escritório de demonstração (uma vez, no LegisPro) | Na pasta do compose do LegisPro: `docker compose -f docker-compose.yml run --rm demo_tenant` (serviço avulso, profile `manual`, mesmo entrypoint do `bootstrap_master`; lê o slug do `.env` do passo 2). Idempotente; recusa um slug que já seja de escritório real (`NOT_A_DEMO_TENANT`). Cria o escritório, o visitante (e-mail `.invalid`, sem senha conhecida) e 6 clientes e 6 processos fictícios. | Imprime `PROVISIONED`; rodar de novo diz "já existia". | |
| 4 | Teste de ponta a ponta (Master, na LeadForge) | Gestão SaaS › Crescimento › Afiliação: cadastrar um afiliado de teste, "Liberar demo", abrir o link numa janela anônima. Depois "Revogar demo" e abrir de novo. | Abre o LegisPro com a faixa "Modo demonstração"; depois de revogar, cai em "Demonstração indisponível". | |

## Feature-041 — Plano e extras do LegisPro por API

Sem estes ajustes as telas "Plano e cobrança" e "Upgrade e serviços extras"
não aparecem em Configurações do LegisPro (os cartões só surgem com a ponte
configurada) ou mostram "Não foi possível carregar".

| # | Onde | O que fazer | Como conferir | Feito em |
| - | ---- | ----------- | ------------- | -------- |
| 1 | Ordem do deploy | Publicar **primeiro a LeadForge** (rotas `/api/platform/legispro/plano` e `/extras`) e **depois o LegisPro**. | Passo 4. | |
| 2 | `.env` do LegisPro (`deploy/legispro/.env`) | `LEADFORGE_BRIDGE_URL` = endereço da LeadForge que o container do LegisPro alcança (sem barra final). `LEGISPRO_PLATFORM_SECRET` = o **mesmo** valor configurado na LeadForge. `LEADFORGE_PLANO_URL` = `https://<domínio da LeadForge>/conta/plano?produto=erp_juridico` (botões "Gerenciar pagamento" e "Contratar"). O `docker-compose.yml` já repassa as três. | `docker exec <container do legispro> printenv LEADFORGE_BRIDGE_URL` mostra a URL (não imprimir o segredo). | |
| 3 | `.env` da LeadForge | `LEGISPRO_PLATFORM_SECRET` com o mesmo valor do LegisPro (já usado pela IA e pelos anúncios; conferir se existe). Valor com 32 caracteres ou mais, senão a ponte recusa. | `printenv LEGISPRO_PLATFORM_SECRET \| wc -c` nos dois containers dá o mesmo número. | |
| 4 | Teste de ponta a ponta | Com a LeadForge no ar: `curl -s -o /dev/null -w "%{http_code}" https://<leadforge>/api/platform/legispro/plano?tenantSlug=org-x` deve dar **401** (sem segredo). No LegisPro, entrar como ADMIN em Configurações → Plano e cobrança. | 401 no curl; tela com plano e faturas. | |
| 5 | Catálogo (Master, na LeadForge) | Os preços vêm da oferta publicada do Legispro. Para aparecer algo em "Upgrade e serviços extras", o Master precisa ter **recursos extras** e **serviços** com preço na aba Planos e a versão publicada. | A tela de Upgrade lista os itens. | |

Não há migration nesta entrega.

## Feature-043 — SIJ por plano (Basic contrata à parte)

**Atenção: aqui a ordem se inverte. O LegisPro vai ANTES da LeadForge.** Se a
LeadForge mandar o módulo `sij` para um LegisPro que ainda não o conhece, a
sincronização de módulos responde 400 e para para todos os escritórios.

| # | Onde | O que fazer | Como conferir | Feito em |
| - | ---- | ----------- | ------------- | -------- |
| 1 | Antes de publicar | Contar os escritórios **Basic** que usam o SIJ hoje: eles perdem o acesso (decisão do dono). | Lista em Gestão SaaS › Organizações filtrando Basic. | |
| 2 | Ordem do deploy | Publicar **primeiro o LegisPro** (conhece o módulo `sij`) e **depois a LeadForge**. | `PUT /api/platform/tenants/<slug>/entitlements` com `sij` responde 200. | |
| 3 | Catálogo (Master, aba Planos) | Marcar "Publicações SIJ (tribunais)" nos itens do **Plus** e do **Premium**. Para vender ao Basic: ligar o preço do Basic, criar o extra "SIJ" com "Libera o módulo Publicações SIJ", marcar o Basic e definir o valor. Publicar a versão. | A tela "Upgrade e serviços extras" do LegisPro (conta Basic) lista o SIJ com o preço. | |
| 4 | Clientes atuais | Nada a fazer: versão antiga (sem o SIJ no catálogo) mantém o SIJ para Plus, Premium e promoção. | Escritório Plus antigo continua sincronizando no cron. | |

Sem migration. O módulo é registrado na `SaasModule` sozinho na primeira
publicação que o usar.

## Feature-042 — OAB adicional (042.1 e 042.2)

Ordem do deploy: indiferente (LegisPro antigo ignora o limite; LeadForge
antiga não o envia, e o LegisPro novo cai em 1 OAB).

| # | Onde | O que fazer | Como conferir | Feito em |
| - | ---- | ----------- | ------------- | -------- |
| 1 | Catálogo (Master, aba Planos) | Em "Recursos extras", criar "OAB adicional" com "O que soma" = **Processos · OABs monitoradas (DJEN)**, quantidade 1, marcar os planos que podem contratar (o Basic só aparece com preço) e definir o valor. Publicar a versão. | A tela "Upgrade e serviços extras" do LegisPro lista o extra. | |
| 2 | Escritórios atuais | Nada a fazer: quem tinha uma OAB configurada no DJEN continua com ela (vira a 1ª da lista). | Configurações › Publicações e intimações mostra "1 de 1". | |

Até a 042.3, o extra vale uma unidade (+1 OAB, até 2 no total) e começa na
renovação seguinte, cobrado na própria mensalidade.

## Feature-044 — Suporte, sugestões e indicações no LegisPro; anúncio no site

Sem migration e sem variável nova (usa a ponte que já existe:
`LEADFORGE_BRIDGE_URL` e `LEGISPRO_PLATFORM_SECRET` no LegisPro).

| # | Onde | O que fazer | Como conferir | Feito em |
| - | ---- | ----------- | ------------- | -------- |
| 1 | Ordem do deploy | Publicar **primeiro a LeadForge** (rotas da ponte) e **depois o LegisPro**. | No LegisPro, Configurações mostra "Suporte e sugestões" e "Programa de indicações". | |
| 2 | Titular do escritório | O chamado do LegisPro entra em nome do titular da organização na LeadForge (a resposta vai para o e-mail dele). Escritório sem titular ativo recebe aviso e o chamado não é aberto. | Abrir um chamado de teste e ver o ticket na fila. | |
| 3 | Programa de indicações | Em Gestão SaaS › Crescimento › Indicações, deixar o programa do LegisPro ativo com as regras desejadas. | A tela do LegisPro mostra as mesmas regras. | |
| 4 | Anúncio no site | Para usar: em Crescimento › Anúncios, marcar "Todas as páginas do site" no anúncio e deixar no ar. | O aviso aparece abaixo do cabeçalho em qualquer página pública. | |

## Feature-042.3 — unidades e cobrança imediata

**Esta entrega tem migration** (`20261206120000_saas_addon_units_immediate`):
o deploy da LeadForge aplica com `prisma migrate deploy`, como de costume. É
aditiva: o que já está gravado continua valendo (unidade 1, ativação na
renovação). Antes, faça o backup do banco de produção, como em toda
migration do livro financeiro.

| # | Onde | O que fazer | Como conferir | Feito em |
| - | ---- | ----------- | ------------- | -------- |
| 1 | Banco de produção | Backup antes do deploy. | Arquivo de backup com data de hoje. | |
| 2 | Deploy da LeadForge | Conferir no log do container que a migration `20261206120000_saas_addon_units_immediate` foi aplicada. | `prisma migrate status` sem pendências. | |
| 3 | Catálogo (Master, aba Planos) | No extra "OAB adicional": **Máximo por cliente = 4** (com a inclusa, chega a 5) e ligar **"Cobrar proporcional e liberar na hora"**. Publicar a versão. | Na área do titular, contratar a OAB no meio do mês mostra "Vale já" com o valor proporcional e leva ao pagamento. | |
| 4 | Conciliação | Se aparecer pagamento de pedido "proporcional" aprovado sem baixa, é Pix pago depois da renovação (a unidade já tinha sido cancelada): estornar pelo Mercado Pago. | Relatório de conciliação. | |

Os outros extras não mudam: sem a opção ligada, continuam começando na
próxima renovação.

## Feature-050 — Recomeçar as versões de oferta do LegisPro (uma vez)

Decisão do dono (2026-11-23): a versão de oferta em vigor do LegisPro passa a
ser a **versão 1** e as versões antigas sem cliente são apagadas. Conteúdo,
preço e etapa (comercial) da versão em vigor não mudam, nem o `id` dela, então
quem está nela não é afetado. A próxima publicação no painel será a 2.

Os dois scripts estão no repositório, em `Back_end/database/sql/`. Copie-os
para a VPS (ex.: `scp` para `/tmp/`) antes dos passos 2 e 3.

| # | Onde | O que fazer | Como conferir | Feito em |
| - | ---- | ----------- | ------------- | -------- |
| 1 | Backup (obrigatório) | `docker exec leadforge_postgres pg_dump -U leadforge -d leadforge -Fc > ~/backup-antes-reset-versoes-$(date +%Y%m%d-%H%M).dump` | Arquivo com tamanho maior que zero (`ls -lh ~/backup-antes-reset-versoes-*`). | |
| 2 | Inventário (só leitura) | `docker exec -i leadforge_postgres psql -U leadforge -d leadforge -v ON_ERROR_STOP=1 < /tmp/saas-reset-versoes-oferta.inventario.sql` | Na **Q05**: `bloqueiosCliente = 0` e `liberacaoEmVersaoAntiga = f`. Na **Q04**: `podeDesligarTrigger = t` nas duas tabelas. Se algo der diferente, **pare** e mande a saída (a Q02 diz qual versão e tabela bloqueiam). | |
| 3 | Aplicar | `docker exec -i leadforge_postgres psql -U leadforge -d leadforge -v ON_ERROR_STOP=1 < /tmp/saas-reset-versoes-oferta.aplicar.sql` | `NOTICE: reset_concluido: erp_juridico versão N -> 1; ...`. Erro `reset_abortado` = nada foi alterado; a mensagem diz o motivo. Rodar de novo diz `reset_nada_a_fazer`. | |
| 4 | Conferir | Rodar o passo 2 de novo e abrir Gestão SaaS › Planos › LegisPro. | Q01 com uma linha só, `numero = 1`, `emVigor = t`. No painel, os mesmos preços e itens de antes; "Publicar versão 2" na próxima alteração. | |

Para voltar atrás (só se o passo 4 mostrar algo errado): restaurar o backup do
passo 1 com `pg_restore`, com a aplicação parada.

## Feature-060 e Bug-042 — Recibos PDF, e-mail de pagamento e isenção com prazo

Nada novo de configuração: não há variável de ambiente nem segredo novos. O
recibo usa a razão social, o CPF/CNPJ, o endereço e o e-mail de suporte já
cadastrados em Configurações › Empresa; **sem eles o recibo sai só com o nome
"LeadForge Digital"**.

| # | Onde | O que fazer | Como conferir | Feito em |
| - | ---- | ----------- | ------------- | -------- |
| 1 | Banco de produção | Backup antes do deploy. | Arquivo de backup com data de hoje. | |
| 2 | Deploy da LeadForge | Conferir no log do container que a migration `20261216100000_receipt_060` foi aplicada (tabela `SaasReceipt`, só inserção). | `prisma migrate status` sem pendências. | |
| 3 | Configurações › Empresa (Master) | Preencher razão social, CPF/CNPJ, endereço completo e e-mail de suporte. Entram no recibo e no e-mail. | Baixar um recibo (Gestão SaaS › Organização › Assinatura e cobranças › Recibo) e conferir o cabeçalho. | |
| 4 | **Antes** do primeiro cron depois do deploy (Bug-042) | Consulta só de leitura das isenções com prazo já vencido: `SELECT "organizationId", "packageCode", "periodEndsAt" FROM "SaasPackageAssignment" WHERE simulated AND standing = 'active' AND "periodEndsAt" <= now();` | O job `saas-assinaturas` encerra todas de uma vez; esses clientes perdem o acesso do plano da isenção (o cálculo do direito já ignora o prazo vencido desde o deploy). Se a lista tiver alguém que deve continuar, renovar a isenção antes. | |

**Apagar contas de teste depois.** Cobranças, eventos e agora recibos são
registros só de inserção protegidos por gatilho no banco (o recibo emitido não
se edita nem se apaga). Apagar uma organização de teste com pagamento exige o
mesmo procedimento já usado para o livro financeiro (desligar o gatilho na
sessão, com backup e lista aprovada) — não há exclusão pela tela. Se for
preciso, vira feature própria com roteiro de inventário só de leitura primeiro.
