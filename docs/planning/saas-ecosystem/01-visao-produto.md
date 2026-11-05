# 01 — Visão de produto

Quatro áreas, quatro compradores. Elas compartilham marca e, no desenho proposto, catálogo e status de assinatura. Não compartilham banco nem prontuário.

## 1. Client Hub

**PROPOSTO** como produto de relacionamento. Parte da superfície já existe sem login de cliente.

Portal externo para o cliente da agência acompanhar projeto, serviço contratado, entrega, aprovação, arquivo e solicitação. Quem entra é o cliente final da LeadForge (ou da operação de cada espaço), não o assinante do ERP jurídico.

Hoje o cliente age por links de uso único ou por token: proposta, contrato, cobrança e, no espaço de chamados, o portal público de tickets. Não há conta de cliente com sessão neste repositório (`docs/architecture/ciclo-vida-cliente.md`: não há acesso do cliente final aqui).

O Hub não vende advocacia e não abre processo jurídico.

## 2. LeadForge Flow

**EXISTENTE** como sistema interno de operação comercial. **PROPOSTO** como produto SaaS empacotado.

CRM, WhatsApp, automação, atendimento e serviços comerciais que a própria agência já usa: negócio, pipeline, proposta, contrato, cobrança, inbox, templates e ciclo de vida do cliente de pacote digital.

Vender o Flow para terceiros exige um tenant de cliente que o modelo atual não é. Os espaços `marketing`, `solar`, `myfamily` e `particular` são unidades da própria operação, não escritórios clientes (`docs/architecture.md`, "Tenant e space").

## 3. ERP Jurídico

**PROPOSTO** como produto SaaS independente, com página comercial, planos, contratação e acesso próprios.

Nome de trabalho neste plano: ERP Jurídico. Nome de produto nos repositórios vizinhos: LegisPro. A pasta local `erp-juridico` é o legado (`legispro-legacy`), não o produto a evoluir. Detalhe e evidência em [07-erp-juridico.md](07-erp-juridico.md).

Público: advogados e escritórios. Contratação pelo site do produto. Acesso no aplicativo do LegisPro. A LeadForge informa se a assinatura está válida e manda o usuário pelo link certo. O conteúdo do processo não volta para o CRM da agência.

## 4. Billing e administração

**EXISTENTE** para faturar serviços da agência e pacotes do site. **PROPOSTO** como control plane do ecossistema: catálogo de produtos, módulos, planos, assinaturas, promoções, descontos, cobranças e controles administrativos.

O painel administrativo configura preço, módulo, limite, prazo promocional, cupom, elegibilidade, desconto de cliente da agência e regra de renovação. Uma alteração comercial cria versão nova. Assinatura já vendida guarda a versão que o cliente aceitou.

## O que cada área não é

| Área | Não é |
| --- | --- |
| Client Hub | Substituição do painel interno nem do ERP jurídico |
| LeadForge Flow | Escritório de advocacia nem portal do cliente final da agência |
| ERP Jurídico | Módulo dentro do schema da LeadForge |
| Billing/Admin | O financeiro operacional da agência (contas, folha, distribuição de lucro), embora reutilize a trilha de `Invoice` e `Payment` |

## Jornada proposta

1. A organização se cadastra no produto, sem cartão e sem contratar a agência.
2. Nasce em **Free** permanente e, na mesma hora, recebe a **promoção** da versão vigente (default 90 dias de benefícios Premium elegíveis). A promoção não é fatura nem assinatura paga.
3. No fim da promoção os direitos voltam ao Free da versão que essa organização recebeu. O dado fica. O que passar do limite Free continua armazenado, legível e exportável, e deixa de crescer.
4. Plus e Premium são contratos de software, com módulos e limites da versão aceita. Upgrade, downgrade e cancelamento recalculam o direito efetivo sem apagar histórico.
5. Serviço da agência (site, tráfego, conteúdo, engenharia) continua no fluxo proposta → contrato → cobrança, fora da cota do plano de software.
6. Cliente da agência pode receber desconto configurado no admin. Pagar o software não cria contrato de serviço.
7. Inadimplência, cancelamento e reembolso seguem a política versionada da assinatura paga. O Free não entra nessa régua.

Itens 1 a 4, 6 e 7 são **PROPOSTO**, com a forma Free + promoção definida pelo proprietário. O item 5 é **EXISTENTE** no fluxo comercial descrito em `docs/architecture.md` ("Domínios principais" e "Aceite → cobrança inicial").

## Relação com o plano SaaS antigo

`docs/PLANO-EVOLUCAO-SAAS.md` descreve a jornada do sistema interno para um produto de atendimento (Fases 0–6). A Fase 7 (API pública) foi removida desse plano, e o multi-tenant completo dos Tickets está congelado (decisão de 2026-09-21).

Este ecossistema não reabre essa Fase 7 nem o multi-tenant dos Tickets. A API entre LeadForge e LegisPro é contrato de máquina entre dois produtos da mesma empresa, não API pública para terceiros.
