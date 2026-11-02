# Bug-009 — Abas do mesmo navegador espelham o espaço uma da outra

| Campo       | Valor                                                              |
| ----------- | ------------------------------------------------------------------ |
| Status      | Em análise (plano aguardando aprovação do dono)                    |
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

## 5. Correção proposta (aguarda aprovação)

Espaço por aba, mantendo o cookie como padrão para aba nova:

1. **Cliente (painel):** cada aba guarda o seu espaço em `sessionStorage`
   (sobrevive ao F5 e é próprio da aba). Um envoltório de `fetch` instalado no
   `PanelShell` acrescenta `x-leadforge-space: <espaço da aba>` em toda
   requisição para a mesma origem — chamadas `/api/painel/*`, server actions
   e as navegações do App Router (que usam o `fetch` global). Validar na
   etapa 1 que a navegação RSC passa pelo envoltório; se não passar, a
   etapa 3 cobre.
2. **Servidor:** `getActiveSpaceId`, para sessão de usuário, passa a usar o
   header quando presente **e permitido** (mesma validação do cookie hoje:
   `allowedSpacesFor`); sem header, o cookie; sem cookie, o primeiro
   permitido. Chave de API continua com a regra atual (`resolveAgentSpace`).
3. **Retomada ao focar:** ao ganhar foco ou carregar, se o espaço da aba
   difere do cookie, a aba regrava o cookie (`setActiveSpace`) e dá
   `router.refresh()`. Assim F5 e navegação comum seguem a aba, e aba nova
   abre no último espaço escolhido.
4. **Trocar de espaço** grava na `sessionStorage` da aba e no cookie (como
   hoje).

Segurança (`cybersecurity/padrao-de-seguranca.md`): o header não dá poder
novo — o cookie já é gravável pelo próprio navegador e os dois passam pela
mesma lista de espaços permitidos. Header customizado não atravessa origem
sem preflight CORS, e o painel não libera CORS. Ponto a revisar: nenhum
caminho público (rota pública, máquina, cron) passa a aceitar o header de
sessão — esses continuam com `spaceOverride`.

Testes:

- unitário de `getActiveSpaceId` (header permitido, header não permitido →
  cai no cookie, sem header → cookie), ao lado de `server.api-key.test.ts`;
- unitário do envoltório (só mesma origem; não sobrescreve header já posto);
- navegador: duas abas em espaços diferentes, criar registro na aba de trás,
  conferir o espaço gravado; F5 em cada aba mantém o espaço dela.

## 6. Alcance

- Toda tela do painel; nenhum dado é alterado. Registros já gravados no
  espaço errado por causa disso não são identificáveis automaticamente.
- WhatsApp: o provider recebe `activeSpace` do servidor — confere com a aba
  depois da etapa 3.

## 7. Andamento

| Data       | O que aconteceu                                                  | PR |
| ---------- | ---------------------------------------------------------------- | -- |
| 2026-11-02 | Relato do dono, análise e plano; nada implementado               |    |
