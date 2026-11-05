# Bug-009 — Abas do mesmo navegador espelham o espaço uma da outra

| Campo       | Valor                                                              |
| ----------- | ------------------------------------------------------------------ |
| Status      | Corrigido no código                                                |
| Gravidade   | S2                                                                 |
| Tipo        | Defeito antigo                                                     |
| Área        | Front_End / Back_end                                               |
| Branch      | `fix/bug-009-espaco-por-aba`                                       |
| Aberto em   | 2026-11-02                                                         |
| Relacionado | `lib/spaces/server.ts`, `lib/spaces/actions.ts`, cronômetro (mesma entrega da correção do dock) |

## 1. Relato

Do dono (2026-11-02): "quando abro outra sessão no mesmo navegador ele não
fica com uma nova sessão aberta logada no mesmo usuário, parece um espelho uma
da outra".

Esperado: duas abas do painel, mesmo usuário, cada uma no seu espaço (ex.:
Marketing numa, Solar na outra), sem uma interferir na outra.

Acontece: trocar de espaço numa aba troca em todas. A outra aba continua
**mostrando** o espaço antigo até recarregar, mas toda requisição dela já
sai no espaço novo.

## 2. Reprodução

Leitura do código, confirmada pelo caminho completo da requisição. Passos no
navegador:

1. Aba A e aba B no painel, espaço Marketing.
2. Na aba A, trocar para Solar.
3. Na aba B (ainda pintada como Marketing), criar uma tarefa ou um
   lançamento: grava em **Solar**. Recarregar a aba B: ela abre em Solar.

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Onde o espaço ativo mora | Cookie único `lf_space` (`lib/spaces/config.ts:14`), gravado por `setActiveSpace` (`lib/spaces/actions.ts:20`) com `path: "/"`, válido por 1 ano |
| Quem lê | `getActiveSpaceId` (`lib/spaces/server.ts:72`) lê só o cookie para sessão de usuário; o header `x-leadforge-space` hoje vale só para chave de API |
| Outros estados compartilhados entre abas | Nenhum relevante: `localStorage` guarda só preferências de tela (sidebar, filtros, rascunhos por espaço); `BroadcastChannel` só deduplica notificação |
| Sessão de login | Uma só por navegador (cookie do NextAuth), como em qualquer site; não é a causa |

## 4. Causa raiz

O espaço ativo é estado **do navegador** (cookie), não **da aba**. Toda
requisição, de qualquer aba, resolve o espaço pelo último que foi escolhido em
qualquer aba. Por isso a aba "espelha" a outra, e o pior efeito é silencioso:
a aba que ainda mostra o espaço antigo grava no novo (`CLAUDE.md`, "Nunca
deixe o espaço cair... grava o registro no espaço errado silenciosamente").

## 5. Correção

Aprovada pelo dono em 2026-11-02. Espaço por aba, com o cookie como padrão
de aba nova:

1. `lib/spaces/tab-space.ts` (novo): cada aba guarda o espaço em
   `sessionStorage`; `installTabSpaceFetch` envolve o `fetch` global e
   acrescenta `x-leadforge-space` (`SPACE_HEADER`, agora em
   `lib/spaces/config.ts`; `API_SPACE_HEADER` aponta para ele) a toda
   requisição da mesma origem. O Next 15.5 usa o `fetch` global nas
   navegações do App Router e nas server actions — confirmado no navegador.
2. `getActiveSpaceId` (`lib/spaces/server.ts`): para sessão, header permitido
   → cookie permitido → primeiro permitido. Chave de API sem mudança.
3. `TabSpaceSync` (`Front_End/src/components/panel/TabSpaceSync.tsx`, no
   layout do painel): instala o envoltório antes dos efeitos que buscam dados;
   no F5 com o cookie em outro espaço, devolve o cookie ao da aba e recarrega;
   ao voltar o foco, regrava o cookie se outra aba o trocou. A regravação é
   no próprio navegador (`writeSpaceCookie`, mesmos atributos de
   `setActiveSpace`): componente não importa server action nova
   (`test/architecture.test.ts`, lista que só encolhe).
4. `SpaceSwitcher` e o sino de notificações (que troca de espaço antes de
   abrir o chamado) fixam o espaço da aba antes de trocar o cookie.

Segurança (`cybersecurity/padrao-de-seguranca.md`, seção 6): o header não dá
poder novo — passa pela mesma lista de permitidos que o cookie, que já era
gravável pelo navegador; sem sessão só vale o espaço padrão; header
customizado não atravessa origem sem preflight CORS e o envoltório nunca o
envia a outra origem. Rotas públicas, de máquina e crons seguem com
`spaceOverride`.

Testes:

- `lib/spaces/server.api-key.test.ts`: o caso "header de agente é ignorado
  na sessão" virou os quatro casos da aba (header permitido vence o cookie —
  falhava antes; não permitido, inválido ou ausente → cookie; sem sessão →
  padrão).
- `lib/spaces/tab-space.test.ts` (novo): mesma origem recebe o header,
  preserva `init` e headers de `Request`, nunca vai para outra origem, não
  sobrescreve header já posto; leitura do cookie.
- Navegador (Playwright, Next de produção + Nest contra o `leadforge_test`,
  admin temporário apagado no fim): aba B troca para Ultratech (cookie
  `solar`); aba A navega e chama a API com `marketing` no header, a página
  segue em LeadForge e a tarefa criada nela grava em `marketing`; a criada na
  aba B grava em `solar`; F5 na aba A volta a LeadForge; a aba B, ao ganhar o
  foco, retoma o cookie `solar`.

## 6. Alcance

- Toda tela do painel; nenhum dado é alterado. Registros já gravados no
  espaço errado por causa disso não são identificáveis automaticamente.
- WhatsApp: o provider recebe `activeSpace` do layout, que agora sai no
  espaço da aba. O stream (`EventSource`, sem header) é por conta, não por
  espaço ativo — não depende do cookie.

## 7. Andamento

| Data       | O que aconteceu                                                  | PR |
| ---------- | ---------------------------------------------------------------- | -- |
| 2026-11-02 | Relato do dono, análise e plano; nada implementado               |    |
| 2026-11-02 | Plano aprovado; correção, testes e validação com duas abas       |    |
