# Feature-034 — SEO das páginas locais: atendimento na cidade, não "a distância a partir de Caxias"

| Campo        | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Status       | Em execução                                                           |
| Área         | WebSite (conteúdo e templates) + Front_End (metadados das páginas públicas) + Back_end/src/lib (texto e evento GA4) |
| Branch       | `feat/feature-034-seo-paginas-locais-ctr`                             |
| Criado em    | 2026-11-16                                                            |
| Responsável  | dono (pedido) / Claude (execução)                                     |
| Relacionados | `.claude/SEO/guias/12-oportunidades-no-search-console.md`, `.claude/SEO/referencia/CHECKLIST.md` (L), memórias `seo-pacote-auditoria` e `seo-litoral-norte` |

## 1. Objetivo

As páginas por estado e cidade ganharam impressão, mas quase não ganham clique.
Quem busca "criação de sites em Salvador" vê no Google um trecho que termina em
"Atendimento a distância a partir de Caxias do Sul" e não clica. A página de cada
local passa a falar do atendimento **naquele** local ("Atendimento em Porto
Alegre"), personalizado, e o título passa a começar pelo que as pessoas buscam.
Caxias do Sul fica só onde é verdade e útil: a página de Caxias e os dados da
empresa.

## 2. Escopo

- **Entra:**
  - título (`<title>`), descrição, selo do topo, primeira frase e perguntas das
    59 páginas regionais (29 estados + 30 cidades) e das 15 do Litoral Norte;
  - texto padrão dos templates `AtendimentoRegionalTemplate` e
    `ServicoLocalTemplate`;
  - descrição padrão do `BaseLayout`, a home e o contato (o rascunho que o dono
    já começou no working tree entra aqui, com o erro "Atendimento a
    personalizado" corrigido);
  - a regra de teste que hoje **exige** "a distância" e "Caxias do Sul" em toda
    página (`WebSite/src/content/atendimento.test.ts:251`) vira a regra
    contrária;
  - planilha de mudanças (`docs/seo/mudancas.csv`) para medir antes × depois;
  - evento `generate_lead` no GA4 quando o formulário de lead é enviado (hoje
    "Eventos principais" = 0, então não dá para saber se o orgânico gera lead).
- **Fica de fora:**
  - páginas novas de cidade (o guia 12 manda otimizar o que já tem impressão
    antes de criar);
  - endereço da empresa, JSON-LD da organização e Perfil da Empresa no Google:
    continuam com o endereço real de Caxias do Sul (trocar seria declarar
    endereço falso);
  - backlinks e Bing (frente própria, se o dono quiser).

## 3. Fluxo atual

**Dados do Search Console (prints do dono, 16/11/2026, tipo Web):**

| Janela | Cliques | Impressões | CTR | Posição média |
| ------ | ------- | ---------- | --- | ------------- |
| 24 h | 0 | 13 | 0% | 74,8 |
| 7 dias | 12 | 322 | 3,7% | 17,2 |
| 28 dias | 13 | 500 | 2,6% | 20,7 |

- Dos 12 cliques de 7 dias, **9 são a busca da marca** ("leadforge digital").
  As consultas locais ("criação de sites em belém", "marketing digital em são
  luís", "criação de sites em caxias do sul", "agência de marketing digital em
  salvador"…) têm de 1 a 4 impressões cada e **zero clique**.
- O padrão das consultas é **serviço + cidade**: "criação de sites em X",
  "agência de marketing digital em X", "marketing digital em X", "otimização de
  site X".
- GA4 (28 dias): 309 sessões; orgânico do Bing (67) supera o do Google (26);
  chatgpt.com 17. "Eventos principais" = 0 em todas as origens.

**No código:**

- Conteúdo regional em `WebSite/src/content/atendimento/{sul,sudeste,norte,nordeste,centro-oeste}.ts`
  (tipos em `tipos.ts`, índice em `index.ts`). **58 das 59 descrições** terminam
  em "Atendimento a distância a partir de Caxias do Sul" — confirmado no HTML de
  produção de `/atendimento/rs/porto-alegre` e `/atendimento/ba/salvador`.
- Títulos começam por "Marketing digital em X" ou "Sites, anúncios e WhatsApp
  com IA em X", não por "Criação de sites", que é a consulta mais comum.
- Selo do topo: `WebSite/src/pages/atendimento/[uf]/[cidade].astro` ("Atendimento
  a distância em X") e `WebSite/src/views/AtendimentoEstadoView.tsx`.
- Parágrafo padrão: `AtendimentoRegionalTemplate.tsx:118` ("é a distância, a
  partir da base em Caxias do Sul").
- Litoral Norte: `WebSite/src/content/litoral-norte/*.ts` e
  `ServicoLocalTemplate.tsx:152,336` ("atendimento remoto", "a partir da base em
  Caxias do Sul").
- Padrões: `BaseLayout.astro:38,47` e `Back_end/src/lib/site.ts:53` ("em Caxias
  do Sul e na Serra Gaúcha").
- Regra de teste: `atendimento.test.ts:251-281` exige "a distância" e "Caxias do
  Sul" em toda página e proíbe alegação de escritório.

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| ----------- | -------------------- | ------- |
| Título com a marca só quando cabe | `tituloDaPagina` (auditoria de 2026-10-20) | usar |
| Template das páginas regionais | `AtendimentoRegionalTemplate` | estender: texto padrão sem base/distância |
| Template do Litoral Norte | `ServicoLocalTemplate` | idem |
| Trava de conteúdo | `atendimento.test.ts`, `litoral-norte.test.ts` | reescrever a regra de base/distância; manter a de presença física e a de texto repetido |
| Rastreamento | `components/tracking/GoogleAnalytics.tsx` (gtag já carregado) | estender com `generate_lead` |
| Formulário de lead | `LeadDialog` / `LeadCtaButton` (`components/shared`) | disparar o evento no sucesso do envio |
| Medição antes × depois | `.claude/SEO/scripts/antes-depois.py` + `mudancas.csv` (guia 12, seção 7) | usar |

Nenhum componente, helper, tabela, endpoint ou dependência novo.

## 5. Arquitetura escolhida

- **Onde mora:** só conteúdo em `WebSite/src/content/`, os dois templates, o
  `BaseLayout`, as duas páginas `.astro` com selo e uma linha de evento no
  formulário. Nenhuma rota muda, nenhuma URL muda (zero redirect).
- **Padrão de título (até 60 caracteres):** começa pela consulta mais comum —
  "Criação de sites e marketing digital em {Cidade}". Quando o nome é longo,
  "Criação de sites em {Cidade}". A página de estado usa o nome do estado.
- **Padrão de descrição (até 155 caracteres):** responde primeiro e termina com
  o convite. Ex.: "Criação de sites, Google Ads e WhatsApp com IA para empresas
  de Salvador. Atendimento personalizado em Salvador e diagnóstico gratuito."
  Sem "Caxias", sem "a distância".
- **Selo:** "Atendimento em {Cidade} ({UF})"; em Caxias, "Atendimento em Caxias
  do Sul · base da LeadForge".
- **Como o atendimento acontece (corpo e perguntas):** "atendimento
  personalizado, com reunião por videochamada, conversas pelo WhatsApp e cada
  entrega enviada para a sua aprovação". Continua verdadeiro e não promete
  escritório na cidade.
- **Alternativas descartadas:**
  - endereço por cidade / `LocalBusiness` com endereço local: seria endereço
    falso (penalidade do Google e propaganda enganosa);
  - páginas novas: o problema é clique nas que já aparecem;
  - esconder Caxias também da organização: o endereço legal é real e é o do
    Perfil da Empresa.

## 6. Regras de negócio

- Nenhuma página fora de Caxias do Sul cita "Caxias do Sul" ou "a distância" /
  "remoto" no título, na descrição, no selo e na primeira frase.
- Toda página regional cita o próprio local no título e na descrição.
- Continua proibido alegar presença física fora da base ("nosso escritório",
  "visite", "atendimento presencial").
- Título ≤ 60 caracteres e descrição entre 100 e 155 nas páginas tocadas.
- Texto não fica idêntico entre páginas (as travas do Litoral Norte continuam).

## 7. Dados e migrations

Não se aplica. Só conteúdo estático do site.

## 8. Segurança

Não se aplica a guard, tenant, espaço, Zod, secrets, idempotência ou dinheiro:
são páginas públicas estáticas. O evento do GA4 não envia dado pessoal (nome,
e-mail e telefone ficam fora dos parâmetros).

## 8.1 UX/UI e performance

Só texto: nenhum componente novo, nenhum peso extra de página. Conferir no
navegador uma página de cidade, uma de estado, uma do Litoral Norte, a home e o
contato, em celular e desktop. Rodar `schema-check.py` contra o build e
`links-internos.py` contra produção depois do deploy (CHECKLIST M).

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| ----- | -------- | ------------------ | ----- | ------------------ |
| 034.1 | Regra e templates: teste novo, texto padrão dos dois templates, selos, `BaseLayout`, home, contato, `site.ts` | `atendimento.test.ts`, `litoral-norte.test.ts`, 2 templates, `[cidade].astro`, `AtendimentoEstadoView.tsx`, `BaseLayout.astro`, `index.astro`, `ContatoView.tsx`, `site.ts` | baixo | teste novo falha nas páginas ainda não reescritas (esperado até 034.2) |
| 034.2 | Conteúdo das 59 páginas regionais: título, descrição, primeira frase, perguntas | `content/atendimento/*.ts` | médio (volume de texto) | testes de atendimento verdes; nenhuma descrição com "Caxias"/"a distância" fora de Caxias |
| 034.3 | Conteúdo das 15 páginas do Litoral Norte | `content/litoral-norte/*.ts` | médio | `litoral-norte.test.ts` verde, sobreposição < 15% |
| 034.4 | Medição: `docs/seo/mudancas.csv` com cada URL tocada e evento `generate_lead` no envio do lead | `docs/seo/mudancas.csv`, `LeadDialog` ou o handler de envio | baixo | evento aparece no DebugView do GA4 local; CSV com uma linha por URL |

## 10. Validação

- Unitários de conteúdo (`atendimento.test.ts`, `litoral-norte.test.ts`) a cada
  etapa.
- `make check` uma vez antes do commit.
- Build do site + `schema-check.py` no HTML gerado.
- Navegador: as cinco páginas do item 8.1.
- Depois do deploy (com o OK do dono): reenviar o sitemap no Search Console e a
  fila de revisita no Bing; ler o antes × depois com `antes-depois.py` 28 dias
  depois.

## 11. Riscos e pontos em aberto

- **Posição é o gargalo maior que o título.** A posição média é 20,7 (28 dias)
  e 74,8 (24 h): a maioria das impressões locais está da 3ª página para trás,
  onde quase ninguém clica com qualquer título. A mudança corrige o trecho que
  afasta o clique, mas o guia 12 (ressalva 3) avisa: com volume baixo, o que
  mais move é cobertura e link de fora. Expectativa honesta: CTR melhor quando
  a página aparece na 1ª e na 2ª página; não um salto imediato de cliques.
- Os prints não mostram a posição por consulta; sem o token do Search Console
  nesta máquina, a lista "striking distance" (posição 5–20) fica "não
  avaliado".
- Decisão do dono: confirmar que "atendimento personalizado com reunião por
  videochamada e WhatsApp" é o texto que substitui "a distância" nas perguntas
  do tipo "Vocês têm escritório em X?".
- O working tree já tem as mudanças do dono em `index.astro`,
  `AtendimentoEstadoView.tsx` e `ContatoView.tsx`; elas entram na 034.1.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-16 | — | Plano escrito | — | Aprovado pelo dono no mesmo dia |
| 2026-11-16 | 034.1 | Regra de teste invertida (`atendimento.test.ts`, `litoral-norte.test.ts`); selos, texto padrão dos dois templates, home, layout, contato, sobre e `EMPRESA.descricao` | — | Ver desvios 1 e 2 |
| 2026-11-16 | 034.2 | 57 páginas regionais + índice: título pela busca, descrição 100–155 com o local, 1ª frase com o público local, corpo e FAQ sem base/distância | — | Ver desvio 3 |
| 2026-11-16 | 034.3 | 15 páginas do Litoral Norte: 36 frases reescritas, títulos mantidos (já começavam pela busca) | — | — |
| 2026-11-16 | 034.4 | `docs/seo/mudancas.csv` (79 URLs) e `trackGaLead` (`Back_end/src/lib/tracking/ga.ts`) nos 4 formulários que já disparavam o "Lead" do Pixel | — | Ver desvio 4 |
| 2026-11-16 | Validação | `make check` completo verde (1498 s, `leadforge_test`); navegador em `next start` :3101, celular e desktop | — | Commit e PR autorizados pelo dono |

| 2026-11-16 | 034.5 | Especificação do GA4 enviada pelo dono: formulário com `lead_source=formulario`, `form_id`, `page_location`, um evento por envio (`dedupKey` = `eventId`); clique em WhatsApp da empresa com `lead_source=whatsapp`, `link_url`, `transport_type=beacon`, por um ouvinte único no documento (`instalarRastreioWhatsapp`, montado no `GoogleAnalytics`) | #573 | Conferido com o gtag.js real no Chromium, coleta interceptada e cancelada (nada enviado ao GA) |

### Desvios do plano

1. **Produção é servida pelo Next, não pelo Astro** (`x-powered-by: Next.js`
   em `/atendimento/rs/porto-alegre`). Conteúdo e templates são
   compartilhados (`@website/...`), mas selos e metadados da home, do layout,
   do contato, do sobre e de `/atendimento` existem em dobro: foram trocados
   em `Front_End/src/app/**` (o que vai ao ar) e nas cópias Astro.
2. **Páginas nacionais de serviço** (`/servicos/desenvolvimento-moderno`,
   `/gestor-trafego`, `/wordpress`) tinham "em Caxias do Sul" no `<title>`;
   viraram nacionais. A busca por Caxias fica com `/atendimento/rs/caxias-do-sul`.
   `keywords` e `geo.*` do layout ficaram como estavam (o Google ignora os dois).
3. **57 páginas, não 59**: 27 estados + 30 cidades (a contagem do plano somou
   duas linhas que não eram página). Perguntas do FAQ como "Onde fica a
   LeadForge?" viraram "Preciso ir até a LeadForge para ser atendido?" — a
   resposta continua verdadeira (o endereço não recebe clientes) sem citar
   Caxias.
4. **Planilha sem hash**: o HTML de produção muda a cada requisição (nonce),
   então `sha256_antes/depois` ficam vazios. A coluna `data` é preenchida
   com o dia do deploy; 28 dias depois, `antes-depois.py` lê o efeito.
   Falta ao dono: marcar `generate_lead` como **evento principal** no GA4
   (Administrador → Eventos), senão ele aparece mas não conta como conversão.
