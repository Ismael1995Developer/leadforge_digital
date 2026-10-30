# Bug-005 — API Nest recusa corpo JSON acima de 100 kb (sync do WhatsApp parado)

| Campo       | Valor                                                                 |
| ----------- | --------------------------------------------------------------------- |
| Status      | Corrigido no código; aguarda deploy                                   |
| Gravidade   | S2                                                                    |
| Tipo        | Regressão                                                             |
| Área        | Back_end                                                              |
| Branch      | `fix/bug-005-limite-corpo-api`                                        |
| Aberto em   | 2026-10-30                                                            |
| Relacionado | 09cc6879 (NestJS Fase 9), f9936553 (Feature-003.1, reservas Next removidas) |

## 1. Relato

O log técnico de produção registrou 2084 erros em 2026-10-30 com a mesma
assinatura: `scope=api`, `action=unhandled-error`, status 500,
`PayloadTooLargeError: request entity too large` no `jsonParser` do Express.
Chegam dois por minuto, nos segundos :01 e :15, sem path no registro. O dono
viu os erros ao investigar uma falha no "Gerar rascunho" do fechamento por
horas (espaço MyFamily). Essa falha é outra (ver seção 6).

## 2. Reprodução

`Back_end/src/webhooks/webhooks.contract.integration.test.ts`, com o app
montado como na produção (`configurarHttp`):

```
lote grande do gateway (~300 kb) é lido, não recusado com 413
  antes: expected 500 to be 400
corpo acima do teto (10 mb) continua recusado com 413
  antes: expected 500 to be 413
```

`Back_end/src/clientes/clientes.contract.integration.test.ts`:

```
PUT marca com logo de ~200 kb chega à rota (401, não 413/500)
  sem o limite: expected 413 to be 401
```

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| `Back_end/src/main.ts` antes da correção | `NestFactory.create` sem limite: body-parser padrão de 100 kb |
| Rota de API do Next (antes da Fase 9) | Não aplicava limite ao `request.json()` |
| `Back_end/gateway/src/sync-client.ts` | Lotes de até 300 itens (`FLUSH_MAX_ITEMS`); mensagem leva miniatura base64 (`gateway/src/types.ts:102`); recusa reenvia o mesmo lote com espera até 60 s (`RETRY_MAX_MS`) |
| Padrão do log | 2 erros/min = 2 sessões de WhatsApp reenviando a cada 60 s |
| `platform/http-error.filter.ts` antes da correção | Erro do body-parser não é `HttpException` e caía em `toHttpErrorResponse` → 500 "unhandled-error" |

## 4. Causa raiz

Na Fase 9 o webhook `POST /api/whatsapp-webhooks/wa-sync` e as rotas de logo
(`clientes.controller.ts` `PUT :id/marca`, `marca.controller.ts`) passaram do
Next para o Nest. O Nest aplica o body-parser padrão do Express, com teto de
100 kb. O lote de sync do gateway passa disso. A API recusa o lote, o gateway
o devolve ao início da fila e tenta de novo para sempre, e a sincronização da
sessão para. Além disso, o filtro global convertia a recusa do body-parser
(413) em 500, gravado como erro não tratado.

A origem gateway é inferida pelo padrão (o log não registra o path de erro
anterior à rota). A confirmação é os 413 sumirem do log depois do deploy.

## 5. Correção

- `Back_end/src/http-config.ts` (novo): `configurarHttp` com
  `useBodyParser("json" | "urlencoded", { limit: "10mb" })` e o
  `x-powered-by` desligado. É usado por `main.ts` e pelos testes de contrato.
  O Nest pula os parsers padrão quando já há um aplicado.
- `Back_end/src/platform/http-error.filter.ts`: erro do body-parser (4xx com
  `expose`) sai com o próprio status (413, ou 400 para JSON malformado), não
  como 500.
- Testes: os três casos da seção 2 falham antes e passam depois.

## 6. Alcance

- Toda rota Nest que recebe JSON passou a aceitar até 10 mb, como era no Next
  (que não tinha teto). Arquivo grande continua indo por multipart.
- **Dados:** enquanto o lote ficou travado, o gateway acumulou até 40 lotes e
  passou a descartar os mais antigos. O histórico descartado volta com
  `POST /sessions/:id/sync/resync` no gateway, depois do deploy (ação do dono).
- **Fora deste registro:** a falha do "Gerar rascunho" (fechamento por horas,
  MyFamily) não é esse 413. O corpo daquela chamada tem poucos bytes. Segue em
  análise separada.
- Anotado: o log técnico não registra path/método para erro anterior à rota.

## 7. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-10-30 | Reproduzido em teste, corrigido e registrado | — |
