# 04 — Produtos e módulos

Catálogo proposto. Cada produto tem a própria matriz de módulos. Um módulo ligado no Flow não liga no ERP jurídico.

Status por linha. A faixa Free é o piso permanente. A promoção, por 90 dias na versão inicial, acrescenta benefícios Premium marcados como elegíveis. Plus fica entre os dois quando a promoção acaba. Nada disso está gravado em `Plan`.

## Produtos

| Código | Nome | Onde vive | Status |
| --- | --- | --- | --- |
| `agency_ops` | Operação da agência (uso interno) | Este repositório | **EXISTENTE** |
| `client_hub` | Client Hub | Este repositório, portal novo | **PROPOSTO** |
| `leadforge_flow` | LeadForge Flow | Este repositório, empacotado | **PROPOSTO** (módulos em grande parte **EXISTENTE**) |
| `erp_juridico` | ERP Jurídico (LegisPro) | Repositório `legispro` | **PROPOSTO** como oferta; produto **DEPENDE DE AUDITORIA** |

Serviço da agência (site, mídia, conteúdo, engenharia, honorário de implementação) não é módulo desses planos. Continua em `Service`, `Combo`, `Proposal` e `Contract`.

## LeadForge Flow

| Módulo | Situação no código | Free | Promoção (elegível) | Plus | Premium |
| --- | --- | --- | --- | --- | --- |
| CRM: negócio, pipeline, contato | **EXISTENTE** (`Deal`, `Pipeline`, `CrmContact`) | sim, teto baixo | teto Premium | teto do plano | teto do plano |
| Proposta e contrato da agência | **EXISTENTE** | não | não | não | não |
| Inbox WhatsApp | **EXISTENTE** (gateway + Cloud API) | 1 conexão, cota baixa | cota Premium | cota do plano | cota do plano |
| Telegram operacional | **EXISTENTE** em evolução (Feature-010) | não | sim, se a versão marcar | sim | sim |
| Templates de mensagem | **EXISTENTE** | sim | sim | sim | sim |
| Automação visual | **PROPOSTO** (hoje só webhook `Automation`) | não | quando existir e for elegível | não | sim |
| Campanhas e metas | **EXISTENTE** | não | sim, se elegível | leitura | sim |
| Prospecção | **EXISTENTE** | não | teto já existente por tenant, se elegível | não | sim |
| IA | **EXISTENTE** opt-in no `Tenant` | não | não | não | **DECISÃO PENDENTE** |

Limites (usuários, conversas, conexões) são números de configuração, não constantes no código novo. Valores iniciais ficam em [05-planos-e-monetizacao.md](05-planos-e-monetizacao.md) como proposta.

## Client Hub

| Módulo | Situação | Quem vê |
| --- | --- | --- |
| Ver proposta, contrato e cobrança por link | **EXISTENTE** | contato do cliente da agência, por token ou pelo Hub |
| Conta do cliente e lista de projetos | **PROPOSTO** | só se existir contrato ou entrega visível |
| Aprovar entrega | **PROPOSTO** (há aprovação de chamado, não de entrega de projeto genérica) | o mesmo contato |
| Arquivos do projeto | **EXISTENTE** no painel; portal **PROPOSTO** | o que estiver marcado visível |
| Solicitações / chamados | **EXISTENTE** no portal de tickets | cliente do espaço que usa tickets |
| Pedir serviço novo da agência | fora do plano de software | link para o comercial; Free e promoção não contratam serviço |

O Hub não é um plano Free/Plus/Premium. Organização só de software vê o Hub vazio de entregas da agência. **PROPOSTO.**

## ERP Jurídico

Módulos abaixo são nomes de domínio citados na arquitetura do LegisPro ou no legado. Se o código atual os cobre de ponta a ponta: **DEPENDE DE AUDITORIA**. A grade Free / promoção / Plus / Premium é **PROPOSTO** e independente da grade do Flow.

| Módulo | Free | Promoção, se elegível | Plus | Premium |
| --- | --- | --- | --- | --- |
| Cadastro de clientes do escritório | sim, teto baixo | teto Premium | teto do plano | teto do plano |
| Processos e prazos | teto baixo | teto Premium | teto do plano | teto do plano |
| Agenda | sim | sim | sim | sim |
| Documentos e modelos | cota Free | cota Premium | cota do plano | cota do plano |
| Financeiro do escritório (honorários) | não | sim | sim | sim |
| CRM jurídico | não | sim | sim | sim |
| Portal do cliente do advogado | não | não | não | **DECISÃO PENDENTE** |
| IA jurídica | não | não | não | **DECISÃO PENDENTE** |
| Integrações (agenda externa, tribunal, armazenamento) | não | as que a versão marcar | lista fechada | lista do plano |

Página comercial, tabela de preços e botão de contratação: **PROPOSTO**, no site do próprio produto, com link para o checkout da LeadForge. O site institucional da operação piloto permanece repositório à parte.

## Billing / Admin

| Capacidade | Situação |
| --- | --- |
| Fatura, recorrência, link de pagamento, estorno representado no status | **EXISTENTE** |
| Cupom percentual por espaço | **EXISTENTE** |
| Pacote de site com preço, trial e promoção por data | **EXISTENTE** (`SitePackage.trialDays`, `promoStartsAt`, `promoEndsAt`) |
| Produto de ecossistema, módulo, plano, versão comercial | **PROPOSTO** |
| Assinatura de software com snapshot da versão | **PROPOSTO** |
| Promoção, elegibilidade e desconto de cliente da agência por regra | **PROPOSTO** (cupom atual não distingue "cliente da agência") |
| Painel para editar preço sem alterar assinatura antiga | **PROPOSTO** |
| Uso e franquia | **PROPOSTO** |
| Consulta de assinatura, vencimento, pagamento e inadimplência | **PROPOSTO** (fatura avulsa já é consultável no financeiro) |
| Trilha de alteração administrativa da oferta | **PROPOSTO** (há trilha comercial e de auditoria; não há trilha de catálogo de planos) |
| Conversão Free → Plus → Premium e consumo | **PROPOSTO** |

## Regras de composição — PROPOSTO

- Módulo pertence a um produto. Não há módulo global implícito.
- Módulo comercial agrupa funções. Preço mora no pacote (Free, Plus, Premium) ou no módulo avulso, nunca na função interna. A matriz e as chaves estão em [12-catalogo-modular.md](12-catalogo-modular.md).
- O direito efetivo é calculado no servidor: piso Free da versão da organização, mais o pacote promocional se a data ainda estiver dentro da concessão, mais o pacote pago se o pagamento estiver em dia, mais módulos avulsos ativos. O nome exibido não autoriza. Flag de espaço (`showCrm` e semelhantes) continua só visibilidade interna.
- Plano referencia uma versão de oferta. Trocar módulo, preço ou duração da promoção publica versão nova e só vale para cadastro novo.
- Add-on avulso usa a ideia de `ExternalAddon` / entitlement: liga, desliga, preço congelado na contratação. Não vira coluna nova por fornecedor.
- Serviço de agência referencia `Contract` e `Invoice` atuais. Pode dar direito a desconto no software, nunca o contrário (pagar o software não cria contrato de serviço).
