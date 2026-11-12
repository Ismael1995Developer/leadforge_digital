# 11 — Decisões pendentes

Quem decide é o proprietário. D1 e D2 foram definidas nesta atualização. As outras linhas seguem **DECISÃO PENDENTE**. A coluna "Sugestão" não é escolha feita, salvo onde a situação diz "Definida".

## Bloqueiam a Fase 2 (cobrar plano)

| # | Decisão | Situação | Por que importa |
| --- | --- | --- | --- |
| D1 | Free permanente, com promoção de 90 dias que volta ao Free, sem cobrança e sem exclusão | **Definida** pelo proprietário em 2026-11-04. Implementação continua **PROPOSTO** | O ciclo atual cobra no fim do teste de 7 dias. Esse ciclo não é o Free |
| D2 | Tratamento do excesso depois da promoção | **Definida** na forma: não cobrar, não apagar, bloquear crescimento e manter leitura/exportação. Os números de cota de cada produto seguem **DECISÃO PENDENTE** em D6 | Evita transformar o fim da promoção em suspensão |
| D3 | Provedor da assinatura | **Definida em 2026-11-12:** Mercado Pago. Adaptador na Feature-022 | O doc do LegisPro já cita Mercado Pago; isso não vale sozinho para o ecossistema |
| D4 | Estorno | **Definida em 2026-11-12:** pedido aprovado manualmente pelo Master, executado no Mercado Pago e confirmado por releitura; 7 dias no primeiro pagamento (P-1: integral e sem negar, CDC art. 49, confirmada; texto final com advogado) | `Payment` já tem status `refunded`, sem política |
| D5 | NFS-e | **Definida em 2026-11-12:** integração automática adiada; emissão fiscal externa obrigatória quando aplicável (P-6) | Não há emissão neste repositório |
| D6 | Preços iniciais dos pacotes e tetos da matriz em `12-catalogo-modular.md` | **INTERNAL_TEST em 2026-11-05.** Free: 1 usuário, 10 negócios, 100 MB, CRM/projetos/analytics básicos, sem WhatsApp, automação ou IA. Plus: 3 usuários, 200 negócios, 2 GB, módulos completos, 1 WhatsApp e 100 automações/mês. Premium: 10 usuários, 1.000 negócios, 10 GB, analytics avançado, 3 WhatsApp e 1.000 automações/mês. IA fica complemento. Promoção: 90 dias no teto Plus, sem WhatsApp, IA ou consumo externo. Sem preço e sem publicação | Aprovação preliminar da cota de teste. **Definida em 2026-11-12:** preços e limites administrados pelo Master, publicados de forma dinâmica (Feature-022); a tabela de teste vira preço só por publicação do Master |
| D20 | Módulos vendidos sozinhos ou em pacote, sem preço por função pequena | **Definida** em 2026-11-04. Catálogo proposto em `12` e `14` | Evita dezenas de SKUs de R$ 9 |

## Bloqueiam a fronteira jurídica

| # | Decisão | Sugestão | Por que importa |
| --- | --- | --- | --- |
| D7 | Repositório do ERP | `legispro`, API e links; legado só consulta | Há três pastas. A estratégia vizinha já separa legado, SaaS e site piloto |
| D8 | Nome comercial | Manter LegisPro até ordem contrária | "ERP Jurídico" neste plano é o papel, não necessariamente a marca |
| D9 | Controlador dos dados do processo | Escritório controlador; software como operador. Texto com advogado | Engenharia não fecha base legal |
| D10 | Backup e cifra na VPS | Confirmar runbook, teste de restore e quem tem disco, nos dois bancos | SEC-011 confirma existência, não o ensaio |
| D11 | Mesma VPS ou host separado para o LegisPro | Banco separado de qualquer forma; host separado se a medição não tiver folga | Capacidade não foi medida em 2026-11-04 |

## Podem esperar o MVP interno

| # | Decisão | Sugestão |
| --- | --- | --- |
| D12 | SSO | Adiar. Link de curta duração e login local em cada produto |
| D13 | Client Hub cobrado à parte | Não cobrar. O Hub acompanha serviço de agência |
| D14 | 2FA obrigatório no Hub no primeiro release | Senha de 8 e convite de uso único no MVP; 2FA na fase comercial se SEC-002 ainda estiver aberta para o admin |
| D24 | Base do acesso assistido do Master ao Hub | **DECISÃO PENDENTE.** Sugestão: cláusula do contrato de serviço ou consentimento do titular no Hub, gravados antes da primeira sessão. A proposta em `cybersecurity/acesso-assistido-hub.md` não abre suporte sem esse registro |
| D23 | Prazo de 2FA para admin antigo e se o colaborador entra nessa obrigação | Proposta em `cybersecurity/contas-saas.md`: master obrigatório no Ciclo 3; cliente Free pode adiar uma vez; contas antigas não são bloqueadas por este documento. O prazo e o colaborador continuam **DECISÃO PENDENTE** (SEC-002) |
| D15 | Desconto automático para quem já é cliente da agência | Desligado no default. Regra no admin, com vínculo a `Client` e contrato ativo |
| D16 | IA no Premium | Fora. O plano SaaS vigente exige pedido explícito para ligar IA |
| D17 | Portal do cliente do advogado (cliente da parte) | Fora do LegisPro nesta onda. Não misturar com o Client Hub |
| D18 | Fatura de assinatura | **Definida em 2026-11-06 (Ciclo 5):** faturamento SaaS em tabelas independentes da agência (`SaasSubscription`, `SaasCharge`, `SaasPaymentAttempt`, `SaasBillingEvent`). Substitui a sugestão de estender `Invoice`: ela exigiria exclusão em pelo menos seis leitores de receita e carregaria `Client` e tenant fixo. Detalhe em `docs/features/Feature-015-assinaturas-saas.md` |
| D19 | Multi-tenant para vender o Flow a outras agências | Projeto futuro, separado do congelamento dos Tickets MyFamily |
| D21 | Upgrade no meio do ciclo | **Definida em 2026-11-12:** vale no próximo período, sem prorrata |
| D22 | Desconto do pacote contra a soma dos avulsos | Pacote mais barato que comprar os módulos um a um; percentual na versão |
| D25 | Quando a promoção de 90 dias termina ao assinar | **Definida em 2026-11-06 (Ciclo 5):** só quando a assinatura paga for efetivamente ativada (pagamento confirmado). Cobrança pendente no checkout nunca encerra a promoção |
| D26 | Ciclo dos complementos | **Definida em 2026-11-06 (Ciclo 5):** acompanham o período principal da assinatura, sem proporcionalidade até a D21 ser aprovada |
| D27 | Fuso das datas de assinatura | **Definida em 2026-11-06 (Ciclo 5):** data comercial (vencimento, régua, virada de período) em America/Sao_Paulo; todo instante persistido em UTC |

## Bloqueiam o Ciclo 6 (direitos nos módulos operacionais)

Origem: auditoria da `docs/features/Feature-017-saas-operacional-ciclo-6.md` (2026-11-07 e 2026-11-09). D33 a D36 estão aprovadas. D37, D39, D40, D41 e D42 foram **aprovadas** em 2026-11-09 conforme a sugestão; D38 foi **decidida** em 2026-11-09 com o relatório externo da consulta I.0 (Bug-021, seção 6.6).

| # | Decisão | Sugestão | Por que importa |
| --- | --- | --- | --- |
| D33 | Plano de dados da organização SaaS: hoje `SaasOrganization` não tem `Tenant`, e o cliente não tem onde guardar negócio, tarefa ou arquivo | Um `Tenant` por organização, criado na provisão, com vínculo único; adaptar só os módulos do Free (CRM, clientes, projetos, tarefas, analytics). Alternativa: esperar a Fase 3 (D19) e parar o ciclo no motor (017.1) | **Definida em 2026-11-09 (APROVADA):** um `Tenant` operacional isolado por `SaasOrganization`, **somente na 017.2**. O isolamento de contas provisionadas é pré-requisito (Bug-021, seção 6.2). Antecipa parte da D19 sem reabrir os Tickets MyFamily |
| D34 | O que o cliente faz em `read_export` e acima do teto | Em `read_export`: excluir (soft) pode, editar não. Em `operate` acima do teto: editar pode, criar não | **Definida em 2026-11-09 (APROVADA):** leitura e exportação autorizadas permanecem após atingir a cota; só novas criações são bloqueadas. Edição e exclusão lógica seguem a recomendação ao lado (o texto aprovado não as menciona). Define a resposta de cada rota de escrita sem apagar dado (D2) |
| D35 | Quem conta na métrica `users` | O titular conta; agente de IA e Master não | **Definida em 2026-11-09 (APROVADA):** contam os membros humanos ativos, inclusive o titular, e os convites pendentes reservam vagas. Agente de IA e Master ficam fora da conta (mantido da recomendação; o texto aprovado não os menciona). Muda o teto efetivo do Free (1 usuário) |
| D36 | Quanto tempo o modo sombra fica antes de bloquear (M4→M7) | Bloquear só depois de a sombra registrar decisões sem falso positivo num tenant de teste | **Definida em 2026-11-09 (APROVADA):** sombra em testes e homologação, sem prazo arbitrário; o bloqueio só liga após aprovação de segurança e regressão. Evita 403 em produção antes de os contadores serem validados |
| D37 | Espaço do tenant SaaS | Chave fixa `marketing` dentro do tenant próprio, numa constante explícita (`SAAS_SPACE`), nunca por omissão. Alternativa: espaço `flow` novo, com `SpaceConfig` e exclusões em seletor, financeiro consolidado e Tickets | **APROVADA (2026-11-09).** Bloqueia a I.3. O isolamento vem do `tenantId`; o espaço é só partição |
| D38 | Conta sem vínculo e sem rascunho (legada) | Manter `allowLegacyByCreationDate = false`; se a consulta I.0 achar contas reais, criar o vínculo por migration de dados aprovada | **DECIDIDA (2026-11-09)**: `allowLegacyByCreationDate = false`. Relatório externo da I.0: 0 contas sem vínculo; ver Bug-021, seção 6.6 |
| D39 | Convite de membro da organização SaaS | Sem convite neste ciclo: o dono cria a conta pela tela de equipe; convites = 0 na conta de assentos (D35). Alternativa: tabela de convite agora (+1 migration) | **APROVADA (2026-11-09).** Bloqueia a 017.3 (equipe) |
| D40 | Escopo mínimo do Free no Ciclo 6 | CRM (negócios, contatos, funis), tarefas, equipe e arquivos; clientes (empresas) e relatórios ficam "planejado". Estreita a lista da D33 | **APROVADA (2026-11-09).** Muda o tamanho da 017.3/017.4 em cerca de 1,5 semana |
| D41 | `features` por módulo (`task`/`stage`/`delivery`, `summary`/`funnel`/`cohort`) | Não aplicar neste ciclo nem anunciar na tela; o motor não as recebe do resolvedor | **APROVADA (2026-11-09).** Bloqueia a 017.4 (tarefas) |
| D42 | Escritas acima do teto não citadas na D34 | Confirmar o que o motor já faz: editar em `operate` acima do teto pode; exclusão lógica em `read_export` pode; reabrir negócio consome `openDeals`; ganho/perda libera; no downgrade ninguém é desativado, só o novo membro é recusado | **APROVADA (2026-11-09)** (confirmação). Bloqueia a 017.3 |

## Decisões de lançamento (2026-11-12, Feature-022)

| # | Decisão | Situação |
| --- | --- | --- |
| D28 | A versão aceita na contratação fica congelada (grandfathering, P-3) | **Definida** |
| D29 | Preço de quem já assina não muda em silêncio; aumento só com novo aceite (P-2) e evidência | **Definida** |
| D30 | Promoção contratada cumpre duração e condições originais | **Definida** |
| D31 | Complemento incompatível é impedido, sem excluir dado | **Definida** |
| P-4 | Chargeback suspende; só o Master reativa | **Confirmada** |
| P-5 | Versão com vigência futura só aparece no site na data | **Confirmada** |

P-1, P-2 e P-6 precisam de revisão de advogado antes do modo `live`.

## Já assumido para este documento (pode ser revogado)

| Assunto | Posição usada aqui | Status |
| --- | --- | --- |
| Free permanente + promoção de 90 dias | Definido em 2026-11-04. Não é o `TRIAL` de 7 dias | regra de produto; código ainda não existe |
| Módulo avulso ou pacote, sem preço por função | Definido em 2026-11-04 (D20) | catálogo em `12`–`15`; código ainda não existe |
| Não implementar neste passo | Só Markdown em `docs/planning/saas-ecosystem` | cumprido nesta atualização |
| Não unir bancos | Cada produto com o seu Postgres | **PROPOSTO** |
| Não criar assinatura de fornecedor novo | Reusar gateway, fila, token, ciclo e entitlement | **PROPOSTO** |
| Não desenvolver no `legispro-legacy` | Feature jurídica nova só em `legispro` | **PROPOSTO**, alinhado ao `REPOSITORY_STRATEGY.md` do vizinho |
| Tickets MyFamily | Continuam single-tenant `leadforge` | **EXISTENTE** como decisão de 2026-09-21 |
| API pública da Fase 7 antiga | Continua removida | **EXISTENTE** no `PLANO-EVOLUCAO-SAAS.md` |

## Próximo passo

Responder D3 e D7 por escrito neste arquivo. D1, D2 e D20 já estão definidas. Com D7 dá para abrir o primeiro `Feature-NNN` só da etapa M1 (versão comercial e resolvedor, sem página pública e sem fatura). D3 continua bloqueando a etapa M6. D6 e D22 podem esperar o admin em rascunho.
