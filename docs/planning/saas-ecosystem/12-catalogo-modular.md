# 12 — Catálogo modular

Regra definida pelo proprietário em 2026-11-04: módulo comercial pode ser contratado sozinho ou dentro de um pacote. Função pequena não tem preço. A implementação continua **PROPOSTO**. As análises de [02-auditoria-sistemas.md](02-auditoria-sistemas.md) e [03-arquitetura-escalabilidade.md](03-arquitetura-escalabilidade.md) permanecem.

## O que é vendável

| Nível | Cobra? | Exemplo |
| --- | --- | --- |
| Produto | Sim, como vitrine e catálogo próprio | LeadForge Flow, ERP Jurídico |
| Pacote | Sim | Free, Plus, Premium, e pacotes nomeados futuros |
| Módulo | Sim, se estiver fora do pacote ativo ou como complemento de cota | WhatsApp e atendimento |
| Função | Não | Filtro do Kanban, etiqueta, modelo de mensagem |
| Complemento | Sim, com teto escolhido na compra | Mais usuários, mais armazenamento, mais conversas |

Serviço da agência (site, mídia, conteúdo, engenharia) continua em `Service`, `Combo`, `Proposal` e `Contract`. Não vira módulo de software.

## Chaves propostas — LeadForge Flow

Situação da função por baixo do módulo. O módulo inteiro é a unidade de preço.

| Módulo | Funções que agrupa | Situação | Free | Plus | Premium | Avulso |
| --- | --- | --- | --- | --- | --- | --- |
| `flow.crm` | Negócio, pipeline, contato, meta simples | **EXISTENTE** (`Deal`, `Pipeline`, `CrmContact`) | sim, teto baixo | sim | sim | incluso nos pacotes |
| `flow.whatsapp` | Inbox, conexão, histórico, departamento | **EXISTENTE** (gateway e Cloud API) | 1 conexão, cota baixa | cota do pacote | cota do pacote | sim, conexão extra |
| `flow.templates` | Mensagens prontas | **EXISTENTE** (`MessageTemplate`) | sim | sim | sim | não se vende só |
| `flow.automacao` | Régua gatilho → condição → ação | **FUTURA** (hoje só webhook `Automation`) | não | não | sim, quando existir | sim, depois que existir |
| `flow.marketing` | Calendário editorial, publicação | **EXISTENTE** no painel da agência | não | leitura | sim | sim |
| `flow.analytics` | Relatório de funil e atendimento | **FUTURA** como produto (há metas e campanhas **EXISTENTE**) | não | leitura | sim | não no primeiro corte |
| `flow.financeiro` | Cobrança do cliente final do assinante | **EXISTENTE** como financeiro da agência; SaaS **PROPOSTO** | não | sim | sim | sim |
| `flow.projetos` | Tarefa, projeto, aprovação interna | **EXISTENTE** no painel | não | sim | sim | sim |
| `flow.portal` | Client Hub do assinante para o cliente dele | **PROPOSTO** | não | não | sim | sim |
| `flow.ia` | Agente e sugestão | **EXISTENTE** opt-in no `Tenant`; venda **FUTURA** | não | não | **DECISÃO PENDENTE** | só com teto de custo pré-pago |

`flow.templates` não tem preço próprio: entra junto de `flow.crm` ou `flow.whatsapp`. Cobrar a mensagem pronta à parte quebra a regra de não fatiar função pequena.

## Chaves propostas — ERP Jurídico

Função jurídica no código do `legispro`: **DEPENDE DE AUDITORIA**. A grade comercial é **PROPOSTO** e não copia a do Flow.

| Módulo | Funções que agrupa | Situação | Free | Plus | Premium | Avulso |
| --- | --- | --- | --- | --- | --- | --- |
| `jur.essencial` | Clientes do escritório, agenda, processos no teto Free | documentado no LegisPro | sim | sim | sim | incluso |
| `jur.processos` | Processos acima do Free, prazos, andamentos | documentado | teto Free | teto Plus | teto Premium | complemento de cota |
| `jur.documentos` | Modelos e peças do escritório | documentado | cota Free | cota Plus | cota Premium | complemento de armazenamento |
| `jur.financeiro` | Honorários do escritório | documentado como domínio | não | sim | sim | sim |
| `jur.crm` | Funil do escritório | documentado como domínio | não | sim | sim | sim |
| `jur.ia` | Petição, resumo, risco | **FUTURA** no legado | não | não | **DECISÃO PENDENTE** | não nesta onda |
| `jur.portal_parte` | Portal da parte, não o Client Hub | **FUTURA** | não | não | **DECISÃO PENDENTE** | não nesta onda |
| `jur.area_*` | Trabalhista, família, criminal e outras áreas | **FUTURA** | não | não | não | não vender até existir produto |

Área do direito especializada promete conteúdo e cálculo que o repositório da LeadForge não tem. Fica em [15-ideias-de-expansao.md](15-ideias-de-expansao.md) como oportunidade de alto risco, não como SKU.

## Client Hub da agência

Não é módulo do Free do Flow. É a superfície da LeadForge para o cliente que comprou serviço. **EXISTENTE** por token; conta logada **PROPOSTO**. Ver [08-client-hub.md](08-client-hub.md).

## Matriz resumida — produto, módulo, função, plano, limite

Limites numéricos continuam **DECISÃO PENDENTE** (D6). A tabela usa a sugestão já registrada em [05-planos-e-monetizacao.md](05-planos-e-monetizacao.md).

| Produto | Módulo | Função representativa | Plano em que entra | Limite sugerido |
| --- | --- | --- | --- | --- |
| Flow | `flow.crm` | negócio aberto | Free | 50 negócios ativos |
| Flow | `flow.crm` | negócio aberto | Plus / Premium | 500 / 5.000 |
| Flow | `flow.whatsapp` | conexão | Free | 1 conexão, 200 conversas/mês |
| Flow | `flow.whatsapp` | conexão | Plus / Premium | 2 / 5; conversa no teto do pacote |
| Flow | `flow.whatsapp` | conexão extra | avulso | +1 conexão, cota declarada na compra |
| Flow | `flow.marketing` | calendário | Premium ou avulso | 1 marca no Plus leitura; operação no Premium |
| Flow | `flow.ia` | geração | fora até decisão | teto em centavos, pré-pago, nunca surpresa |
| ERP | `jur.essencial` | usuário | Free | 1 |
| ERP | `jur.processos` | processo ativo | Free / Plus / Premium | 30 / 300 / 2.000 |
| ERP | `jur.documentos` | armazenamento | Free / Plus / Premium | 2 / 20 / 100 GB |
| ERP | `jur.financeiro` | honorário | Plus, Premium ou avulso | sem preço por lançamento |
| Ambos | complemento `seats` | usuário | avulso | bloco de usuários, teto escolhido |
| Ambos | complemento `storage` | arquivo | avulso | bloco de GB, teto escolhido |

Durante os 90 dias, a organização recebe os módulos marcados como elegíveis na versão da promoção, em geral a faixa Premium sem IA. No dia seguinte volta a matriz Free. Dado acima do teto fica, e deixa de crescer. Ver [14-promocoes-e-pacotes.md](14-promocoes-e-pacotes.md).

## O que não entra no catálogo agora

- Cada coluna de Kanban, cada template, cada relatório isolado.
- Flag `showCrm` do espaço interno. Ela esconde menu da operação LeadForge. Não concede SaaS.
- `ClientFeatureEntitlement` **EXISTENTE**: liga add-on de fornecedor a contrato da agência. É o precedente de direito congelado, não o catálogo deste ecossistema.
- Tickets MyFamily como produto vendido. Continuam single-tenant `leadforge`.
