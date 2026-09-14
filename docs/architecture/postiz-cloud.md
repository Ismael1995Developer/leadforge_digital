# Postiz Cloud no domínio de publicações sociais

## Escopo da fundação

O Postiz complementa o executor externo. O calendário, o conteúdo, os jobs,
os estados e a auditoria continuam no LeadForge. O fluxo n8n/Meta permanece
ativo para todo cliente sem opt-in explícito.

```text
Calendário -> SocialPublicationJob -> SocialPublishingProvider
                                      |-> LEGACY (n8n/Meta)
                                      `-> POSTIZ (Cloud API)
```

Nesta fase foram ligados:

- teste de leitura global em `POST /api/painel/configuracoes/postiz/test`;
- grupos disponíveis em `GET /api/painel/configuracoes/postiz/groups`;
- vínculo seguro de um Client com um Group/Customer do Postiz;
- listagem de canais do grupo em `GET /api/painel/clientes/:id/postiz`;
- opt-in por cliente, armazenado como `publishingProvider=POSTIZ` na configuração
  da `ClientIntegration` de plataforma `POSTIZ`;
- escolha explícita de conta por canal em
  `PUT /api/painel/clientes/:id/postiz/canais`;
- publicação de texto no Facebook por `publish-now`/`retry`, com idempotência.

O `PUT /api/painel/clientes/:id/postiz` é administrativo e recebe apenas
`groupId` e `enabled`. O backend confirma o grupo na conta Postiz antes de
gravar. As respostas nunca devolvem o group ID, a API key ou payload bruto.

## Múltiplas contas por rede

Um grupo pode ter duas Páginas do Facebook ou dois perfis do Instagram, então
nenhuma conta é eleita automaticamente — nem quando existe só uma. A escolha
fica em `ClientIntegration.config.channels.<CANAL>` e é validada duas vezes:
ao escolher e de novo no envio, sempre reencontrando o `integrationId` em
`/integrations?group=...` do grupo daquele cliente. Conta removida do grupo,
movida ou desconectada falha o envio em vez de publicar no lugar errado. Trocar
o grupo do cliente descarta as escolhas antigas; regravar o mesmo grupo as
preserva.

## Um executor por job

`publish-now` e `retry` resolvem o provider antes das pré-condições (as do
legado exigem mídia HTTPS e integração Meta, que não se aplicam a texto) e
seguem por um caminho só. Do outro lado, `claimDueJobs`/`claimOneJob` excluem
por SQL os clientes com opt-in POSTIZ ativo — sem isso o cron do n8n
reivindicaria por vencimento, sem saber de provider, e publicaria o mesmo job
em paralelo. Um job POSTIZ em FALHA também não volta pro n8n pelo `retryJob`
legado: usa `retryPostizTextNow`.

## Agendado: executor próprio

`POST /api/cron/postiz-dispatch` (`x-cron-secret`, como os demais crons) roda a
cada poucos minutos e atende exatamente os jobs que o n8n exclui. As duas filas
são complementares e **disjuntas por construção**: o filtro de
`listDuePostizJobs` é o espelho de `NOT_POSTIZ_CLIENT`. Um teste de integração
prova que a interseção das duas filas é vazia.

O dispatcher só SELECIONA e delega para `publishPostizTextNow` — não
reimplementa envio nem claim. O claim atômico de lá é o que resolve execuções
sobrepostas do cron: quem perde a disputa é contado como `ignorados`. A
seleção já exclui job com `externalId` e job marcado como incerto, para não
gastar chamada com o que está deliberadamente travado.

## Idempotência

A API pública do Postiz não expõe chave de idempotência nem consulta de post
por referência própria, então não existe reconciliação automática. Três
barreiras cobrem isso:

1. `externalId` já preenchido = já publicado; recusa antes de qualquer HTTP
   (sobrevive ao retry, que não limpa o campo);
2. claim atômico (`status: AGENDADO` no WHERE) antes do envio, contra duplo
   clique e corrida;
3. resultado INCERTO — timeout, erro de rede ou **5xx numa escrita** — grava
   `POSTIZ_OUTCOME_UNKNOWN` e trava novo envio até a reconciliação. Só um
   429 é tratado como falha conhecida e fica `retryable`.

## Reconciliação do resultado incerto

`POST /api/social-publications/:id/postiz-reconcile` é a única saída de um job
travado — não existe "forçar retry". Ela pergunta ao Postiz o que existe de
fato e decide:

| Achado | Ação |
| --- | --- |
| publicação encontrada | marca `PUBLICADO` com o `externalId` real |
| listou e não achou | troca a marca por `POSTIZ_RECONCILIADO_NAO_PUBLICADO` e libera o retry |
| não deu para determinar | segue **bloqueado** |

O casamento exige integração + conteúdo + data dentro de 6h da tentativa, e o
conteúdo é comparado pelo texto visível (o Postiz devolve HTML). O viés é
deliberado: um falso "não publicou" faria o operador duplicar a publicação; um
"indeterminado" custa só uma conferência manual. Qualquer erro de rede ou de
formato cai em indeterminado.

### Contrato de leitura verificado (2026-09-14)

Smoke read-only contra a API real, com credencial da conta da agência:

| Chamada | Resultado |
| --- | --- |
| `GET /public/v1/groups` | 200 |
| `GET /public/v1/integrations` | 200 |
| `GET /public/v1/posts` sem query | **400** — `startDate must be a valid ISO 8601 date string` |
| `GET /public/v1/posts?startDate&endDate` | 200, corpo `{ "posts": [...] }` |

As duas descobertas corrigiram bugs reais na reconciliação: `startDate`/`endDate`
são **obrigatórios** (a implementação não enviava nenhum, então tomava 400
sempre) e a resposta **não é um array na raiz** (o parser esperava array, então
falharia mesmo num 200). A janela consultada é a mesma do casamento por data —
`claimedAt ± 6h`.

**Ainda não verificado:** a conta usada no smoke tinha 0 grupos, 0 integrações e
0 posts, então a forma de um ITEM de post (`content`, `publishDate`,
`integration`) segue sem confirmação — só o envelope foi. O schema do item é
tolerante e exige apenas `id`; forma inesperada vira erro de PROVIDER e o job
continua BLOQUEADO, nunca "não publicado". Fechar isso exige uma conta com
grupo, canal conectado e ao menos um post.

## Modelo de agência: custo compartilhado com capacidade

A LeadForge paga **uma** assinatura do Postiz e atende vários clientes dentro
do teto do plano. Isso é `ExternalAddonCostBillingMode.MONTHLY_FIXED_WITH_CAPACITY`:

```text
1 assinatura (plano + custo + moeda + câmbio + capacidade)
        ↓  rateio por unidade de capacidade
Customer Groups -> Cliente A, Cliente B, ...
        ↓
canais (Facebook, Instagram, ...)
```

O rateio é `custoBRL / capacidade`, **nunca** `custo / nº de clientes` — senão o
custo de cada cliente mudaria a cada cliente novo. Nada disso é fixo no código:
plano, moeda, custo, câmbio, capacidade e unidade são campos do `ExternalAddon`,
editáveis em Configurações → Precificação → Custos externos.

Valores de referência para cadastrar o Postiz (não são padrão do código):
plano `Pro`, moeda `USD`, custo `49`, câmbio `5,50`, capacidade `30`,
unidade `canais`.

| Métrica | Como sai |
| --- | --- |
| Custo mensal BRL | `custo × câmbio` |
| Custo por canal | `custoBRL / capacidade` |
| Canais usados | canais escolhidos em `config.channels` de vínculo POSTIZ vivo |
| Utilização | `usados / capacidade × 100` (alerta a partir de 80%) |
| Clientes ativos | entitlement ativo com contrato **assinado** **E** vínculo operacional vivo |
| Receita add-on | soma de `ClientFeatureEntitlement.attributedMonthlyPrice` |
| Lucro bruto | `receita − custoBRL` |
| Margem efetiva | `lucro / receita × 100` (receita zero não divide por zero) |

Capacidade ausente ou zero devolve custo unitário e utilização **0** em vez de
dividir por zero — o cadastro fica visivelmente incompleto em vez de contaminar
preço de serviço e proposta com `Infinity`.

## Gestão de Redes Sociais inclui o recurso por padrão

Serviço da categoria `soc` ("Redes Sociais e Conteúdo", do Precifica) já vem com
Publicação Automatizada marcada como **Incluído**. O vínculo é por
`Service.categoryId` — categoria estável — e **nunca** por nome de serviço:
`name.includes("redes sociais")` erraria em "Social Media" e acertaria em
"Gestão de tráfego para redes sociais". A regra mora em
`external-addons/presets.ts`, no mesmo padrão de constante do
`CATEGORY_TECHNICAL_AREAS`, em vez de espalhada pelos componentes.

O preset só reage à **mudança** de categoria: abrir um serviço já salvo não
re-marca um recurso que o admin tirou de propósito, e trocar de categoria nunca
remove escolha manual.

## INCLUDED não é grátis

`INCLUDED` significa "sem linha separada na proposta", não "sem custo":

```text
custo operacional do serviço
+ custo externo alocado (canais × custo por canal)
+ margem
= preço recomendado do serviço
```

O cliente vê `Gestão de Redes Sociais — R$ 1.500/mês`, com "Publicação
Automatizada" na lista de inclusos; não vê Postiz, dólar nem API. Internamente,
`ClientFeatureEntitlement.attributedMonthlyPrice` guarda quanto daquele preço
pertence ao recurso — é o que permite comparar receita × custo do fornecedor sem
cobrar duas vezes.

O valor é **congelado na assinatura do contrato** e nunca reprecificado depois:
reprocessar ou reativar um contrato não repreça o histórico com a tabela de
hoje. Entitlements criados antes deste campo ficam nulos e aparecem como
"sem receita apurada" no painel — nunca como receita zero real.

`OPTIONAL/DIRECT` continua podendo ser vendido à parte, com linha própria e
preço contratado. Postiz não está preso à Gestão Social.

## Credenciais

`POSTIZ_API_KEY` fica exclusivamente no ambiente/secret store do servidor. A
`ClientIntegration` guarda somente o ID não secreto e estável do grupo e seu
nome. `ClientAccess` não é usado porque representa credenciais de plataformas
de cada cliente; a chave Postiz pertence à conta operacional global da
LeadForge.

```env
POSTIZ_BASE_URL=https://api.postiz.com
POSTIZ_API_KEY=
```

O header oficial é `Authorization: <api-key>`, sem prefixo `Bearer`.

## Isolamento e entitlement

Toda leitura do vínculo inclui `tenantId`, `space` e `clientId`. A listagem
também exige entitlement ativo `social.publishing` no contrato assinado. O ID
da integração social nunca é aceito do navegador: ele vem de
`GET /public/v1/integrations?group=...`, e a resposta é novamente filtrada por
`customer.id`.

Um índice parcial impede que o mesmo grupo ativo seja atribuído a dois clientes.
O rollout resolve `POSTIZ` somente quando o vínculo está conectado e a flag está
ativa. Sem isso, resolve `LEGACY` e o scheduler n8n atual continua intacto.

## Limite deliberado desta fase

Só texto, só Facebook — pelo botão (`publish-now`/`retry`) e pelo cron
(`postiz-dispatch`). Instagram fica fora porque exige mídia; imagem, vídeo,
carrossel, OAuth, analytics e novas redes também. Imagem só entra depois de o
texto rodar de verdade com credencial real.

Nada aqui foi exercitado contra a API do Postiz: sem `POSTIZ_API_KEY` não houve
nenhum smoke, nem de leitura. Todo o comportamento descrito está provado contra
mock e Postgres real.
