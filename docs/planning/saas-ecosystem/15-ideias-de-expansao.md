# 15 — Ideias de expansão

Classificação para decidir o que vira módulo, o que espera e o que não se vende. Notas altas não autorizam construção. IA continua fora até pedido explícito.

Escala: alto, médio, baixo. Custo inclui infra e operação, não só código. Demanda é hipótese de mercado, não pesquisa.

## Já dá para empacotar

| Ideia | Valor | Demanda | Custo | Complexidade | Risco | Situação |
| --- | --- | --- | --- | --- | --- | --- |
| CRM e vendas (`flow.crm`) | alto | alta | baixo | baixa | médio: tenant de cliente ainda não existe | **EXISTENTE** no painel |
| WhatsApp (`flow.whatsapp`) | alto | alta | alto | média | alto: banimento, SEC-007, abuso no Free | **EXISTENTE** |
| Projetos, tarefas, aprovações | alto para a agência | média no SaaS | baixo | média | médio: misturar tarefa interna com portal | **EXISTENTE** no painel; portal **PROPOSTO** |
| Financeiro e cobrança da agência | alto internamente | média como módulo SaaS | médio | alta | alto: dinheiro e o ciclo de 7 dias | **EXISTENTE** na LeadForge; módulo SaaS **PROPOSTO** |
| Marketing e calendário editorial | médio | média | médio | média | médio: publicação em rede de terceiros | **EXISTENTE** |
| Portal do cliente da agência | alto na operação | alta para quem já é cliente | médio | média | alto: IDOR entre clientes | tokens **EXISTENTE**; conta **PROPOSTO** |
| ERP essencial | alto | alta no jurídico | médio | alta | alto: sigilo | **DEPENDE DE AUDITORIA** no `legispro` |

## Proposto para o catálogo, ainda sem preço público

| Ideia | Valor | Demanda | Custo | Complexidade | Risco | Por que não é função avulsa |
| --- | --- | --- | --- | --- | --- | --- |
| Pacote Plus / Premium por produto | alto | alta | baixo | média | médio: SKU demais | é o atalho de vários módulos |
| Módulo avulso de WhatsApp extra e de honorários jurídicos | alto | média | médio | média | médio | o cliente entende o que está comprando |
| Complemento de usuário e de armazenamento | alto | alta | baixo | baixa | baixo se não houver cobrança surpresa | bloco com teto escolhido |
| Relatórios de funil e atendimento | médio | média | baixo | média | baixo | entram em `flow.analytics`, não um preço por gráfico |
| Automação visual | alto | alta | médio | alta | alto: loop e mensagem sem opt-in | um módulo, quando o motor existir; hoje o webhook não basta |

## Futuro — não vender nesta onda

| Ideia | Valor | Demanda | Custo | Complexidade | Risco | Motivo de esperar |
| --- | --- | --- | --- | --- | --- | --- |
| Agentes de IA no Flow | alto | alta | alto | alta | alto: custo, invenção de preço, LGPD | opt-in do plano SaaS vigente; pré-pago se vier |
| IA jurídica (petição, resumo, risco) | alto | alta | alto | alta | alto: responsabilidade profissional | legado só planeja; não está auditado no `legispro` |
| Módulos por área do direito | médio | média | alto | alta | alto: parecer jurídico embutido | não há produto; prometer área é risco de oferta |
| Portal da parte | médio | média | médio | alta | alto: dado de processo em mais uma sessão | não misturar com o Client Hub |
| Omnicanal além de WhatsApp e Telegram (Instagram, e-mail, voz) | médio | média | alto | alta | médio | Fase 6 antiga do plano SaaS, ainda pendente |
| API pública para o cliente integrar | médio | baixa no início | médio | alta | alto: virou a Fase 7 removida | contrato de máquina com o LegisPro não é essa API |
| SSO entre produtos | médio | média | médio | alta | médio | link curto resolve o MVP |
| Multi-tenant para vender o Flow a outras agências | alto | média | alto | alta | alto | espaços atuais não são clientes; Tickets seguem congelados |

## Diferenciação que cabe na LeadForge

Prioridade sugerida, sem abrir código agora:

1. Operação comercial completa no Flow (CRM + WhatsApp + cobrança) com Free de verdade e teto duro. Poucos concorrentes entregam o pós-venda no mesmo lugar sem obrigar o plano caro no primeiro dia.
2. ERP jurídico com catálogo da LeadForge e dado no LegisPro. A página de vendas fala de plano; o processo não sai do escritório.
3. Desconto claro para quem já contrata a agência, sem embutir o serviço no software.
4. Excesso visível e exportável, em vez de conta apagada no dia 91.

O que não diferencia e aumenta risco: dezenas de add-ons de R$ 9, área do direito como SKU, IA sem teto, e um portal único para cliente da agência e parte de processo.
