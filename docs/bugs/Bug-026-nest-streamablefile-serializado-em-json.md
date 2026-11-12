# Bug-026 — Download pelo Nest sai como JSON (`StreamableFile`)

| Campo       | Valor                                                                       |
| ----------- | --------------------------------------------------------------------------- |
| Status      | Corrigido em 5 pontos; 5 arquivos (8 pontos) pendentes, travados por teste |
| Gravidade   | S3                                                                          |
| Tipo        | Defeito antigo (ambiente de execução)                                       |
| Área        | Back_end (controllers Nest)                                                 |
| Branch      | `feat/feature-022-lancamento-saas-mercadopago` (etapa 022.10)               |
| Aberto em   | 2026-11-12                                                                  |
| Relacionado | Feature-017 (linhas de 2026-11-11), Feature-022.10                          |

## 1. Relato

A Feature-017 viu o modelo CSV da agência (`acessos/import/template`) e o
download do `/flow` saírem como JSON ao rodar o Nest com `tsx` no Windows. A
causa ficou sem explicação e a produção sem conferência.

## 2. Reprodução

Nest local (`tsx Back_end/src/main.ts`) e `GET /api/painel/acessos/import/template`
com sessão de Master (homologação 022.10):

```
HTTP/1.1 200 OK   Content-Type: text/csv; charset=utf-8   Content-Length: 1286
{"options":{"length":288},"stream":{"_events":{},"_readableState":{...
```

O `Content-Length` (1286) é o do JSON, não o do CSV (288). O mesmo ocorreu em
`clientes/import/template`. O supertest do contrato não reproduz (outro
carregador de módulos), por isso a falha passou nos testes.

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Antes | corpo é a serialização do objeto `StreamableFile`; cabeçalhos corretos |
| Depois | corpo é o CSV (BOM + cabeçalho), `Content-Length: 288` / `357` |

## 4. Causa raiz

O `@nestjs/common` 12 é ESM (`"type": "module"`); o projeto não declara
`type` e o `tsx` o compila como CJS. O `StreamableFile` importado pelo
controller e o que o `ExpressAdapter` usa em
`body instanceof StreamableFile` (`@nestjs/platform-express/adapters/express-adapter.js:58`)
passam a ser duas classes diferentes. O `instanceof` falha e o Nest serializa
o objeto como JSON. Inferida da leitura do adaptador e do comportamento; não
foi reproduzida em Node 20/Linux (a produção continua sem conferência).

## 5. Correção

Envio direto dos bytes, como já feito em `arquivos`: `@Res() res` e
`res.set({...}).send(buffer)`. Corrigidos: `acessos` (modelo CSV),
`clientes` (modelo CSV e download de documento), `clientes-calendario`
(download de mídia) e `faturamento-horas` (duas exportações). Os cabeçalhos
`@Header` foram para dentro do método, pois `@Res()` os ignora. Trava:
`test/architecture.test.ts` ("download pelo Nest não usa StreamableFile"),
que recusa `new StreamableFile(` novo e só deixa a lista de pendências
encolher.

## 6. Alcance

Pendentes, mesma causa, **fora do escopo da Gestão SaaS** (não alterados):
`observabilidade`, `onboarding`, `projetos`, `tickets` e
`whatsapp-account`. Não foram conferidos um a um. Antes de corrigi-los,
confirmar se a imagem de produção sofre do mesmo problema.

## 7. Andamento

| Data       | O que aconteceu                                   | PR |
| ---------- | ------------------------------------------------- | -- |
| 2026-11-12 | Reproduzido no Chromium; 5 pontos corrigidos; trava | —  |
