# LeadForge Prospect AI — fundação

Módulo de prospecção B2B: localizar empresas, enriquecer com dados públicos,
pontuar a oportunidade e entregar ao CRM.

**Estado:** fundação implementada (domínio, banco, conectores, score, IA).
Sem UI, sem persistência e sem fila. Ver [Roadmap](#roadmap).

**Commit:** `eeb65ba` · branch `feat/seo-aeo-geo-leadforge`

---

## Reaproveitamento

A auditoria feita antes de codar mostrou que boa parte da especificação já
existia no sistema. O que segue **não foi reescrito**:

| Necessidade | Já existe em |
| --- | --- |
| Pipeline de enriquecimento (SSL, viewport, title, description, Open Graph, analytics, tempo de resposta, nota 0–100) | `src/lib/diagnostico/audit.ts` |
| Padrão "IA vs motor determinístico", com teste que prova que o modo sem IA não instancia o SDK | `src/lib/planejamento-editorial/manual-engine.ts` e `no-ai-guard.test.ts` |
| CRM (empresa, contato, negócio) | `Client`, `Deal`, `Contact` · `src/lib/crm/` |
| Fluxos e execuções | `Automation`, `AutomationRun`, `WaFlow*` |
| Campanhas | `AdCampaign` · `src/lib/campanhas/` |
| Permissões, auditoria, rate limit | `UserSpaceRole`, `auth-guard.ts`, `rate-limit.ts` |
| Kill switch e limite mensal de IA | `src/lib/ai/policy.ts` |
| Geração de PDF | `pdf-lib` · `planejamento-editorial/pdf.ts` |

---

## Decisões

1. **O domínio não conhece Prisma nem provedores.** Conectores traduzem cada
   origem para `EmpresaColetada`; o motor de score opera sobre
   `EmpresaAvaliavel`. Trocar de banco ou de provedor não altera
   `src/lib/prospect/types.ts`.

2. **Regras de score vivem no banco, não no código.** `ProspectScoreRule`
   guarda `field`, `operator`, `value` e `points`. Adicionar critério é inserir
   linha. `scoring.ts` define apenas *como* uma regra é interpretada.

3. **O motor de score é determinístico.** Sem I/O, sem `Math.random`, sem
   leitura de data/hora e sem IA. As mesmas entradas produzem sempre o mesmo
   resultado — é o "Modo 2 (Bot)" da especificação.

4. **Campo ausente nunca satisfaz comparação numérica.** Sem essa regra, uma
   empresa sem nota no Google seria tratada como nota 0 e receberia os pontos
   de "nota baixa" indevidamente. Para testar ausência existe o operador
   `missing`.

5. **Regra malformada é inerte, nunca lança.** Operador desconhecido, valor
   faltando ou comparação entre não-números resultam em "não dispara". Uma
   regra ruim não pode derrubar a análise de um lote inteiro.

6. **O total bruto é preservado antes de limitar a 0–100.** Um bruto de 180
   indica pesos mal calibrados; guardar só o valor limitado esconderia isso.

7. **Deduplicação em camadas.** `@@unique([tenantId, source, externalId])`
   barra o mesmo place id no banco. CNPJ, domínio, telefone e e-mail são
   checagens do serviço, apoiadas em índices. `domain` é gravado normalizado
   (sem protocolo nem `www`) justamente para servir de chave.

8. **O score fica desnormalizado em `ProspectCompany`.** Ordenar a listagem por
   oportunidade é a operação mais frequente da tela de Empresas e não deve
   exigir join com `ProspectAnalysis`.

9. **O field mask do Google Places é a decisão mais cara do módulo.** Ele
   determina o SKU cobrado. `rating`, `userRatingCount`, `websiteUri` e
   `nationalPhoneNumber` são **SKU Enterprise** — e são exatamente os campos
   que sustentam o score. Ficam isolados em `CAMPOS_ENTERPRISE` para que uma
   modalidade de busca barata possa ser oferecida sem reescrever o conector.

10. **Limites da Places API não são contornados.** Máximo de 60 resultados por
    consulta (3 páginas de 20). Nota e avaliações mínimas são filtradas por nós
    *depois* da chamada: a API não aceita esses parâmetros na busca.

11. **Erro do conector não repassa o corpo da resposta.** Mensagens de erro da
    Google podem conter a chave. O conector devolve status e orientação.

12. **Ollama é o provedor de IA padrão em lote.** Roda local, custo zero por
    análise. Provedor pago fica reservado a volume pequeno com qualidade
    máxima. A interface `ProvedorAnalise` permite os dois sem mudar quem chama.

13. **O provedor de IA é para fila, nunca para o ciclo de request.** Medição
    real com `qwen2.5-coder:7b`: 60–70 s por empresa.

14. **Toda saída de IA passa por `normalizarAnalise`.** `format: "json"` do
    Ollama garante sintaxe, não conteúdo: o modelo ainda devolve lista como
    string, prioridade em inglês e número fora da faixa. A normalização é o
    contrato entre o modelo e o banco.

15. **O prompt declara ausências explicitamente** (`Site: NÃO POSSUI`) em vez
    de mandar `null`, e instrui a não inventar dados. Ausência de site ou
    WhatsApp *é* o sinal comercial avaliado.

---

## Banco

Seis tabelas, migration `20260801120142_prospect_ai`.

| Tabela | Papel |
| --- | --- |
| `ProspectSearch` | Pesquisa salva e reutilizável. Guarda filtros, não resultados. |
| `ProspectCompany` | Empresa prospectada. Score desnormalizado; `domain` normalizado para dedup. |
| `ProspectEnrichment` | Resultado da análise de site. Um por empresa; reprocessar substitui. |
| `ProspectScoreRule` | Critério configurável de score. |
| `ProspectAnalysis` | Resultado de uma análise, com o modo usado e o detalhamento das regras. |
| `ProspectEvent` | Trilha de auditoria por empresa. |

Enums: `ProspectSource`, `ProspectStatus`, `ProspectAnalysisMode`.

> A migration foi aplicada apenas em Postgres de teste local. **Não foi
> aplicada em produção.**

---

## Arquivos

```
src/lib/prospect/
├── types.ts                        domínio puro, sem Prisma
├── scoring.ts                      motor determinístico (Modo 2 — Bot)
├── scoring.test.ts                 26 testes
├── connectors/
│   ├── google-places.ts            Places API (New), searchText
│   └── google-places.test.ts       23 testes, fetch injetado
└── ai/
    ├── provider.ts                 interface + normalização + prompt
    ├── ollama.ts                   provedor local, custo zero
    └── provider.test.ts            18 testes
```

Nenhum teste faz rede ou usa chave real.

---

## Configuração

| Variável | Uso | Obrigatória |
| --- | --- | --- |
| `GOOGLE_PLACES_API_KEY` | Conector Google Places | Sim, para coletar |
| `OLLAMA_HOST` | Padrão `http://localhost:11434` | Não |
| `OLLAMA_MODEL` | Padrão `qwen2.5-coder:7b` | Não |

O modo Bot (score por regras) não depende de nenhuma delas.

---

## Roadmap

Em ordem de dependência. Cada item pressupõe o anterior.

### 1. Persistência e deduplicação
Serviço que grava `EmpresaColetada` em `ProspectCompany`, aplicando as camadas
de dedup da decisão 7. Normalizar `domain` e telefone na entrada. Registrar
`ProspectEvent` de coleta.

### 2. Enriquecimento
Plugar `src/lib/diagnostico/audit.ts` e gravar em `ProspectEnrichment`.
Mapear os `DiagnosticCheck` para as colunas booleanas. Campos que o `audit.ts`
ainda não verifica (`hasSitemap`, `hasRobots`, `hasTagManager`, `hasMetaPixel`,
`hasContactForm`, `hasWhatsappLink`, `hasChat`) precisam ser adicionados lá —
as colunas já existem no banco.

### 3. Fila assíncrona
**Obrigatória**, não opcional: 60–70 s por empresa no Ollama inviabiliza
execução síncrona. Reprocessamento automático de falhas e limite de
concorrência. Avaliar se `Automation`/`AutomationRun` já atendem antes de criar
estrutura nova.

### 4. UI
Menu "Prospecção Inteligente" e tela de Empresas: busca instantânea, filtros,
ordenação por score, badges de status. Seguir os padrões responsivos já
validados no painel.

### 5. Configuração de regras
Interface visual para `ProspectScoreRule`. `validarRegra()` já existe e deve
ser a fonte de verdade da validação, junto de um schema Zod na borda.

### 6. Conversão para CRM
`ProspectCompany` → `Client` + `Deal`, preenchendo `convertedClientId` e
`convertedAt`. Reusar `src/lib/crm/`.

### 7. Diagnóstico em PDF
Reusar o gerador de `planejamento-editorial/pdf.ts`.

### 8. Campanhas de prospecção
Avaliar reuso de `AdCampaign` antes de criar modelo novo.

### 9. Construtor visual de fluxo
Último. É um projeto à parte. Avaliar antes se `WaFlow`/`WaFlowStep` e
`Automation` já cobrem o caso — a especificação pede algo estilo n8n, e o
sistema já integra com o n8n de verdade (`src/lib/n8n/`).

---

## Pendências e riscos

- **Custo da Places API não foi dimensionado.** O SKU Enterprise é cobrado por
  requisição com esses campos. Estimar o custo por 1.000 empresas antes de
  liberar busca ampla aos usuários.
- **`audit.ts` cobre menos checagens do que o banco prevê.** Ver item 2 do
  roadmap.
- **Rate limit atual é em memória, por instância** (`src/lib/rate-limit.ts`).
  Prospecção em lote é justamente o caso que expõe essa limitação se o sistema
  virar multi-instância.
- **Nenhum teste de carga.** O módulo se propõe a "processamento em larga
  escala"; isso ainda não foi verificado.
