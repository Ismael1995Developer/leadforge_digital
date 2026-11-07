# Acesso assistido ao Client Hub

**PROPOSTA.** Não há rota, tabela, DTO nem tela. Este arquivo não autoriza código. A feature futura só nasce depois de plano `Feature-NNN` aprovado.

O Administrador Master consulta o Client Hub de uma organização para suporte e verificação. A sessão é dele. Não usa login, senha, cookie nem JWT do cliente.

Conferido em 2026-11-05: o Hub descrito em `docs/planning/saas-ecosystem/08-client-hub.md` também é proposta. `requireMasterAdmin` já exige 2FA ativo nas rotas de Master; esta sessão ainda não existe e não reutiliza o cookie `lf_admin_tenant` como se fosse o Hub.

## Quem entra

| Condição                                                             | Efeito                                                                   |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Sessão humana do Master, `requireMasterAdmin` com 2FA ativo no banco | Pode pedir a abertura                                                    |
| Master sem 2FA                                                       | 403, a mesma frase já usada nas rotas de Master, sem dado da organização |
| Chave de API, admin comum, colaborador ou conta do Hub               | 403 antes de ler a organização                                           |
| Motivo vazio ou só espaços                                           | Recusa. O motivo fica na trilha, com 10 a 500 caracteres                 |
| Organização inexistente, inativa ou de outro escopo                  | 404, sem dizer qual dos três foi                                         |
| Sem autorização registrada para aquela organização                   | Recusa. A base legal ainda é a D24                                       |

Uma sessão ativa por Master. Abrir outra organização exige encerrar a atual. O identificador da organização e, quando o Hub for de serviço, o `clientId` saem do servidor a partir do vínculo já gravado. O browser não escolhe o cliente à parte da organização.

## O que a sessão é

Registro próprio, separado do JWT do painel e de qualquer sessão futura do cliente.

| Campo        | Uso                                                                                  |
| ------------ | ------------------------------------------------------------------------------------ |
| Ator         | `userId` real do Master. O nome exibido é o da conta dele                            |
| Alvo         | Uma organização. `clientId` só se o vínculo da organização apontar para esse cliente |
| Motivo       | Texto operacional informado na abertura                                              |
| Início e fim | `startedAt`, `expiresAt`, `endedAt`, causa do fim                                    |
| Modo         | Leitura. Não há flag de "escrever como o cliente" nesta proposta                     |

Duração proposta: 30 minutos, uma renovação com motivo novo, teto de 2 horas desde o início. 15 minutos sem leitura encerram. Esses números esperam a feature; encurtar ou alongar pede o proprietário.

Cada leitura confere de novo: ator ativo, ainda Master, 2FA ativo, sessão não encerrada e não vencida, alvo igual ao da sessão. Desligar o 2FA, desativar o usuário ou tirar `isMasterAdmin` encerra a sessão na hora. O cache de 60 segundos do JWT não mantém o Hub aberto.

## Matriz de permissões

Leitura é o teto. Aprovação, envio, alteração de fase e qualquer escrita no recurso do cliente respondem 403 `SUPPORT_READ_ONLY`. Encerrar a própria sessão é a única escrita, e ela mora na rota do Master, não no recurso do cliente.

| Recurso                                                                                         | Suporte                                            | Cliente no Hub (quando existir)                                       | Fora desta sessão                                       |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------- |
| Projetos e fase já visíveis ao cliente                                                          | Leitura                                            | Leitura; a equipe muda a fase no painel                               | Sem sessão de suporte, o Master não usa esta superfície |
| Escopo do serviço sem valor                                                                     | Leitura do nome e da vigência                      | Leitura                                                               |                                                         |
| Entrega marcada `visibleToClient`                                                               | Leitura e download do arquivo já visível           | Leitura, download e aprovação                                         | Arquivo sem a marca responde 404                        |
| Aprovação de entrega                                                                            | Negado, inclusive em nome do cliente               | O cliente decide                                                      |                                                         |
| Solicitação já aberta por aquele cliente                                                        | Leitura de assunto e status                        | Abre e acompanha                                                      |                                                         |
| Preço, proposta financeira, valor de contrato, fatura, pagamento, dado bancário, cobrança       | Negado no backend                                  | O cliente vê a própria cobrança na superfície dele, fora desta sessão | DTO de suporte não tem esses campos                     |
| Conversa de WhatsApp, nota interna, documento jurídico, cofre, chave, senha, sessão de terceiro | Negado. Não há rota de suporte para esses recursos | Fora do Hub, como em `08-client-hub.md`                               |                                                         |
| Processo e peça do LegisPro                                                                     | Negado                                             | Fora do Hub                                                           | A API de conteúdo jurídico continua inexistente         |

## DTO de suporte

A resposta nasce de um tipo só de suporte. A consulta pede as colunas permitidas. O montador descarta o que não está na lista. Esconder coluna na tela não cumpre esta regra.

Permitido no JSON: identificadores opacos, nome, fase, status, datas de prazo, título do escopo, nome do arquivo visível. Proibido no JSON, no HTML e no log: `price`, `amount`, `total`, `discount`, valor de contrato, linha financeira de proposta, `Invoice`, `Payment`, banco, PIX, cartão e qualquer payload de provedor.

Um teste da feature futura percorre as chaves do JSON e falha se aparecer campo financeiro. Outro teste chama a rota de fatura com a sessão de suporte e espera 404.

## Ameaças

| Ameaça                                        | Controle proposto                                                                                                                               |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| IDOR                                          | Toda query filtra a organização da sessão. Organização na URL diferente da sessão: 404 e evento `SUPPORT_SCOPE_DENIED`, sem corpo do outro alvo |
| Escalonar para escrita ou aprovação           | Métodos que alteram recurso do cliente recusam. Não existe papel "cliente" no token do Master                                                   |
| Usar a sessão do cliente                      | Não há troca de identidade, senha nem cookie do Hub                                                                                             |
| Sessão cruzada                                | Um Master, um alvo. O segundo Master não herda a sessão do primeiro                                                                             |
| Abuso de abertura                             | No máximo 10 aberturas por Master a cada hora. Acima disso, 429, sem dizer se a organização existe                                              |
| Replay depois do fim                          | `endedAt` ou `expiresAt` vencido recusa. Renovar gera outro registro e outro motivo                                                             |
| Master sem 2FA ou com fator desligado no meio | `requireMasterAdmin` em toda chamada e encerramento se o fator cair                                                                             |

Os fluxos de conta usam o contador no Postgres. Um limite novo deste Hub, se for implementado, precisa do mesmo contador: o mapa em memória não vale em mais de um processo.

## Trilha, retenção e revogação

Eventos, sem conteúdo de arquivo, conversa, documento ou valor:

| Evento                    | Guarda                                                                                    |
| ------------------------- | ----------------------------------------------------------------------------------------- |
| `SUPPORT_SESSION_STARTED` | Ator, organização, motivo, início e vencimento                                            |
| `SUPPORT_SESSION_ENDED`   | Ator, organização, causa: `actor`, `revoke`, `expire`, `idle`, `two_factor` ou `inactive` |
| `SUPPORT_READ`            | Ator, organização, tipo e id do recurso                                                   |
| `SUPPORT_DENIED`          | Ator, organização da sessão e código. Sem payload                                         |

Proposta de retenção, à falta de prazo escrito na trilha atual: metadados da sessão por 24 meses; eventos de leitura e recusa por 12 meses. A feature não apaga antes disso sem o proprietário.

Revogação:

- O próprio Master encerra na hora. A tela deixa de mostrar o Hub no mesmo pedido.
- Outro Master com 2FA revoga, com motivo próprio, sem assumir a identidade do primeiro.
- Fim do prazo, ociosidade, perda do 2FA ou perda do privilégio encerram sem ação extra.
- Não há "lembrar sessão" nem dispositivo confiável para este modo.

## Consentimento

**DECISÃO PENDENTE D24.** A engenharia não escolhe a base legal. Até o proprietário gravar a escolha, a proposta só abre a sessão se a organização tiver autorização já registrada, com origem `contract` ou `hub_consent`, data e versão do texto. A sessão de suporte não cria essa autorização.

O cliente, quando o Hub existir, vê no próprio acesso que a agência pode consultar em leitura para suporte, se a D24 incluir aviso. Isso não transforma o Master no cliente.

## Critérios de aceite da feature futura

- Master com 2FA abre uma organização, informa motivo e vê o indicador "Modo Suporte" com o próprio nome, o alvo e o tempo restante.
- Encerrar some com os dados do Hub na resposta seguinte.
- Master sem 2FA, outro papel e chave de API não recebem o DTO.
- Organização A com sessão de A não lê recurso da organização B (404).
- JSON de suporte não contém campo financeiro. Rota de fatura, pagamento e aprovação responde 404 ou 403 de leitura.
- Aprovação em nome do cliente não grava decisão.
- Conversa, documento jurídico e cofre não têm rota nesta sessão.
- Log da abertura não contém senha, token, valor, corpo de arquivo nem texto de conversa.
- Duas aberturas simultâneas do mesmo Master deixam uma sessão ativa.
