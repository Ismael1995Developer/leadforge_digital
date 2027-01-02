# Planejamento de features

Toda feature nova começa por um plano escrito aqui, **antes** de qualquer
linha de código. O plano registra a arquitetura escolhida, o que foi
reutilizado e as etapas de entrega. Ele é a referência para quem implementa,
revisa ou faz manutenção depois.

O processo (auditar → planejar → aprovar → executar) está em
`docs/engineering-workflow.md`. Esta pasta guarda o resultado da etapa de
planejamento.

> Não confundir com `docs/FEATURES.md`, o **catálogo** do que já está pronto
> no sistema. Esta pasta guarda o **plano** de cada feature nova.

## Nomenclatura

    Feature-NNN-nome-curto.md

- `NNN`: número sequencial com três dígitos (`001`, `002`, … `120`). Com
  três dígitos a ordem alfabética continua igual à numérica depois da
  centésima feature.
- `nome-curto`: kebab-case, sem acento, de 2 a 5 palavras que identificam a
  feature (`importacao-clientes`, `cronometro-tarefas-api`).
- O número é reservado ao criar o arquivo e **nunca é reutilizado**, nem se a
  feature for cancelada (o status muda para `Cancelada`).
- Etapas da feature são `001.1`, `001.2`, …, e uma microfase descoberta no
  meio do caminho é `001.2B` (ver `docs/engineering-workflow.md`, etapa 7).

O mesmo identificador acompanha o trabalho inteiro:

| Onde                | Forma                                                         |
| ------------------- | ------------------------------------------------------------- |
| Arquivo do plano    | `docs/features/Feature-007-importacao-clientes.md`            |
| Branch              | `feat/feature-007-importacao-clientes`                        |
| Commit / título PR  | `feat(clientes): Feature-007.1 importação por CSV`            |
| Conversa e prompt   | "Feature-007, etapa 2"                                        |

Correção pequena (`fix/...`) não exige plano. Quando a correção mexe em regra
financeira, segurança, tenant/espaço ou migration, ela ganha plano como
qualquer feature.

## Como criar um plano

1. Pegue o próximo número livre no índice abaixo.
2. Copie `_TEMPLATE.md` para `Feature-NNN-nome-curto.md`.
3. Preencha depois da auditoria; o plano nasce com status `Planejada`.
4. Adicione a linha no índice.
5. Atualize o status e a seção "Andamento" a cada etapa entregue.

Status possíveis: `Planejada` → `Aprovada` → `Em execução` → `Concluída`
(ou `Pausada` / `Cancelada`, sempre com o motivo no plano).

## Índice

| Feature | Nome | Área | Status | Branch / PR |
| ------- | ---- | ---- | ------ | ----------- |
| [001](Feature-001-checkout-pagamento-layout.md) | Layout do checkout de pagamento | WebSite + Front_End | Em execução | — |
| [002](Feature-002-metas-inicio-periodos.md) | Metas: início por espaço e visão trimestral/quadrimestral | Back_end + Front_End + database | Implementada | #494 |
| [003](Feature-003-fase-11-remover-reservas-next.md) | Fase 11: remover reservas Next dos prefixos Nest | Front_End + Back_end + docs + test | Implementada | #495 |
| [004](Feature-004-padronizacao-engenharia.md) | Padronização de engenharia (Skill, padrões, gates e CI) | docs + infra | Em execução (PR aberto, aguardando merge) | `feat/feature-004-padronizacao-engenharia` |
| [005](Feature-005-consolidacao-financeira.md) | Consolidação financeira e meta da empresa | Back_end + Front_End + database | Implementada (sem commit) | `feat/feature-005-consolidacao-financeira` |
| [006](Feature-006-seguranca-fase-1.md) | Segurança, Fase 1 da auditoria (downloads, intake, Postgres de dev) | Back_end + infra | Em execução | `fix/feature-006-contencao-download` |
| [007](Feature-007-gastos-variaveis.md) | Gastos Variáveis no espaço Particular | Back_end + Front_End + database | Em execução | `feat/feature-007-gastos-variaveis` |
| [008](Feature-008-planejamento-do-mes.md) | Farmácia, planejamento e sobra do mês no Financeiro Pessoal | Back_end + Front_End | Implementada (commit local, sem PR) | `feat/feature-008-planejamento-do-mes` |
| [009](Feature-009-telegram-mais-avisos.md) | Mais avisos pelo bot do Telegram (atrasada, crítico, tickets, meta) | Back_end + Front_End | Planejada | `feat/feature-009-telegram-mais-avisos` |
| [010](Feature-010-telegram-atendimento-qr.md) | Atendimento pela conta do Telegram (QR) e envio pelo CRM | Back_end + Front_End + database + infra | Em execução (010.1 validada; 010.2 a seguir) | `feat/feature-010-telegram-qr-conexao` (uma por etapa) |
| [011](Feature-011-catalogo-saas-persistencia.md) | Catálogo SaaS persistido, loader e Free de teste | Back_end + database | Em execução (sem commit; branch da 010 preservada) | `feat/feature-010-telegram-qr-conexao` |
| [012](Feature-012-painel-saas-consulta.md) | Consulta administrativa do catálogo SaaS | Back_end + Front_End | Em execução (sem commit; branch da 010 preservada) | `feat/feature-010-telegram-qr-conexao` |
| [013](Feature-013-cadastro-free.md) | Cadastro Free público, desligado por padrão | Back_end + Front_End + database | Em execução (mergeada; flag desligada; isolamento com Bug-021 aberto) | #519 |
| [014](Feature-014-client-hub.md) | Client Hub: vínculo, decisão e página | Back_end + Front_End + database | Em execução (014.1–014.3 mergeadas) | #519 |
| [015](Feature-015-assinaturas-saas.md) | Assinaturas SaaS (Ciclo 5): Plus, Premium e complementos, cobrança independente da agência | Back_end + database | Em execução (015.1–015.6.3 mergeadas; sem tela, provedor real nem job) | #519, #520, #521 |
| [016](Feature-016-landing-leadforge-flow.md) | Landing page do LeadForge Flow e seção da home | WebSite + rota Next | Mergeada | #522 |
| [017](Feature-017-saas-operacional-ciclo-6.md) | SaaS operacional (Ciclo 6): direitos aplicados aos módulos do Flow | Back_end + Front_End + database | Em execução (017.0, 017.1, Bug-021 I.1 e I.2 mergeadas; I.2 não publicada; I.3→017.7 planejadas; D37–D42 decididas) | #523, #524, #525, #526 |
| [018](Feature-018-crm-saas-interno-e-painel-de-planos.md) | CRM "SaaS" interno da agência e painel de planos, valores e módulos | Back_end + Front_End + database | Aprovada; 018.1 em PR |
| [019](Feature-019-gestao-saas-onda-1.md) | Gestão SaaS, onda 1: estrutura, planos, organizações, anúncios e tickets do cliente | Front_End + Back_end + database | Mergeada | `feat/feature-019-gestao-saas` |
| [020](Feature-020-gestao-saas-financeiro-novidades.md) | Gestão SaaS, onda 2: financeiro, cupons e novidades | Back_end + Front_End + database | Mergeada | `feat/feature-020-gestao-saas-financeiro` |
| [021](Feature-021-gestao-saas-relacionamento.md) | Gestão SaaS, onda 3: convites, ajuda, satisfação, risco, votação, indicações e chat | Back_end + Front_End + database | Mergeada | `feat/feature-021-gestao-saas-relacionamento` |
| [022](Feature-022-lancamento-saas-mercadopago.md) | Lançamento da Gestão SaaS: Mercado Pago recorrente, oferta comercial publicada e fechamento | Back_end + Front_End + WebSite + database | Em execução | `feat/feature-022-lancamento-saas-mercadopago` |
| [023](Feature-023-saas-flow-legispro.md) | Dois SaaS: LeadForge Flow e Legispro (planos, acesso, páginas, unificação do ERP jurídico) | Back_end + Front_End + WebSite | Em execução | `feat/feature-022-lancamento-saas-mercadopago` |
| [024](Feature-024-legispro-base-karine-modulos.md) | Legispro: base da Karine, marca própria e módulos por plano | saas/legispro + Back_end + infra | Implementada parcialmente (resto na 025) | `feat/feature-024-legispro-base-karine-modulos` (Legispro) |
| [025](Feature-025-legispro-fluxos-sij-api-whatsapp.md) | Legispro: fluxos, SIJ, valores do processo, API e WhatsApp por tenant | saas/legispro + infra | Aprovada | — |
| [026](Feature-026-legispro-acesso-e-cadastro.md) | Legispro: recuperação de acesso por código e cadastro do cliente | saas/legispro + Back_end + Front_End | Em execução (026.1) | — |
| [027](Feature-027-ia-modelos-saldo-tokens.md) | IA nos SaaS: modelos da plataforma e saldo por tokens | Back_end + Front_End + saas/legispro | Anotada (sem plano) | — |
| [028](Feature-028-planos-nome-e-basic-pago.md) | Planos: nome editável e Basic com preço | Back_end + Front_End + database | 028.1 feita; 028.2 feita (PR #556) | — |
| [029](Feature-029-recursos-extras-contrataveis.md) | Recursos extras contratáveis, com valores editáveis | Back_end + Front_End | 029.1–029.3 feitas; 029.4/029.5 planejadas | — |
| [030](Feature-030-acesso-master-tres-sistemas.md) | Acesso do Master aos três sistemas e telas de entrada | Front_End + Back_end + saas/legispro | Planejada | — |
| [033](Feature-033-legispro-compra-ponta-a-ponta.md) | Compra do LegisPro de ponta a ponta: cobrança live (crédito, débito, Pix), planos, cadastro e entrada no app | Back_end + Front_End + database + WebSite + legispro | Planejada | — |
| [034](Feature-034-seo-paginas-locais-ctr.md) | SEO das páginas locais: atendimento na cidade, títulos pela busca e medição de lead | WebSite | Em execução | `feat/feature-034-seo-paginas-locais-ctr` |
| [035](Feature-035-notificacoes-saas.md) | Notificações de negócio do SaaS (cadastro, pagamento, Pix, estorno, encerramento, ponte LegisPro) no painel da agência | Back_end + Front_End | Em execução | `feat/feature-035-notificacoes-saas` |
| [036](Feature-036-checkout-legispro.md) | Checkout único do LegisPro: plano da landing pré-selecionado, conta + código + pagamento numa tela, 2FA fora da primeira compra, CEP e Turnstile | Front_End + Back_end + database | Em execução | `feat/feature-036-checkout-legispro` |
| [037](Feature-037-emails-legispro-marca-upgrade.md) | E-mails do LegisPro com logo, visual novo e oferta de upgrade (cobrança, cadastro, boas-vindas) | Back_end + legispro | Em execução | `feat/feature-037-emails-legispro-marca-upgrade` |
| [038](Feature-038-growth-engine-crescimento.md) | Growth Engine: indicações, afiliados, promoções e anúncios em Gestão SaaS > Crescimento, para LegisPro e Flow | Back_end + Front_End + database + legispro | Entregue (falta publicar) | `feat/feature-038-growth-engine` |
| [039](Feature-039-comunicacao-html.md) | Comunicação em HTML (cor e movimento) nos anúncios, isolada em iframe sem JavaScript | Back_end + Front_End + database + legispro | Entregue | `feat/feature-039-comunicacao-html` |
| [040](Feature-040-gate-ci-deploy.md) | Gate local em 3 etapas, CI na branch e deploy automático na `main` | infra + docs + `.claude` | Entregue | `feat/feature-040-gate-ci-deploy` |
| [041](Feature-041-legispro-plano-extras-por-api.md) | Plano e extras do LegisPro por API (telas dentro de Configurações) | Front_End + Back_end + legispro | Entregue (#594, legispro#39) | `feat/feature-041-legispro-plano-extras-api` |
| [044](Feature-044-legispro-suporte-indicacoes-anuncio-site.md) | LegisPro: Suporte e sugestões e Programa de indicações em Configurações; anúncio em todas as páginas do site | Front_End + Back_end + WebSite + legispro | Entregue no código | `feat/feature-044-legispro-suporte-indicacoes` |
| [042](Feature-042-legispro-oab-adicional.md) | OAB adicional no LegisPro, cobrada como recurso extra (unidades e cobrança imediata) | Back_end + legispro + database | Entregue no código (042.3 em PR) | `feat/feature-042-legispro-oab-adicional` |
| [043](Feature-043-legispro-sij-por-plano.md) | SIJ incluído no Plus e Premium; no Basic, extra contratado à parte | Back_end + legispro | Entregue (falta publicar) | `feat/feature-043-legispro-sij-por-plano` |
| [045](Feature-045-performance-painel-site.md) | Velocidade do painel, do backend e do site (31 etapas conferidas, 14 entregas) | Front_End + Back_end + WebSite + database + infra | Concluída (mergeada: #601, #602, #605, #606) | `feat/feature-045-performance-3` |
| [046](Feature-046-legispro-performance.md) | Velocidade do LegisPro (as mesmas 31 etapas, 9 entregas) | legispro | Em revisão (046.1–046.9 feitas; legispro#46) | `feat/feature-046-performance` (legispro) |
| [047](Feature-047-programa-afiliados.md) | Programa de afiliados: link, campanhas de comissão (% ou fixo, N mensalidades ou enquanto for cliente) e demo do LegisPro | Back_end + Front_End + database + legispro | Concluída (mergeada: #603, legispro#43, legispro#44) | `feat/feature-047-programa-afiliados` |
| [048](Feature-048-trial-configuravel-e-isencao.md) | Trial ligado/desligado e com dias por produto, cancelamento pelo cliente, conta suspensa após reembolso e isenção de cobrança | Back_end + Front_End + database + legispro | Mesclada | — |
| [049](Feature-049-maioridade-eca-digital.md) | Só maiores de 18: data de nascimento e declaração do ECA Digital em cadastro, checkout, convite e usuários existentes | Back_end + Front_End + database + legispro | Entregue no código (sem commit) | `feat/feature-049-maioridade-eca-digital` |
| [050](Feature-050-reset-versoes-oferta-legispro.md) | Recomeçar a numeração das versões de oferta do LegisPro (versão em vigor vira a 1; antigas sem cliente saem) | database + docs | Entregue no código (rodar na VPS com o dono) | `feat/feature-050-reset-versoes-oferta` |
| [051](Feature-051-turnstile-cliente-legispro.md) | Cliente do LegisPro envia o token do Turnstile em /api/crm/track (managed, CSP, site key no build) | legispro | Entregue no código (PR legispro#49, sem merge) | `feat/feature-051-turnstile-cliente` (legispro) |
| [052](Feature-052-onboarding-configuravel-fatos-legispro.md) | Onboarding configurável por produto, plano e perfil, com fatos de uso do LegisPro e aba Experiência do Cliente | Back_end + Front_End + database + legispro | Mesclada | `feat/feature-052-onboarding-configuravel` |
| [053](Feature-053-central-notificacoes-cliente-saas.md) | Central de notificações do cliente SaaS (sino, categorias, preferências, comunicados) no Flow e no LegisPro | Back_end + Front_End + database + legispro | Mesclada | `feat/feature-053-notificacoes-cliente` |
| [054](Feature-054-pesquisas-nps-satisfacao.md) | Pesquisas NPS e satisfação configuráveis, com painel, filtros e exportação | Back_end + Front_End + database + legispro | Mesclada | `feat/feature-054-pesquisas-nps` |
| [055](Feature-055-lista-de-espera-saas.md) | Lista de espera dos SaaS: página pública, embed, consentimento, descadastro, convites e conversão | Back_end + Front_End + database | Mesclada | `feat/feature-055-lista-de-espera` |
| [056](Feature-056-programa-fidelidade-saas.md) | Programa de fidelidade por tempo de assinatura e renovações pagas, sobre a carteira de crédito (sem indicação) | Back_end + Front_End + database + legispro | Mesclada | `feat/feature-056-fidelidade` |
| [057](Feature-057-recuperacao-clientes-saas.md) | Recuperação de clientes e assinaturas (trial, pagamento, cancelamento, inatividade, onboarding), só com canal interno; depois da 048 | Back_end + Front_End + database | Mesclada | `feat/feature-057-recuperacao` |
| [059](Feature-059-pixel-funil-legispro.md) | Funil de contratação do LegisPro no dataset da landing | Front_End + Back_end + WebSite + legispro | Em execução | `feat/feature-059-pixel-funil-legispro` |
| [060](Feature-060-recibos-pdf-confirmacao-pagamento.md) | Recibos PDF e confirmação de pagamento do SaaS (LegisPro): recibo com número único, e-mail completo com anexo, reenvio, histórico do cliente | Back_end + Front_End + database | Implementada no código | `feat/feature-060-recibos-pdf-confirmacao-pagamento` |
| [061](Feature-061-subscribe-saas-servidor.md) | Subscribe da assinatura SaaS pelo servidor (webhook do Mercado Pago) no pixel institucional, com o navegador deduplicando; sai o Purchase do checkout | Back_end + Front_End | Em execução | `feat/feature-061-subscribe-saas-servidor` |
| [062](Feature-062-proposta-lead-cadastro-pos-pagamento.md) | Proposta para lead sem cliente e cadastro complementar depois do pagamento | Back_end + Front_End + database | Implementada no código | `feat/feature-062-proposta-lead` |
| [063](Feature-063-monitoramento-legispro.md) | Gestão operacional do monitoramento SIJ do LegisPro: chamado estruturado com prazo de 24 h, ações da equipe refletidas no LegisPro, configuração comercial, custo do fornecedor e painel | Back_end + Front_End + database + legispro | Implementada no código | `feat/feature-063-monitoramento-legispro` |
| [064](Feature-064-manutencao-programada.md) | Manutenção programada: aviso informativo da Gestão SaaS ao LegisPro, pop-up uma vez por usuário, ciência no servidor, histórico e números de alcance | Back_end + Front_End + database + legispro | Implementada no código | `feat/feature-064-manutencao-programada` |
| [065](Feature-065-landing-legispro-primeiro-ecra.md) | Primeiro ecrã da landing do LegisPro: aviso de cookies compacto no telemóvel, lista de espera só quando aberta e convite final para os planos | legispro | Implementada no código | `feat/feature-066-landing-legispro-conversao` (legispro) |
| [066](Feature-066-landing-legispro-conversao.md) | Landing do LegisPro orientada à rotina do escritório, com dias da oferta publicada e cadastro em etapas | legispro + Front_End | Implementada no código | `feat/feature-066-landing-legispro-conversao` |
| [067](Feature-067-funil-legispro-crm.md) | Funil comercial do LegisPro sobre o CRM SaaS Gestão e a recuperação já existentes | Back_end | 067.1 no código | `feat/feature-066-landing-legispro-conversao` |
| [068](Feature-068-consumo-rentabilidade-legispro.md) | Consumo e rentabilidade do LegisPro (A6): contrato de consumo dos provedores, histórico, custos e painel | Back_end + legispro | 068.1 no código | `feat/feature-068-consumo-provedores` |
| [069](Feature-069-seguranca-pos-incidente.md) | Segurança pós-incidente: preço do checkout Ultratech no servidor, segredos em tempo constante e containers sem root | Back_end + Front_End + infra + site Ultratech | Aprovada | `feat/feature-069-seguranca-pos-incidente` |
| [071](Feature-071-n8n-cloudflare-access.md) | Service token do Cloudflare Access nas chamadas à API do n8n | Back_end | Concluída (PR aberto) | `feat/feature-071-n8n-cf-access` |
| [072](Feature-072-ultratech-checkout-hospedado.md) | Checkout hospedado da Ultratech na LeadForge (Invoice no espaço solar + /cobranca) | Back_end / Front_End / WebSite | Em revisão (PR aberto) | `feat/feature-072-ultratech-checkout-hospedado` |
| [073](Feature-073-ultratech-contato.md) | Formulário de contato da Ultratech no espaço solar | Back_end / Front_End | Implementada no código (PR #718 mergeado) | `feat/feature-073-ultratech-contato` |
| [074](Feature-074-teste-legispro.md) | LegisPro: teste de 7 dias só com e-mail e senha, data de nascimento opcional e primeira publicação | Back_end / Front_End / database / legispro | Aprovada (bloco 1 em execução) | `feat/feature-074-teste-legispro` |
| [075](Feature-075-marco-zero-precos-legispro.md) | LegisPro: marco zero dos preços (versão 1), preço travado por 1 ano com aceite e Flow fora de venda | Back_end / Front_End / database / legispro | Em execução | `feat/feature-075-marco-zero-precos` |
| [076](Feature-076-login-social.md) | Login social (Google e Microsoft) e cadastro simplificado, identidade centralizada na LeadForge | Front_End / Back_end / database / legispro | Em execução (076.0 a 076.3 mescladas, PR #725; 076.4 a 076.7 em commit local; 076.8 feita, sem commit; primeira versão só Google) | `feat/feature-076-login-social` |
| [077](Feature-077-dados-cadastrais-google.md) | LegisPro: dados cadastrais do teste pelo Google (popup nas últimas 48 h e etapa obrigatória no checkout) | Back_end / Front_End / legispro | Em revisão (PRs abertos, sem deploy) | `feat/feature-077-dados-cadastrais-google` |
| [078](Feature-078-convenios.md) | Convênios do LegisPro: regras por convênio, dias grátis, desconto e aprovação por cliente | Front_End / Back_end / database | Em revisão (sem merge e sem deploy) | `feat/feature-078-convenios` |
| [079](Feature-079-convenios-gestao.md) | Convênios: dados do parceiro, termo, página, QR Code, indicadores e exportação | Front_End / Back_end / database | Em revisão (sobre a 078) | `feat/feature-079-convenios-gestao` |
| [081](Feature-081-delete-por-chave.md) | Exclusão de lançamento cancelado por chave de agente, com concessão própria por espaço | Back_end / Front_End / database | Em revisão (merge só com aprovação do proprietário) | `feat/feature-081-delete-por-chave` |

## Antes deste padrão

Os planos e registros anteriores a 2026-10-27 seguem nos lugares de origem e
**não são renomeados** (há links para eles em código, PRs e outros docs):

- `docs/architecture/*.md`: desenho de cada domínio (Bolten, ciclo de vida,
  provedores, checkout, tickets…);
- `docs/plano-execucao-migracao.md`: migração Next → NestJS / Astro por fase;
- `docs/PLANO.md` e `docs/PLANO-EVOLUCAO-SAAS.md`: roadmap;
- `docs/tickets-*.md`, `docs/financeiro-horas.md` e os outros temas de `docs/`.

Quando uma feature nova continuar um desses temas, o plano novo aponta para o
documento antigo em vez de copiar o conteúdo dele.
