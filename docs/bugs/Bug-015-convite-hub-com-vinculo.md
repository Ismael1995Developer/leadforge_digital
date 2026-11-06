# Bug-015 — Segundo convite do Hub ignorava o vínculo aceito

| Campo       | Valor                                      |
| ----------- | ------------------------------------------ |
| Status      | Corrigido no código                        |
| Gravidade   | S3                                         |
| Tipo        | Defeito antigo                             |
| Área        | Back_end                                   |
| Branch      | `feat/feature-013-cadastro-free`           |
| Aberto em   | 2026-11-05                                 |
| Relacionado | Feature-014                                |

## 1. Relato

Com um vínculo já aceito, criar outro convite para a mesma organização
devolvia um token novo. Aceitar esse token caía no índice único do vínculo
e a transação não traduzia o conflito.

## 2. Reprodução

`hub.integration.test.ts`, caso "vínculo já aceito não gera outro". Na
primeira execução, `createClientHubInvite` resolveu com convite em vez de
rejeitar.

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Teste antes da correção | A criação resolveu e devolveu convite |
| Código do aceite | `clientHubLink.create` sem tratar conflito |

## 4. Causa raiz

`createClientHubInvite` só barrava convite em aberto. O índice parcial não
inclui convite já aceito, então um segundo convite passava. O aceite não
consultava `ClientHubLink` antes de inserir.

## 5. Correção

A criação e o aceite recusam com `ALREADY_LINKED` quando já existe vínculo
da organização ou do cliente. O aceite também traduz o conflito único para
o mesmo código, e não marca o convite como aceito. O teste planta uma linha
direta e confere `acceptedAt` nulo.

## 6. Alcance

Só o Hub. Nenhum vínculo de teste ficou gravado: o `afterAll` apaga os
convites da organização. Sem reparo de produção.

## 7. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-05 | Reproduzido e corrigido no teste de integração | — |
