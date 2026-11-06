# 05 — Planos e monetização

Preço em real, editável no admin, nunca constante espalhada no frontend. Os números abaixo são proposta para a primeira versão comercial. **DECISÃO PENDENTE** aprová-los. Até lá são **PROPOSTO**, não tabela de venda.

Cada produto tem a própria grade. Pacote (Free, Plus, Premium) é o atalho. Módulo avulso e complemento de cota têm preço próprio. Função interna não tem. Chaves e matriz: [12-catalogo-modular.md](12-catalogo-modular.md). Regras de pacote e promoção: [14-promocoes-e-pacotes.md](14-promocoes-e-pacotes.md).

Cada produto tem a própria grade. O Free do Flow não é o Free do ERP jurídico: mesmos nomes, configurações independentes.

## Free permanente — regra definida

Definida pelo proprietário. Implementação **PROPOSTO**.

- Cadastro da organização sem cartão e sem contratação de serviço da agência.
- A conta permanece em Free enquanto não houver plano pago ativo.
- Funcionalidades essenciais e limites (usuários, armazenamento, módulos, uso) vêm da versão da oferta Free vinculada àquela organização.
- Encerrar o uso é escolha do titular. Não há suspensão por "acabou o grátis".

O teste de 7 dias que já cobra (`defaultTrialDays` e `firstChargeDueDays` em `Back_end/src/lib/ciclo-vida/types.ts`) continua valendo só para o funil de pacote digital já existente. Não é o Free do ecossistema e não pode ser reaproveitado como a promoção de 90 dias: aquele fluxo emite fatura ao terminar.

## Promoção de 90 dias — regra definida

Não é assinatura paga e não gera `Invoice`.

- No cadastro, a organização recebe o pacote promocional da versão vigente. O default proposto é 90 dias de benefícios Premium marcados como elegíveis naquela versão.
- Duração, módulos e tetos da promoção são editáveis no admin e só afetam cadastros novos.
- Quem já recebeu a promoção guarda a data de fim e a lista de benefícios da versão concedida, mesmo se o admin encurtar a campanha no dia seguinte.
- Uma promoção por organização e por documento do titular, por produto. Reabrir conta não ganha outra. **PROPOSTO** como trava de abuso.
- No instante do vencimento o pacote promocional deixa de compor o direito efetivo. O piso Free permanece. Não há cobrança automática. Não há exclusão de dado.

### Dado e função acima do Free — PROPOSTO

| Situação no dia seguinte ao vencimento | Tratamento |
| --- | --- |
| Função que só existia na promoção (financeiro do escritório, automação visual, integração) | some da interface de criação; registros antigos continuam legíveis e exportáveis |
| Volume acima do teto Free (processos, arquivos, usuários, conversas) | nada é apagado; criações que aumentem o excesso são recusadas; leitura e exportação seguem |
| Usuários além do teto Free | excedentes perdem escrita e mantêm leitura até o admin da organização desativar alguém ou fazer upgrade |
| WhatsApp ou outro recurso com custo real | a conexão extra deixa de enviar e receber mensagem nova; o histórico fica |

Upgrade para Plus ou Premium recalcula o direito na confirmação do pagamento e reabre o que a nova faixa cobre. Downgrade para Free usa a mesma regra de excesso, sem apagar.

Cliente que era pagante e atrasa segue a régua de inadimplência em [06-billing-e-assinaturas.md](06-billing-e-assinaturas.md). Essa régua não se aplica a quem só voltou ao Free.

## Matriz INTERNAL_TEST (2026-11-05)

Aprovação preliminar do proprietário para teste interno. Não substitui a grade comercial abaixo e não autoriza preço, página pública nem versão publicada.

| | Free | Plus | Premium |
| --- | --- | --- | --- |
| Usuários | 1 | 3 | 10 |
| Negócios | 10 | 200 | 1.000 |
| Armazenamento | 100 MB | 2 GB | 10 GB |
| CRM, projetos, analytics | básicos | completos | completos; analytics avançado |
| WhatsApp | não | 1 conexão | até 3 conexões |
| Automações | não | 100 / mês | 1.000 / mês |
| IA | complemento, fora do pacote | complemento, fora do pacote | complemento, fora do pacote |

A promoção de 90 dias usa os benefícios Plus elegíveis, sem WhatsApp, sem IA e sem consumo externo faturável. A fixture mora em `Back_end/src/lib/saas-signup/internal-offer.ts` e o teste que a publica também a apaga.

## Grades sugeridas (primeira versão)

Valores mensais por produto, faturamento mensal. Anual com desconto é configuração, sugerido em 15% e sujeito a decisão. Sem taxa de setup no software. Estes preços continuam proposta, não tabela de venda.

### LeadForge Flow

| | Free | Plus | Premium |
| --- | --- | --- | --- |
| Preço sugerido | R$ 0 permanente | R$ 149 / mês | R$ 399 / mês |
| Usuários | 1 | 5 | 20 |
| Conexões de WhatsApp | 1, com cota mensal baixa | 2 | 5 |
| Promoção inicial | 90 dias na faixa Premium elegível, sem IA | não se aplica | não se aplica |
| Papel da agência | nenhum serviço | nenhum serviço incluso | nenhum serviço incluso |

### ERP Jurídico

| | Free | Plus | Premium |
| --- | --- | --- | --- |
| Preço sugerido | R$ 0 permanente | R$ 197 / mês | R$ 497 / mês |
| Usuários do escritório | 1 | 5 | 20 |
| Processos ativos | 30 | 300 | 2.000 |
| Armazenamento | 2 GB | 20 GB | 100 GB |
| Financeiro do escritório | não no Free; sim durante a promoção se a versão marcar | sim | sim |

Teto estourado: bloquear o que cria volume (processo novo, arquivo novo) e manter leitura. Não apagar dado por estouro.

### Client Hub

**PROPOSTO:** não é um checkout Free/Plus/Premium. O Hub acompanha o contrato de serviço. Free e promoção de software não enchem a lista de entregas e não oferecem contratação de serviço.

**DECISÃO PENDENTE:** cobrar o Hub à parte para clientes que não compram Flow nem serviço.

## O que o admin configura — PROPOSTO

Por produto e por versão de oferta:

- produtos, planos, módulos e limites, com liga/desliga por plano;
- preço mensal e anual, moeda e ciclo;
- duração da promoção e quais benefícios Premium ela inclui, sem exigir cartão e sem gerar fatura;
- cupons: percentual ou valor, teto, validade, limite de uso, produtos aceitos, cumulatividade;
- elegibilidade e antiabuso: uma promoção por documento e produto, bloqueio de reentrada, verificação de e-mail, Turnstile já existente nos formulários públicos;
- desconto de cliente da agência: percentual, prazo, vínculo com `Client` ativo e contrato não cancelado;
- consulta de assinaturas, cobranças, pagamentos, vencimentos e inadimplência;
- trilha de quem alterou a oferta, com a versão anterior intacta;
- conversão Free → Plus → Premium e consumo contra o teto;
- renovação paga só com mandato de cobrança; se o preço da versão nova for maior, a assinatura permanece na versão antiga até o titular aceitar.

Cupom **EXISTENTE** (`Coupon`) cobre percentual, mínimo, limite e validade por espaço. Não cobre valor fixo, produto de ecossistema nem "só cliente da agência". A generalização é feature futura, não uma tabela paralela esquecida.

## Versionamento — PROPOSTO

`CommercialOfferVersion` imutável: produto, código do plano, preço, módulos, limites, prazos, texto de renovação, data de publicação.

A assinatura guarda `offerVersionId`. Editar preço no admin cria versão nova e não altera a linha antiga. Renovação usa a versão da assinatura, salvo regra de migração aceita pelo cliente ou já descrita na versão que ele contratou.

Direito adquirido: quem recebeu 90 dias de um pacote termina esse prazo e esses módulos mesmo se a campanha mudar. Quem já pagou Plus no preço antigo permanece nele até o fim do período pago. A faixa Free já concedida não encolhe para essa organização sem uma versão nova aceita por ela.

O precedente no código é a `ProposalVersion` aceita: o valor cobrado não segue a proposta editável (`docs/architecture.md`, aceite e cobrança inicial).

## Elegibilidade da promoção — PROPOSTO

- Uma concessão promocional por produto e por documento da conta titular.
- Conta encerrada no meio dos 90 dias não ganha outra promoção no mesmo documento. O Free pode continuar, sem repetir o pacote.
- Cliente com contrato de agência ativo pode receber desconto no Plus/Premium. Dias extras de promoção só se a regra estiver ligada. Default da proposta: zero dias extras.
- Funcionário e tenant interno `leadforge` não consomem a promoção pública.
- IA fica fora da promoção enquanto não houver pedido explícito e teto de custo. O Free não pode virar vetor de gasto de modelo pago.

## Renovação — PROPOSTO

- Free não renova e não vira Plus sozinho. A promoção expira para o Free.
- Upgrade e downgrade entre Plus e Premium trocam a faixa no próximo período, ou na hora se a política da versão disser que a diferença é cobrada à vista. **DECISÃO PENDENTE** o momento da cobrança proporcional. O direito efetivo muda só depois do pagamento confirmado. Downgrade não apaga dado.
- Plus e Premium renovam só com mandato de cobrança já autorizado na contratação paga.
- Falha de renovação não gera segunda fatura para o mesmo período (chave única período + assinatura).
- Cancelamento voluntário vale no fim do período já pago, com acesso até essa data, salvo o caso de reembolso aprovado.
