# 16 — Diretrizes de UX/UI

Complementa `docs/padroes-ux-ui.md`. Não cria um design system paralelo. Tela nova do ecossistema usa as peças de [19-componentes-e-padroes.md](19-componentes-e-padroes.md) e os tokens de [17-design-system.md](17-design-system.md).

Nada aqui é tela pronta. Onde o painel já se comporta assim, a marca é **EXISTENTE**. Onde a regra passa a valer para Hub, Flow vendido, billing e ERP, é **PROPOSTA**. O que espera produto que ainda não existe é **FUTURA**.

## Princípios

1. A tela mostra o direito que o servidor calculou. Não calcula preço, cota nem promoção.
2. Free, promoção e pago são três estados visíveis ao mesmo tempo quando os três existem. O nome do plano não esconde o que está incluso só por 90 dias.
3. Dado acima do limite continua visível e exportável. O bloqueio é na criação.
4. Nenhuma tela pede cartão no cadastro Free nem afirma que a promoção vira cobrança.
5. Uma ação primária por bloco. Tarefa frequente cabe em poucos passos.

## Cadastro e onboarding — PROPOSTA

- Etapas nomeadas, com indicador "Etapa 2 de 4" e passo atual em `aria-current="step"`.
- Voltar não apaga o que já foi digitado. O rascunho fica na sessão até enviar ou até o usuário descartar de propósito.
- Cadastro inicial pede só o mínimo: nome da organização, e-mail do titular e senha. Documento, telefone e endereço entram quando a tarefa precisar (promoção única por documento, nota, cobrança).
- Cada campo tem `Label`. Placeholder não substitui rótulo.
- Erro fica junto ao campo, diz como corrigir, usa `aria-invalid` e `aria-describedby`. A regra visível é a mesma família do Zod do servidor. O servidor valida de novo.
- Sucesso diz o que aconteceu: "Organização criada. Seus 90 dias de benefícios adicionais começaram e não geram cobrança."
- Envio desabilita o botão e mostra progresso. Isso não substitui idempotência no backend.

## Estados de tela — EXISTENTE como regra do painel, PROPOSTA no SaaS

Toda busca trata carregando (`Skeleton`), vazio (o que fazer agora), erro (frase humana e tentar de novo, sem stack) e sucesso. Acrescentar:

| Estado | O que a pessoa vê |
| --- | --- |
| Sem permissão | O módulo não abre. Não revela se o registro de outra organização existe |
| Sem direito comercial | Explica o módulo e oferece ver planos. Não parece erro técnico |
| Acima da cota | Lista e exportação seguem. O botão de criar explica o teto |
| Indisponível | Serviço fora, com tentar de novo. Dado local não é apagado da tela sem aviso |
| Kill switch | "Este recurso está temporariamente indisponível." Sem culpar o plano |

## Planos, módulos e cobrança — PROPOSTA

- Comparador Free, Plus e Premium na mesma grade, preço mensal e anual, o que cada pacote inclui. Módulo avulso fica numa lista separada, não como quarta coluna disfarçada.
- Benefício de 90 dias marcado como "incluso até {data}", nunca como "seu Premium".
- Barra de consumo por módulo usa `ProgressBar`: percentual visual, número real no texto ("800 de 50 negócios"). Cor não é o único sinal. Acima de 100% a barra enche e o texto mostra o estouro.
- Preço, limite e vencimento aparecem juntos no resumo da organização.
- Upgrade explica a diferença e a data em que passa a valer. Downgrade explica o que continua gravado, o que deixa de ser criado e como exportar.
- Aviso antes do fim da promoção, em tom informativo: data, o que volta ao Free, onde exportar. Sem contagem regressiva agressiva e sem pedir cartão nesse aviso.
- Contratar é explícito: o botão diz "Contratar Plus" ou "Adicionar módulo". Free e o fim dos 90 dias não têm botão de cobrança automática.
- Cancelar pede confirmação com o nome do pacote, a data até a qual o acesso pago continua e a frase de que os dados permanecem.

## Interface de trabalho — EXISTENTE no painel, PROPOSTA nas telas novas

- Mobile-first. A página a 360 px não rola na horizontal. Tabela larga rola no próprio contêiner.
- Um título por página. Filtro, busca e paginação ficam no mesmo lugar em listagens.
- Dashboard mostra poucos números e a próxima ação. O resto vai para a lista.
- Ação destrutiva nomeia o alvo. O foco inicial fica em Cancelar. Confirmar usa `destructive`.
- Primeiro acesso oferece um convite curto e dispensável, mais ajuda no contexto (`Tooltip` com teclado). Não bloqueia a ferramenta com um tour obrigatório longo.
- Formulário longo avisa antes de sair se houver alteração não enviada.

## Modo Suporte — PROPOSTA

O Master no Client Hub vê uma faixa persistente, com texto "Modo Suporte", o nome da organização, o nome dele e o tempo que falta. A faixa não é o controle: o servidor encerra mesmo se a faixa falhar. O botão "Encerrar" fica visível em 360 px, recebe foco e tira o Hub da tela no mesmo pedido. Não há ação "Aprovar" nem valor de dinheiro nessa faixa. Detalhe em [cybersecurity/acesso-assistido-hub.md](../../../cybersecurity/acesso-assistido-hub.md).

## O que não fazer

- Não desenhar um kit novo ao lado de `Button`, `Card` e `PanelPage`.
- Não mostrar protótipo deste planejamento como se fosse tela do produto.
- Não usar a flag de espaço (`showCrm`) como se fosse plano.
- Não misturar a linguagem do cliente da agência com a da parte de um processo. O Hub e o ERP jurídico são jornadas diferentes, em [18-jornadas-e-fluxos.md](18-jornadas-e-fluxos.md).
