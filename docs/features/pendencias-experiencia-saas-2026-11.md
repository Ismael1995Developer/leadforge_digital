# Pendências da Experiência do Cliente SaaS (Features 048 e 052–057)

Levantamento de 2026-11-24, depois de o código das Features 048 e 052–057 ir
para a `main` (LeadForge #613 e #614; LegisPro #50). O código do plano está
completo. O que sobra depende de **decisão do dono**, de **autorização** ou de
**execução fora do código** (VPS, navegador). Nada aqui foi decidido por
suposição: onde o código assumiu uma premissa, ela está marcada.

Legenda de estado: ☐ aberto · ☑ resolvido (preencher a data e quem decidiu).

## A. Decisões do dono

| # | Assunto | Premissa que o código assumiu hoje | O que o dono precisa decidir | Estado |
| - | ------- | ---------------------------------- | ---------------------------- | ------ |
| A1 | Fidelidade: atraso no pagamento (056) | Um pagamento em atraso **quebra** a sequência de meses consecutivos | Quebra, ou só pausa a contagem? | ☐ |
| A2 | Fidelidade: programa encerrado (056) | Encerrar **cancela** o marco que ainda espera a carência | Cancela, ou aprova o que já estava elegível? | ☐ |
| A3 | Fidelidade: validade do crédito (056) | Crédito não usado expira por ordem de entrada (FIFO) | Confirmar a regra e os prazos desejados | ☐ |
| A4 | Fidelidade e indicação (056) | Fidelidade **não** premia indicação (decisão de 2026-11-24) | Nada a decidir; só registrar que vale | ☑ |
| A5 | Lista de espera: conversão (055) | Converter = concluir o cadastro | Confirmar essa definição | ☐ |
| A6 | Lista de espera: descadastro (055) | Descadastro pelo e-mail, sem token, porque nenhum e-mail é enviado | Rever quando o convite por e-mail for autorizado (B2) | ☐ |
| A7 | Onboarding do LegisPro (052) | O fato `lp.office` ("perfil completo") é provisório: contato do escritório preenchido | Definir o que é "perfil completo" do escritório | ☐ |
| A8 | Recuperação: textos e cupons (057) | Sem regra criada, nada é enviado; a regra de teste está pausada | Aprovar os textos das mensagens e quais cupons podem ser oferecidos | ☐ |
| A9 | Retenção de dados da lista de espera (055) | O plano prevê anonimizar N meses depois do fim da lista | Definir o prazo N | ☐ |
| A10 | Flow (decisão de 2026-11-24) | Flow desativado, sem UI nova; rotas e sino do Flow existem, mas inertes | Manter inerte, ou excluir o código do Flow (e as rotas `api/flow/*`)? | ☐ |
| A11 | Textos jurídicos | Textos de finalidade e de aceite da lista de espera e da pesquisa são provisórios | Revisão jurídica e aprovação | ☐ |

## B. Autorizações que só o dono pode dar

Regra vigente: nenhum e-mail, WhatsApp ou Telegram sai ao cliente sem
autorização explícita. Hoje tudo sai **só pela central interna** (sino).

| # | O que depende de autorização | Efeito de autorizar | Estado |
| - | ---------------------------- | ------------------- | ------ |
| B1 | E-mail de confirmação do cancelamento (048) | O titular recebe e-mail ao cancelar ou desistir | ☐ |
| B2 | E-mail de convite da lista de espera (055) | Convite em lote por e-mail (hoje só gera link, envio manual) | ☐ |
| B3 | E-mail ou outro canal na recuperação (057) | Mensagem de recuperação além do sino | ☐ |
| B4 | Aviso de manutenção/comunicado por e-mail (053) | Comunicado administrativo também por e-mail | ☐ |
| B5 | Domínios do embed da lista de espera (055) | Página incorporável em sites do dono (`frame-ancestors`) | ☐ |

## C. Execução fora do código (VPS e produção)

| # | Passo | Observação | Estado |
| - | ----- | ---------- | ------ |
| C1 | Backup do banco de produção | Obrigatório antes de qualquer migration | ☐ |
| C2 | `prisma migrate deploy` na VPS | 10 migrations aditivas, de 052 a 057 e 048, cada uma com `down.sql`; nunca `migrate dev` | ☐ |
| C3 | Conferir o deploy da LeadForge | Digest `:latest` = `:<sha>` e `buildId` do `/login` (ver `docs/DEPLOY.md`) | ☐ |
| C4 | Reexecução do deploy do LegisPro | Já publicado pelo dono em 2026-11-24 | ☑ |
| C5 | Ajustes pendentes do servidor | Lista corrente em `docs/servidor-ajustes-pendentes.md` | ☐ |
| C6 | Segredo da ponte nos dois lados | `x-platform-secret` igual na LeadForge e no LegisPro | ☐ |

## D. Validação que ainda não aconteceu

- **Navegador:** o código só vale como pronto depois de visto. Já foram vistas
  em 2026-11-24 a tela de Recuperação (corrigida com o botão Excluir). Falta
  ver, em 360 e 1280 px e por teclado: Visão geral, Onboarding, NPS,
  Notificações, Lista de espera (admin e página pública), Fidelidade (admin e
  `/conta/plano`), card de trial em Planos, Isenção na organização e
  Cancelar/Desistir na área do cliente.
- **Sino do LegisPro:** conferir que mostra só Financeiro e Sistema.
- **Isolamento:** teste manual de organização A × B nas rotas do cliente.
- **Cancelamento em produção:** só com conta de teste; reembolso e estorno
  não são refeitos.

## E. Features candidatas (precisam de plano aprovado antes de qualquer código)

| Candidata | Descrição | Onde fica |
| --------- | --------- | --------- |
| Feature-058 | Aviso de processo ao advogado responsável (decisão do dono: é do próprio LegisPro, não da central), reaproveitando `EntityReminder` | legispro |
| Embed da lista de espera | Versão incorporável com `frame-ancestors` controlado (depende de B5) | LeadForge |
| Cancelar pelo painel do LegisPro | Hoje o cancelamento é pela área do titular da LeadForge | legispro + LeadForge |
| Recriar a recorrência do cartão | Reabrir recorrência depois de cancelar ou de falha | LeadForge |
| Pesquisa pós-suporte | Satisfação disparada ao fechar chamado (gatilho previsto na 054) | LeadForge |

## F. Dívidas técnicas pequenas

- Status das Features 048 e 052–056 no índice (`README.md`) e nos cabeçalhos
  ainda dizem "sem push": atualizar para "mesclada" depois da conferência da
  produção (C3).
- Assentos da fidelidade (Flow) sem teste próprio (Flow desativado).
- Script de CRLF: `scripts/*.mjs` com shebang quebram o Vitest quando a cópia
  local está em CRLF (conversão local para LF, sem commit).
- `lib/faturamento-horas/export.ts` tem `toCsv`: mover para `lib/shared/` no
  próximo uso (regra de reuso).

## G. Como usar este documento

1. O dono preenche a coluna **Estado** (☑ e a data) em cada decisão ou
   autorização.
2. Cada item decidido que mude código vira Feature nova, com plano em
   `docs/features/` e aprovação antes de executar.
3. Quando A, B, C e D estiverem fechados, atualizar o `README.md` do diretório
   e marcar este documento como encerrado.
