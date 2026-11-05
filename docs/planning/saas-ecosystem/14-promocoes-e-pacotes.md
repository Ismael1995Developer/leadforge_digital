# 14 — Promoções e pacotes

Complementa [05-planos-e-monetizacao.md](05-planos-e-monetizacao.md). Free permanente, 90 dias e desconto de cliente da agência continuam como foram definidos. Esta página acrescenta pacote e módulo avulso.

## Pacotes — PROPOSTO

| Pacote | Preço | O que carrega |
| --- | --- | --- |
| Free | R$ 0, permanente, sem cartão | Módulos essenciais do produto, tetos baixos. Sem serviço de agência |
| Plus | mensal ou anual, configurável | Conjunto intermediário da grade em [12-catalogo-modular.md](12-catalogo-modular.md) |
| Premium | mensal ou anual, configurável | Conjunto amplo, ainda sem IA enquanto D16 não for aceita |
| Pacote nomeado futuro | só se um conjunto tiver nome comercial próprio | Não criar um pacote por combinação de dois módulos |

Plus e Premium são atalhos. A organização que não quer o pacote compra os módulos avulsos marcados como vendíveis. Comprar todos os avulsos do Premium não precisa ser mais barato que o Premium: o pacote é o desconto de conjunto. O percentual desse desconto é configuração da versão, **DECISÃO PENDENTE** (D22).

Preço de pacote e preço de módulo são independentes por produto. O Plus do Flow não define o Plus do ERP.

## Módulo avulso — PROPOSTO

Entra na assinatura como item com a própria versão de preço e o próprio ciclo. Não fatura função interna.

Exemplos que justificam preço separado:

- uma conexão extra de WhatsApp;
- `jur.financeiro` para quem está no Free do ERP e não quer o Plus inteiro;
- bloco de usuários ou de armazenamento.

Exemplos que não se vendem sozinhos: template, etiqueta, um relatório, um tipo de tarefa.

Avulso ativo sobrevive ao downgrade do pacote. Avulso incluso no pacote não é cobrado de novo enquanto o pacote estiver em dia. Se o pacote cai para Free, o avulso que era só "incluso" sai junto, salvo se a organização o tiver contratado à parte.

## Promoção de 90 dias — definida

- Concede módulos Premium elegíveis da versão, não uma assinatura.
- Duração e lista de módulos são editáveis para cadastros novos.
- A organização guarda a concessão: data de fim e lista. Encurtar a campanha não encurta quem já entrou.
- Uma vez por documento e por produto.
- No vencimento o entitlement perde só o que a promoção tinha acrescentado.
- Não gera `Invoice` e não pede cartão.
- Não inclui IA nem serviço de agência.
- Módulo de custo alto (WhatsApp) entra na promoção só com o teto da versão, nunca ilimitado.

Cliente da agência pode ganhar desconto no pacote pago. Dias extras de promoção só com a regra ligada. Default: zero dias extras (D15).

## Desconto — PROPOSTO

Regras de elegibilidade, todas versionadas:

- cupom percentual ou valor, com validade, teto e limite de uso (o `Coupon` **EXISTENTE** cobre percentual por espaço, não por produto de ecossistema);
- cliente com `Client` ativo e contrato de agência não cancelado;
- anual contra mensal;
- não cumulativo, salvo a versão dizer o contrário.

Desconto não muda o módulo, muda o preço da versão aplicada naquele aceite. Quem já pagou fica no preço aceito até o fim do período.

## Elegibilidade e abuso

- Conta nova verificada por e-mail antes da promoção.
- Documento repetido: Free sem repetir os 90 dias.
- Tenant interno e funcionário não consomem a campanha pública.
- Turnstile nos formulários públicos já existe.
- Complemento de consumo não entra sozinho no carrinho da promoção.

## Upgrade, downgrade, cancelamento

| Ação | Direito | Cobrança |
| --- | --- | --- |
| Free → Plus ou módulo avulso | muda depois do pagamento confirmado | a primeira fatura daquele item |
| Plus → Premium | idem | diferença ou próximo ciclo, D21 |
| Premium → Plus ou Free | no fim do período já pago, ou na hora se a versão permitir | não gera crédito automático |
| Cancelar avulso | até o fim do período daquele item | sem multa na proposta |
| Fim dos 90 dias | volta ao Free mais avulsos pagos | nenhuma |

Nenhuma dessas ações apaga dado. O bloqueio é o de [13-entitlements-e-limites.md](13-entitlements-e-limites.md).
