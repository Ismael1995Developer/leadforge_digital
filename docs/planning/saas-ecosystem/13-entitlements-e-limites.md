# 13 — Entitlements, limites e flags

Proposta de controle comercial. Nenhum destes objetos existe como catálogo de ecossistema. O que existe e serve de precedente está em [02-auditoria-sistemas.md](02-auditoria-sistemas.md): `ProposalVersion`, `ClientFeatureEntitlement`, `Coupon`, `Invoice`, `Payment`, `Tenant.aiEnabled` e as flags de espaço.

## Peças

| Peça | Papel | Status |
| --- | --- | --- |
| Product Catalog | Flow, ERP Jurídico, Hub da agência (não vendido como plano) | **PROPOSTO** |
| Module Catalog | Chaves de [12-catalogo-modular.md](12-catalogo-modular.md) | **PROPOSTO** |
| Package | Free, Plus, Premium ou pacote nomeado: conjunto de módulos e tetos | **PROPOSTO** |
| Pricing Rule | Preço do pacote ou do módulo, mensal/anual, moeda, desconto de elegibilidade | **PROPOSTO** |
| Promotion | Benefício com início e fim, sem fatura | **PROPOSTO** |
| CommercialOfferVersion | Foto imutável de pacote, módulos, preços, tetos e promoção | **PROPOSTO** |
| Subscription | Pacote pago ou módulo avulso pago, apontando para a versão | **PROPOSTO** |
| Entitlement | Direito efetivo da organização, calculado, não digitado | **PROPOSTO** |
| Usage limit / consumo | Contador e teto; estouro bloqueia crescimento | **PROPOSTO** |
| Feature flag técnica | Ligar, desligar ou matar um caminho de código | **EXISTENTE** em parte (`Tenant.aiEnabled`, flags de espaço) |
| Trilha administrativa | Quem publicou versão, o que mudou, quando | **PROPOSTO** (há trilha comercial e de auditoria; não há trilha de catálogo) |

Nomes de tabela são de trabalho para a feature futura. Esta página não cria migration.

## Flag técnica e permissão comercial

São verificações diferentes. As duas correm no backend.

| | Flag técnica | Entitlement |
| --- | --- | --- |
| Pergunta | Este caminho de código pode executar nesta instalação? | Esta organização pagou ou recebeu este módulo? |
| Quem muda | Operação da LeadForge, kill switch | Versão comercial, promoção, pagamento |
| Pode conceder módulo grátis? | Não | Só se a versão Free ou a promoção incluir |
| Exemplo já no código | `aiEnabled` default falso; `showCrm` só esconde menu | não há equivalente de SaaS |
| Falha | Recurso some para todos, mesmo quem pagou | Recurso some só para quem não tem o direito |

Ordem no servidor, em toda rota que cria ou lê recurso de módulo:

1. Guard de identidade (sessão, papel, tenant da organização).
2. Entitlement do módulo. Sem direito: 403, sem vazar se o registro existe em outra organização.
3. Limite, se a ação aumenta consumo. No teto: 409, dado antigo permanece.
4. Flag técnica. Se o kill switch estiver desligado, ninguém usa, inclusive Premium.
5. Regra do produto (no LegisPro, o RBAC do escritório). A LeadForge não substitui essa checagem.

O frontend só esconde botão. A rota repete a conta.

## Como o direito é montado

Para cada organização e produto:

1. Começa no pacote Free da versão vinculada no cadastro.
2. Se houver promoção vigente daquela concessão, soma os módulos elegíveis e fica com o teto maior entre Free e promoção.
3. Se houver pacote pago em dia, substitui a faixa pela do pacote pago. A promoção não se soma ao Premium para dobrar cota.
4. Soma módulos avulsos e complementos ativos (usuário, armazenamento, conexão), cada um com o teto comprado.
5. Publica o resultado como entitlement. O nome "Plus" na tela é rótulo.

Mudança de preço publica versão nova e não altera organização já concedida. Upgrade passa a valer quando o pagamento da diferença, ou do novo período, estiver confirmado. **DECISÃO PENDENTE** se a diferença é cobrada na hora ou no próximo ciclo (D21). Downgrade e fim de promoção não apagam dado. Recurso que saiu do direito fica legível e exportável; criação que aumente o excesso é recusada.

Cancelamento de pacote pago no meio do período pago mantém o direito até o fim já pago e depois volta ao Free mais avulsos que continuarem pagos. Cancelar um módulo avulso segue a mesma regra daquele item.

## Consumo sem cobrança surpresa

Estouro não gera fatura. O complemento só entra se a organização comprar um bloco com teto explícito. Não há medição que vira boleto no fim do mês sem aceite.

IA, quando um dia for vendida, entra como bloco pré-pago de custo, no padrão já existente de `Tenant.aiMonthlyLimitCents`. Sem saldo, a chamada não sai. A promoção de 90 dias não inclui IA.

WhatsApp no Free tem cota baixa porque a conexão custa infra e risco de banimento da conta. Passou da cota: para de enviar e receber mensagem nova; o histórico fica.

## Bloqueio depois do vencimento

| Evento | Efeito no direito | Dado |
| --- | --- | --- |
| Fim da promoção | Volta ao Free da versão da organização | preservado, sem crescimento acima do Free |
| Fatura de pacote ou módulo não paga, dentro da carência | mantém a faixa paga | preservado |
| Depois da carência | `READ_ONLY` e em seguida suspensão só da faixa paga; Free permanece | preservado |
| Reembolso do primeiro pagamento | volta ao Free; a promoção não reabre | preservado |

A régua de dias da inadimplência paga está em [06-billing-e-assinaturas.md](06-billing-e-assinaturas.md). Ela não se aplica a quem apenas voltou ao Free.

## Pagamento

O catálogo não escolhe provedor. Quando houver um, a baixa confirma a `Subscription` e só então o entitlement muda. Webhook repetido não concede o módulo duas vezes. Integração futura reusa `Payment` e a chave de idempotência já existentes. Detalhe em [06-billing-e-assinaturas.md](06-billing-e-assinaturas.md).

## Trilha

Publicar versão, conceder promoção manual, aplicar desconto, suspender por abuso e estornar gravam ator, organização, versão anterior, versão nova e motivo. Sem preço vindo do browser e sem payload de processo.

## O que não fazer

- Não usar `showCrm` como entitlement.
- Não deixar o LegisPro decidir que a fatura foi paga.
- Não criar uma coluna por módulo. Módulo é linha de catálogo.
- Não medir uso no cliente e confiar no número que ele envia.
