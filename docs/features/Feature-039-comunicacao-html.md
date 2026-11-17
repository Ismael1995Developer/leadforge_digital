# Feature-039 — Comunicação em HTML (cor, movimento) nos anúncios

| Campo        | Valor                                                                              |
| ------------ | ---------------------------------------------------------------------------------- |
| Status       | Em execução                                                                        |
| Área         | Back_end (`lib/saas-announcements`) + Front_End + database + legispro              |
| Branch       | `feat/feature-039-comunicacao-html` (LeadForge) e `feat/anuncios-html` (legispro)  |
| Criado em    | 2026-11-17                                                                         |
| Responsável  | dono (pedido, aprovado em 2026-11-17) / Claude (execução)                          |
| Relacionados | Feature-019.6/019.7 (anúncios), Bug-033 (ponte), Feature-038.4 (anúncios em Crescimento) |

## 1. Objetivo

Hoje o anúncio é texto puro (SEC-005). O dono quer criar a comunicação também
em HTML, para ter cor, gradiente e movimento. O HTML é opcional: sem ele o
anúncio segue como texto, como hoje.

## 2. Decisões (dono, 2026-11-17)

- **D1 — Sem JavaScript.** Cor, fonte, gradiente e animação por CSS. Nenhum
  script, formulário ou recurso externo.
- **D2 — Entra agora, separado da 038.4.** A 038.4 reaproveita o que sair daqui.

## 3. Arquitetura

- **Campo aditivo** `SaasAnnouncement.bodyHtml String?` (até 8.000 caracteres).
  Título e texto continuam obrigatórios (rótulo acessível e alternativa).
- **Defesa em três camadas:**
  1. _Validação no servidor_ (`saas-announcements/html.ts`): lista de permissão
     para `href`/`src` (só `https://`, `#` e imagem raster embutida), recusa de
     `script`, `iframe`, `object`, `embed`, `form`, `input`, `link`, `meta`,
     `base`, atributos `on…`, `javascript:`, `@import` e `url()` não https.
  2. _Documento montado no servidor_ (`buildAnnouncementFrame`): `<meta>` de CSP
     (`default-src 'none'; style-src 'unsafe-inline'; img-src https: data:`),
     links forçados a `target="_blank" rel="noopener noreferrer"`.
  3. _Isolamento no cliente_: `<iframe srcdoc sandbox="allow-popups
     allow-popups-to-escape-sandbox">` — sem `allow-scripts` nem
     `allow-same-origin`. O HTML nunca entra no DOM da página.
- **DTO:** `FlowAnnouncementDTO.frameHtml` (documento pronto ou `null`); o
  cliente só faz `srcDoc={frameHtml}`. O admin ganha `bodyHtml`.
- **Altura fixa por formato** (faixa 44 px, cartão 180 px, popup 320 px), pois
  um iframe isolado não se mede.
- **Editor** (`SaasComunicacaoView`): campo HTML com modelos prontos (faixa
  colorida, cartão animado, popup) e prévia no mesmo iframe isolado.
- **Consumo:** Flow (`FlowAnnouncements`) e LegisPro (ponte do Bug-033, schema
  Zod ganha `frameHtml`; mesmo iframe isolado).

## 4. Reutilizado

`announcementCreateSchema`/`refineShape`, `toFlowDTO`/`toAdminDTO`,
`rankAnnouncements`, ponte `listBridgeCommunications`, `SaasComunicacaoView`,
`FlowAnnouncements`, `PanelAnnouncements` (legispro). Nenhuma dependência nova
(sem sanitizador de terceiros: a regra é recusa na entrada + CSP + sandbox).

## 5. Etapas

| Etapa | Entrega                                                     | Estado      |
| ----- | ----------------------------------------------------------- | ----------- |
| 039.1 | `html.ts` (validar + montar), campo, migration, DTO, testes | Feita |
| 039.2 | Editor com modelos e prévia; exibição no Flow               | Feita       |
| 039.3 | LegisPro: faixa no cabeçalho, canto e popup com HTML        | Feita (aguardando gate) |

## 6. Segurança

Atualizar `cybersecurity/padrao-de-seguranca.md` (SEC-005): texto continua
puro; HTML só por este caminho, isolado. Só `requireMasterAdmin` edita
anúncios (já vigente). Teste de XSS: cargas conhecidas são recusadas na entrada
e, mesmo que gravadas direto no banco, a CSP e o sandbox as neutralizam.

## Andamento

- 2026-11-17: plano aprovado; branch criada a partir da `main`.
- 2026-11-17: 039.1–039.3 implementadas. Testes: unitários (html, select), integração (anúncios, 74 ok), componentes (Flow, editor), LegisPro (comunicacao). Chromium: modelos renderizam, script e onerror gravados direto no banco não executam (sandbox).
- Pendente: `make check` completo e PR; Flow/LegisPro ao vivo no navegador (só o iframe foi visto isolado).
