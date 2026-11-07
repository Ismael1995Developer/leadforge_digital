# Feature-016 — Landing page do LeadForge Flow e seção da home

| Campo        | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Status       | Em execução (sem commit; aguarda validação do dono)                   |
| Área         | WebSite (conteúdo, views, seções) + rota do Next + sitemap            |
| Branch       | `feat/feature-016-landing-leadforge-flow`                             |
| Criado em    | 2026-11-07                                                            |
| Responsável  | pedido do dono; execução Claude                                       |
| Relacionados | Feature-015 (produto SaaS), `/crm-whatsapp-ia`, D6 (pendente)         |

## 1. Objetivo

Uma landing comercial para o LeadForge Flow em `/leadforge-flow` e uma seção
mais clara na home que leva a ela. Sem preço, cota, teste grátis nem
contratação: D6 está pendente e o cadastro público segue desligado.

## 2. Escopo

- **Entra:** conteúdo (`content/leadforge-flow.ts`), view portável
  (`views/LeadforgeFlowView.tsx`), blocos em `components/sections/leadforge-flow/`,
  rota do Next (`Front_End/src/app/leadforge-flow`) e do Astro, sitemap, link no
  rodapé, nova `WhatsAppIaSection` da home, `WhatsAppFloat` com mensagem opcional.
- **Fica de fora:** qualquer mudança em `/crm-whatsapp-ia`, billing, Prisma,
  migrations, `SAAS_PUBLIC_SIGNUP`, formulário novo ou integração com o SaaS.

## 3. Fluxo atual

`/crm-whatsapp-ia` (Next) já é a página do "LeadForge Flow" com WhatsApp, IA,
planos e preços da operação atual e promete teste de 7 dias. A seção da home
(`WhatsAppIaSection`) levava a ela. Existe o framework `/produtos/<slug>`
(`content/produtos.ts`, catálogo vazio, preço vindo de `SitePackage`).

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| ----------- | --------- | ------- |
| Formulário de contato | `LeadCtaButton` + `LeadDialog` | Usar (origem `FlowHero`/`FlowCtaFinal`) |
| WhatsApp | `CONTATO_VENDAS`, `MetaContactLink`, `WhatsAppFloat` | Usar; float ganhou `mensagem`/`source` opcionais |
| FAQ + JSON-LD | `FaqSection`, `faqSchema` | Usar |
| Breadcrumb + JSON-LD | `Breadcrumbs` | Usar |
| Cabeçalho e rodapé | `HeaderHome`, `Footer` | Usar |
| Página de produto por preço | `/produtos/<slug>` | Não serve: depende de plano/preço (D6) |
| Capturas de tela | `public/imgs/crm-whatsapp-ia/poster-*.png` | Não usadas: são da plataforma de apoio, não do SaaS novo |

## 5. Arquitetura escolhida

Texto único em `content/leadforge-flow.ts` (com status de disponibilidade por
recurso); view React portável usada pela rota do Next (produção, com metadata) e
pela do Astro; prévia da interface em HTML/CSS marcada como ilustração (sem
imagem, sem CLS). Intenção de busca separada de `/crm-whatsapp-ia`: esta página
fala de CRM e organização comercial; a outra, de WhatsApp com IA; ligam-se por link.

## 6. Etapas de entrega

| Etapa | Entrega |
| ----- | ------- |
| 016.1 | Conteúdo + testes de conteúdo (sem preço, sem promessa, sem fornecedor) |
| 016.2 | Blocos, view, rotas (Next e Astro), sitemap, rodapé |
| 016.3 | Seção da home |
| 016.4 | Validação visual (1440/768/390/360), acessibilidade, CLS |

## 7. Posicionamento aprovado e auditoria de status (2026-11-07)

- **LeadForge Flow** = SaaS independente de CRM e gestão comercial, **em
  preparação comercial**; sem preço, teste grátis, contratação pública ou
  resultado. Free, Plus e Premium só como estrutura, sem valores.
- **`/crm-whatsapp-ia`** = oferta comercial existente de CRM com WhatsApp e IA,
  com planos e valores próprios. Preços, condições, metadata e fluxo de
  contratação **não foram tocados**; ganhou apenas uma nota (`NotaOfertaFlow`) na
  página indexável dizendo que o Flow SaaS é outro produto, com link. A LP de
  anúncio (`/crm-whatsapp-ia-lp`) segue sem a nota e sem links de saída.
- **Status por evidência** (campo `evidencia` em `content/leadforge-flow.ts`).
  `Disponível` exige recurso acessível ao público anunciado; hoje nenhum é:
  cadastro público desligado, cobrança desligada, catálogo rascunho (D6),
  nenhuma tela de cliente SaaS consome `loadEffectiveRights`.

| Recurso | Status | Evidência resumida |
| ------- | ------ | ------------------ |
| Funil de vendas, contatos, modelos de mensagem, WhatsApp, tarefas, projetos, calendário editorial | Em evolução | Existem no painel da agência e/ou como módulos do catálogo rascunho; sem acesso de cliente SaaS |
| IA | Planejado | Matriz INTERNAL_TEST: "IA não entra nos pacotes" |
| Automações | Planejado | Matriz INTERNAL_TEST: `automations: 0` |
| Relatórios do funil | Planejado (conservador) | Só `flow.analytics` (summary) no rascunho; validar com o dono |

## 8. Nomes comerciais e acessibilidade do diálogo (016.6)

- **Nomes.** O SaaS segue **LeadForge Flow**. A oferta de `/crm-whatsapp-ia`
  passou a se chamar **CRM com WhatsApp e IA — LeadForge Digital**, por uma fonte
  única (`PLATAFORMA.nome` e `nomeCompleto` em `content/plataforma.ts`): H1,
  parágrafo do hero, JSON-LD (`SoftwareApplication`), primeira resposta do FAQ,
  coluna do comparativo, alt da arte e títulos da demonstração. Metadata: título
  `CRM com WhatsApp e IA`, descrição e Open Graph/Twitter sem "LeadForge Flow"
  (inconsistência comprovada com o novo posicionamento). Preservados: URL, preços
  e condições (vêm dos pacotes), "Teste 7 dias grátis", canonical, fluxo de
  contratação, `/crm-whatsapp-ia-lp` (URL, metadata e noindex; o corpo é o mesmo,
  então o H1 da LP também usa o nome novo). Sem redirecionamentos.
  `plataforma-nomes.test.ts` impede o nome do SaaS de voltar a rotular a oferta.
- **LeadDialog.** Auditado antes de mexer: Esc e `aria-modal` existiam; faltavam
  foco inicial, armadilha de Tab e devolução do foco. Novo hook
  `useModalFocus`: foco entra no primeiro campo, Tab/Shift+Tab ficam no
  diálogo, o foco volta ao acionador ao fechar e vai à confirmação depois do
  envio. Também: `aria-pressed` em Pessoa Física/CNPJ e dois contrastes
  (opção selecionada e nota de 11 px). Validação, honeypot e envio (`origin`,
  `eventId`) intactos; `LeadDialog.test.tsx` cobre.

## 9. Fechamento (016.7)

- **Nomenclatura regional.** Em `content/litoral-norte/*` (5 localidades, páginas
  de CRM e a de tráfego de Capão da Canoa) e em `[cidade]/page.tsx`, toda
  referência à oferta antiga como "LeadForge Flow" virou **CRM com WhatsApp e IA
  — LeadForge Digital** (nome completo em descrição e hero; "CRM com WhatsApp e
  IA" no corpo, em títulos de seção, perguntas e rótulos de link). Preservados:
  URLs, slugs, canonical, palavras-chave regionais, estrutura, preços. As cinco
  descrições seguem entre 70 e 160 caracteres e o teste de sobreposição de texto
  entre páginas continua verde. `atualizadoEm` (e o `lastmod` de `/crm-whatsapp-ia`)
  subiram para 2026-11-07. Único "LeadForge Flow" que resta nessas páginas: o link
  do rodapé para o SaaS.
- **Oferta antiga, acessibilidade.** A rolagem horizontal de 28 px a 768 px não
  vinha das bolhas decorativas (já recortadas) e sim da seção "Resultados que já
  entregamos": ganhou `overflow-x-clip`. A tabela de preços a 360 px virou região
  rolável com nome acessível, foco por teclado e legenda (`role="region"`,
  `tabIndex=0`, `caption` oculta); valores e comparativo intactos.
- **Tarefa separada:** `SitePackageLeadDialog` tem o mesmo problema de foco do
  `LeadDialog` (sem foco inicial, sem armadilha de Tab, sem devolução do foco).
  Corrigir com `useModalFocus`, em PR próprio.

## 10. Pendências para publicar

- Dono confirmar a classificação de status (principalmente relatórios).
- Criativos de anúncio que citem "LeadForge Flow" para a LP `/crm-whatsapp-ia-lp`.
- Nas páginas regionais, a 360 px há 9 px de overflow e um contraste da tabela
  de calendário (`ServicoLocalTemplate`), ambos anteriores a esta feature.
- Imagem de compartilhamento própria; telas reais aprovadas do SaaS; sitemap do
  Astro (só o Next gera).

## 11. Andamento

| Data | Etapa | Observação |
| ---- | ----- | ---------- |
| 2026-11-07 | 016.1–016.4 | Implementada e validada localmente |
| 2026-11-07 | 016.5 | Posicionamento, status por evidência, nota na página antiga, contraste do `CookieBanner` |
| 2026-11-07 | 016.6 | Nomes comerciais distintos e foco/teclado do `LeadDialog` |
| 2026-11-07 | 016.7 | Nomenclatura regional e acessibilidade da oferta antiga; commit local |
