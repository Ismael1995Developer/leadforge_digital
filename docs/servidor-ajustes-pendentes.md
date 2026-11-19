# Ajustes pendentes no servidor (LeadForge e LegisPro)

Lista do que precisa ser feito na VPS para cada entrega funcionar em
produção. Quem aplica marca a data na coluna "Feito em". Segredo nunca é
escrito aqui: só o nome da variável.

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
