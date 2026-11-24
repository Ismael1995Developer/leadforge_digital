# Feature-058 — Fechamento da Experiência do Cliente e saída do Flow

| Campo        | Valor                                                                                         |
| ------------ | --------------------------------------------------------------------------------------------- |
| Status       | Em execução (058.1 a 058.6, 058.8 e 058.9 prontas; 058.7, saída do Flow, pendente) |
| Área         | Back_end / Front_End / WebSite / database / legispro                                          |
| Branch       | `feat/feature-058-fechamento-experiencia`                                                     |
| Criado em    | 2026-11-24                                                                                    |
| Responsável  | dono (decisões) / Claude (execução)                                                           |
| Relacionados | Features 048 e 052–057 (mescladas: #613, #614, legispro#50), `docs/features/pendencias-…`      |

## 1. Objetivo

Fechar as pendências deixadas pelas Features 048 e 052–057 com as decisões do
dono, liberar os e-mails ao cliente (agora autorizados) e **tirar o LeadForge
Flow do produto**, deixando só o LegisPro. Cada etapa é uma entrega pequena,
com teste, e nenhuma faz push sem pedido.

## 2. Escopo

Dentro: etapas 058.1 a 058.9 abaixo. Fora: preço, cobrança e gatilho
`saas_charge_insert_guard` (nenhuma etapa mexe neles); exclusão física de
tabelas e dados do Flow (só com plano, backup e aprovação próprios — 058.7).

## 3. Decisões que viram regra

| Assunto | Regra decidida |
| ------- | -------------- |
| Fidelidade | Programa ATIVO cria um **vínculo** com cada cliente que entra. Programa pausado: só os vinculados continuam, novos não entram. Encerrado: cancela o pendente. Atraso **quebra** a sequência e **avisa** o cliente |
| Validade do crédito | Já é configurável por programa (`expiresAfterDays`); sem trabalho novo |
| Lista de espera | Conversão = concluir o cadastro; descadastro por e-mail; **anonimizar 3 meses** depois |
| Onboarding LegisPro | "Perfil completo" = perfil ideal para usar todas as funcionalidades (ex.: OAB para liberar o monitoramento) |
| Remarketing | O cupom é criado na aba Cupons e **vinculado a um remarketing** (quem vai cancelar ou deixou de pagar) |
| E-mails | Autorizados: confirmação de cancelamento, convite da lista de espera, recuperação, comunicado. Embed aprovado |
| Flow | Excluir 100% do código, rotas, telas e do site; a seção da home vira LegisPro |

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| ----------- | --------- | ------- |
| Marcos e recompensa | `saas-loyalty/{milestones,repository,rewards}.ts`, `onLoyaltyChargePaid` | Estender: vínculo e aviso de quebra |
| Aviso ao cliente | `notifyOrganization` (central) | Usar para o aviso de quebra |
| Envio de e-mail | `lib/email/sender`, `sendAutomaticEmail`, `runBillingNotices` | Usar; padrão de efeito que nunca lança. Teste mocka `@/lib/email/sender` (trava de SMTP) |
| Cupom | `saas-coupons/*`, aba Cupons (Crescimento › Promoções) | Estender: remarketing como vínculo cupom × regra de recuperação |
| Regras de recuperação | `saas-recovery/*` (057) | Estender: canal e-mail e cupom por remarketing |
| Fatos do LegisPro | `saas-onboarding/facts`, foto `SaasProductUsageSnapshot` | Estender: fato `lp.profile` |
| Anonimização | padrão de anonimização da lista de espera (055) | Estender com job |
| Embed | `WaitlistPublic`, página `/lista-espera/[slug]` | Estender: `/embed` com `frame-ancestors` |
| Aviso de processo | `EntityReminder`, `ReminderBell` (legispro) | Estender no legispro |

## 5. Etapas de entrega

| Etapa | Objetivo | Risco | Critério de aceite |
| ----- | -------- | ----- | ------------------ |
| 058.1 | Fidelidade com vínculo: tabela `SaasLoyaltyEnrollment` (programa × organização, código, único); entra só com programa ATIVO; pausado não gera marco para quem não está vinculado; atraso quebra a sequência e emite aviso; encerrado cancela | Alto (dinheiro) | Replay e concorrência não duplicam vínculo nem recompensa; quem entrou antes da pausa continua; quem chegou depois não recebe; quebra gera 1 aviso |
| 058.2 | Perfil ideal do LegisPro (`lp.profile`): fato completo quando o escritório tem o necessário para usar tudo (OAB para o monitoramento etc.); passo de onboarding usa o fato | Médio (2 repositórios) | Passo conclui sozinho; falha da ponte não derruba o sync |
| 058.3 | E-mails autorizados: confirmação de cancelamento/desistência (titular), comunicado por e-mail; envio nunca derruba a ação; trilha | Médio | Mock do remetente; falha de SMTP vira pendência registrada; nenhum teste alcança SMTP real |
| 058.4 | Remarketing: vínculo cupom × regra de recuperação (criado na aba Cupons), canal e-mail na recuperação, e-mail só para o titular da organização | Alto (desconto) | Cupom só se ativo e do produto; desconto calculado no servidor; recuperação cancela ao regularizar |
| 058.5 | Lista de espera: convite por e-mail em lote (botão manual), embed (`/embed`, `frame-ancestors` com lista de domínios), anonimização 3 meses (job) | Alto (PII, rota pública) | Resposta uniforme mantida; domínio não listado não incorpora; dado anonimizado some do export |
| 058.6 | Textos jurídicos sugeridos (finalidade, aceite, pesquisa) em arquivo único versionado, com versão do consentimento | Baixo | Versão do aceite gravada; troca de texto sobe a versão |
| 058.7 | **Saída do Flow:** (a) remover do site e da home (seção vira LegisPro), do menu, do SEO e do catálogo público; (b) remover rotas `api/flow/*`, telas `/flow/*`, `/leadforge-flow`, componentes e testes; (c) tabelas e dados do Flow **permanecem** até aprovação própria com backup | **Alto** | Nenhum link ou rota do Flow; build, arquitetura e `jobs.test` verdes; LegisPro e cobrança intactos |
| 058.8 | Candidatas aprovadas: aviso de processo ao advogado responsável (legispro), cancelar pelo painel do LegisPro, recriar recorrência do cartão, pesquisa pós-suporte (cada uma com sub-plano curto antes do código) | Médio–alto | Por sub-plano |
| 058.9 | Dívidas pequenas: status "mesclada" nas Features 048 e 052–057, `toCsv` para `lib/shared/`, teste dos assentos | Baixo | Docs e testes verdes |

## 6. Segurança

E-mail sempre pelo remetente central, só ao titular, sem dado pessoal em log;
embed só em domínios da lista; exclusão do Flow sem apagar dado de cliente;
nenhuma etapa lê organização por id do corpo da requisição.

## 7. Validação

`check-rapido` por etapa, testes de arquitetura e de tenant em toda etapa;
`make check` completo uma vez ao fim, antes do push. UI só vale depois de vista
no navegador (o dono confere ao final).

## 8. Riscos e pontos em aberto

- **Flow (058.7):** o catálogo, a indicação, a cobrança e o site têm menções ao
  produto `leadforge_flow`; a remoção do código não pode quebrar organizações já
  gravadas. Decisão pendente: o que fazer com tabelas e dados (manter, exportar
  ou apagar com backup).
- Cupom e e-mail (058.4) mexem em desconto: revisão do dono antes de ligar.

## 9. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-24 | Plano | Plano escrito a partir das decisões do dono | — | Aguarda aprovação para executar |
| 2026-11-24 | 058.1 | Migration `20261215120000_loyalty_enrollment_058` (+`down.sql`, só no `leadforge_test`, diff vazio): `SaasLoyaltyEnrollment` (único programa × organização, código `FID-…`). `onLoyaltyChargePaid`: programa ATIVO vincula quem paga (`createMany skipDuplicates`); PAUSADO só vale para quem já é vinculado; pagamento em atraso de quem mantinha a sequência marca a quebra no vínculo; o job `saas-fidelidade-processar` avisa o cliente (categoria Financeiro, 1 aviso por quebra, fora da transação do pagamento). Admin mostra "N vinculado(s)"; o cliente vê o próprio código | — | 4 testes de integração novos (vínculo + replay, pausa, quebra com aviso único, encerrado) e 22 de fidelidade verdes; tsc, eslint, arquitetura, tenant e cron verdes. Premissa: quem já era cliente entra no programa no próximo pagamento confirmado (não há vínculo retroativo em massa). `FidelidadeCliente` mora em `components/flow`: mover na 058.7 |
| 2026-11-24 | 058.2 | Novo fato `lp.profile` (perfil ideal = contato do escritório preenchido **e** OAB cadastrada, decisão do dono: sem OAB o monitoramento não funciona). Entra no catálogo fechado e na lista do editor de passos; a ponte do LegisPro já enviava os dois dados, então não houve mudança no legispro nem migration | — | Teste puro do fato (só um dos dois não conclui); 36 testes do onboarding verdes. Os passos já gravados não mudam: o admin escolhe o fato novo ao editar o passo |
| 2026-11-24 | 058.3 (parte 1) | E-mail de confirmação ao titular quando cancela e quando desfaz o cancelamento (`saas-billing/cancellation-mail.ts`): só ao titular (e-mail lido do usuário), uma vez por pedido (chave do pedido), nunca lança nem desfaz o cancelamento; falha vira evento `email_failed`; texto sem valor e sem dado de cartão; tema do LegisPro | — | 3 testes puros do texto + 3 de integração (remetente simulado: titular, idempotência, desfazer, falha de SMTP) e 640 testes de billing/arquitetura/tenant verdes. Falta: comunicado por e-mail (B4), que vira a parte 2 |
| 2026-11-24 | 058.3 (parte 2) | Comunicado também por e-mail (B4): migration `20261215130000_broadcast_email_058` (+`down.sql`, só no `leadforge_test`, diff vazio) com `SaasBroadcast.sendEmail` (padrão falso, comunicados antigos seguem só na central). `saas-client-notifications/broadcast-mail.ts`: vai só ao titular da assinatura do produto, texto escapado, nunca lança; o job envia quando a notificação é CRIADA (repetir cai em `duplicate`, sem reenvio) e, com e-mail, só entrega na hora marcada (nada sai antes). Tela: caixa "Enviar também por e-mail ao titular" e selo "E-mail" | — | 3 testes unitários do envio (titular, escape, falhas) + 3 de integração (sem marca, sem titular, agendado, rascunho) e 182 testes de notificações/arquitetura/tenant/cron verdes. Limite conhecido: falha de SMTP no comunicado não reenvia (o aviso na central já foi entregue) |
| 2026-11-24 | 058.4 | Remarketing por cupom e e-mail na recuperação. Migration `20261215140000_remarketing_058` (+`down.sql`, só no `leadforge_test`, diff vazio): `SaasCoupon.remarketingReason` (nulo = cupom comum, com CHECK nos motivos) e canal `INTERNAL_EMAIL` na regra. O cupom é criado em Planos › Cupons já ligado a um motivo de recuperação; a regra só aceita cupom ativo, do produto e marcado para o MESMO motivo; a tela da regra oferece só esses cupons. Canal "Central + e-mail": o job envia e-mail ao titular junto com o aviso (uma vez por tentativa; repetir o job não reenvia). `broadcast-mail.ts` virou `client-email.ts` (`sendClientEmail`), usado por comunicado e recuperação. Editar a regra sem informar o canal NÃO o reseta | — | Testes de integração (cupom comum/outro motivo recusado, e-mail ao titular com o cupom no texto, sem reenvio, canal preservado na edição) e de componente; 334 testes (cupons, recuperação, notificações, painel, arquitetura, tenant, cron) verdes. Sino do LegisPro: central de notificações passou a usar o ícone de caixa de entrada (legispro `b2c5e6e`, local) |
| 2026-11-24 | 058.5 | Lista de espera. (1) Retenção de **3 meses** (`RETENTION_MONTHS`; listas fechadas há mais tempo são anonimizadas no próximo job). (2) Convite por e-mail: migration `20261215150000_waitlist_invite_email_058` (+`down.sql`, só no `leadforge_test`, diff vazio) com `inviteEmailSentAt`; `saas-waitlist/invite-mail.ts` e rota `POST …/lotes/:batchId/enviar-emails` — botão MANUAL com confirmação, só quem está convidado no lote, uma vez por pessoa, com link do cadastro e de saída; falha de uma pessoa não derruba as outras. (3) Embed: o Master cadastra os sites (`embedOrigins`, só https, sem caminho/curinga/credencial); página `/lista-espera/[slug]/embed`; o middleware monta o `frame-ancestors` com as origens da lista (consulta `…/embed-origins`, cache 30 s, falha = só o próprio site) e `next.config` tira o X-Frame-Options só dessa página; a tela mostra o código `<iframe>`. (4) **Bug corrigido** (existia desde as Features 053/055/057): em Zod 4 `.partial()` mantém os padrões, então editar parte de um registro zerava o resto — pausar uma regra de recuperação repunha espera/tentativas/intervalo, editar um comunicado apagava público/prioridade/e-mail e editar uma lista apagava interesses e selo. Os três esquemas de edição agora partem de formas SEM padrão | — | Testes: origem do embed (aceita/recusa), `frame-ancestors` (descarta injeção de diretiva), middleware, e-mail do convite (envio, falha parcial, marca), componente (confirmação, sites) e 3 testes de regressão da edição parcial; 368 testes + arquitetura/tenant/cron verdes. A consulta do middleware usa a origem do próprio pedido: conferir no ambiente com proxy |
| 2026-11-24 | 058.6 | Textos jurídicos sugeridos num módulo puro versionado (`saas-waitlist/legal-texts.ts`): finalidade específica, consentimento, direito de sair e prazo de guarda (3 meses, a mesma constante da retenção). A tela da lista ganhou o botão "Usar texto sugerido (finalidade e aceite)"; mudar o texto continua subindo a versão do aceite no servidor | — | Testes: cabem nos limites, dizem finalidade/saída/prazo, passam na validação, prazo acompanha a constante; componente. **A revisão jurídica final é do dono antes de abrir uma lista** |
| 2026-11-24 | 058.8 | Candidatas aprovadas. (1) **Aviso de processo** (legispro `af1a691`): ao chegar publicação de um processo com advogado responsável ATIVO, o sync cria um lembrete para ele (sino de Lembretes, não a central), idempotente por publicação, sem o texto da publicação, nunca derruba o sync. (2) **Cancelar pelo painel do LegisPro** (legispro `da0352c`): link "Cancelar a assinatura" na página do plano abre a LeadForge já no bloco de cancelamento (`#cancelar`), onde o titular confirma com 2FA — cancelar de dentro do LegisPro exigiria a ponte executar ação do titular, o que fica fora por segurança. (3) **Recorrência do cartão**: investigada; o banco só deixa soltar o vínculo da recorrência morta quando a forma de pagamento muda (trava `saas_subscription_external_immutable`), então NÃO foi enfraquecida; o caminho suportado (trocar a forma e voltar ao cartão cria recorrência nova) agora está explicado na mensagem de "desfazer cancelamento". (4) **Pesquisa pós-suporte**: gatilho `AFTER_SUPPORT` passa a valer quando o chamado do pedido de suporte da pessoa é FECHADO (janela de 14 dias; chave `support:<pedido>`: um chamado, uma pesquisa; prioridade sobre o trimestral; só usuário LeadForge `lf:`) | — | Testes: 4 do aviso de processo (legispro) e 4 novos de elegibilidade (pós-suporte); sem teste de integração do banco com ticket real (cobre a regra pura e a leitura simples). Mensagem de "desfazer cancelamento" atualizada |
| 2026-11-24 | 058.9 | Dívidas: a exportação CSV/XLSX saiu de `faturamento-horas/export` para `lib/shared/table-export.ts` (4º uso; o módulo antigo reexporta os mesmos nomes) com teste próprio; status das Features 048 e 052–057 e do índice passou para "Mesclada". Assentos da fidelidade (Flow) ficam SEM teste próprio de propósito: o Flow vai sair (058.7) | — | 820 testes (shared, faturamento, relatórios, lista de espera, NPS, painel, flow, arquitetura, tenant, cron) verdes; tsc e eslint limpos |
