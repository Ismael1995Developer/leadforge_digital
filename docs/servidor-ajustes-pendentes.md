# Ajustes pendentes no servidor (LeadForge e LegisPro)

Lista do que precisa ser feito na VPS para cada entrega funcionar em
produção. Quem aplica marca a data na coluna "Feito em". Segredo nunca é
escrito aqui: só o nome da variável.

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

## Feature-042 — OAB adicional (planejada, ainda não implementada)

Quando a 042 for entregue, entra aqui: cadastrar o extra "OAB adicional" com
preço na aba Planos (Master) e publicar a versão; o restante será detalhado
no plano `docs/features/Feature-042-legispro-oab-adicional.md`.
