# Bug-020 — Painel do cadastro não via o 2FA recém-ativado

| Campo       | Valor                                                         |
| ----------- | ------------------------------------------------------------- |
| Status      | Corrigido no código                                           |
| Gravidade   | S3                                                            |
| Tipo        | Defeito nesta feature                                         |
| Área        | Front_End                                                     |
| Branch      | `feat/feature-013-cadastro-free`, sem commit                  |
| Aberto em   | 2026-11-06                                                    |
| Relacionado | Feature-013 (013.3), Bug-018 (mesma classe de causa)          |

## 1. Relato

Em `/cadastro/painel`, depois de ativar o 2FA com o app autenticador e clicar
em **Concluir**, a tela continuava oferecendo **Adiar uma vez** e não mostrava
**Criar organização**. Só recarregando a página o caminho recomendado (2FA)
liberava a organização. Quem não recarregasse tendia a adiar sem precisar.

## 2. Reprodução

Chromium no build de produção, `leadforge_test`, fluxo real (cadastro, link do
e-mail, login, Ativar 2FA, TOTP calculado do código manual). Checagem
"Depois de ativar o 2FA, o painel oferece Criar organização sem recarregar":
`criar=false adiar=true` antes, `criar=true adiar=false` depois.

Teste de componente `Front_End/src/app/cadastro/painel/CadastroPainel.test.tsx`
("depois de ativar o 2FA oferece criar a organização sem recarregar"): falha
antes (`Unable to find role="button" and name "Criar organização"`), passa
depois.

## 3. Causa raiz

`SegurancaCard` guarda `enabled` no próprio estado e não avisava quem o usa.
O `CadastroPainel` decide os botões por `home.twoFactorEnabled`, que nascia
da prop inicial e nunca mudava.

## 4. Correção

`SegurancaCard` ganhou a prop opcional `onEnabledChange`, chamada ao ativar e
ao desativar. Só o `CadastroPainel` a usa, para atualizar `home`. O
`/dashboard/conta` não passa a prop e não muda. O servidor já conferia o 2FA
no banco antes de criar a organização; nada mudou na regra.

### Segunda face: contagem de códigos de backup

Na mesma tela, logo depois de entregar os 8 códigos, o cartão dizia "Você tem
**0** código(s) de backup restante(s)". Duas causas: o `CadastroPainel` passava
`backupCount={0}` fixo, e o `SegurancaCard` exibia a prop inicial sem atualizar
ao ativar ou desativar (o `/dashboard/conta` mostrava o mesmo número velho até
recarregar). Correção: `loadSignupHome` devolve `backupCodesRemaining` (só a
quantidade, nunca os hashes); o cartão guarda a contagem em estado e a troca
ao ativar (quantos códigos vieram) e ao desativar (zero). Testes: "depois de
ativar o 2FA…" (passo do Concluir) e "mostra quantos códigos de backup
restam…", ambos falham antes e passam depois.

### Terceira face: 360 px

Na etapa dos códigos, a linha Copiar / Baixar .txt / Concluir não quebrava e o
Concluir saía da borda do cartão em 360 px (a página não rolava na horizontal,
por isso a checagem automática não acusou; visto na captura). `flex-wrap` na
linha.

## 5. Alcance

Procurado o mesmo padrão nos outros usos do `SegurancaCard`: o
`/dashboard/conta` não depende do estado do 2FA para outros controles; ele
ganha a contagem atualizada sem mudar a chamada.

## 6. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-06 | Visto na homologação do 2FA real, teste de regressão e correção | — |
