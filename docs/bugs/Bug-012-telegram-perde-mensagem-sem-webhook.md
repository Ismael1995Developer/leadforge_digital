# Bug-012 — Mensagem do Telegram se perdia quando o webhook falhava

| Campo | Valor |
| ----- | ----- |
| Status | Corrigido no código |
| Gravidade | S2 |
| Tipo | Defeito da Feature-010.2, antes de qualquer conta real |
| Branch | `feat/feature-010-telegram-qr-conexao` |
| Feature | Feature-010 |

## O que acontecia

O gateway fazia um POST e, se a API respondesse com erro, estourasse o
tempo ou estivesse fora, a mensagem só existia na memória. O processo
seguia e o texto não era gravado. Reiniciar o gateway não recuperava nada.

## Causa

`postTelegramMessages` não tinha fila. O `SyncClient` do WhatsApp não
servia: fica na memória, descarta o lote mais antigo e grava outro
contrato. Reutilizá-lo mudaria o dual-write do WhatsApp.

## Correção

A mensagem é cifrada em `outbox.enc` antes da rede. Falha e timeout
tentam de novo com backoff, até 8 vezes, e depois esperam 15 minutos.
O reinício lê o arquivo. O Nest confirma `peerId:id`; repetir o POST não
cria outra linha. Logout apaga a fila. O texto não entra no log.

## Como foi reproduzido

Teste simulado em `delivery-queue.test.ts`: HTTP falha e a segunda
tentativa confirma; o arquivo não contém o texto; um processo novo lê a
pendência. Nenhum teste falou com o Telegram real.
