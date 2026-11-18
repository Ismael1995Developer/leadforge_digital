# Bug-036 — Anúncio "No ar" não aparece no site (fora da janela de datas)

| Campo       | Valor                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------- |
| Status      | Corrigido (PR aberto)                                                                       |
| Gravidade   | S3 — comunicação comercial não aparece; nenhum dado ou dinheiro errado                      |
| Tipo        | Defeito antigo (o painel nunca mostrou a janela de datas; a regra do site está correta)     |
| Área        | Front_End (`panel/saas/comunicacao`) + Back_end (`lib/saas-announcements`)                  |
| Branch      | `fix/bug-036-anuncio-fora-da-janela`                                                        |
| Aberto em   | 2026-11-18                                                                                  |
| Relacionado | Feature-019.6 (anúncios), Feature-038.4 (posições públicas), Feature-044.3 (posição `SITE`) |

## 1. Relato

O dono criou um anúncio em Gestão SaaS › Crescimento › Anúncios, com a posição
"Todas as páginas do site". O cartão mostra **"No ar"**, mas o aviso não
aparece em nenhuma página do site. O anúncio tem data de início e/ou de fim.

## 2. Reprodução

O registro de produção não foi lido: não há acesso ao banco da VPS. A
reprodução é pelo comportamento do código e pela produção pública:

```
# produção: as páginas pedem o anúncio, a rota responde vazio, sem cache
GET /api/public/saas/anuncios/{leadforge_flow,erp_juridico}?posicao=SITE  → {"items":[]}  cf-cache-status: DYNAMIC
# teste que reproduz (falhava antes): SaasComunicacaoView.test.tsx, "Bug-036"
ACTIVE + startsAt no futuro → o cartão dizia "No ar" (esperado: "Agendado")
ACTIVE + endsAt no passado → o cartão dizia "No ar" (esperado: "Encerrado")
```

## 3. Evidências

| Verificação | Resultado |
| --- | --- |
| Páginas públicas de produção chamam a rota (home, serviços, sobre, CRM, atendimento, LegisPro) | Sim — o `SiteAnnouncement` funciona |
| Rota pública em produção | `200 {"items":[]}`, sem cache do Cloudflare |
| Caminho de gravação (form → ISO → `createAnnouncement` → `isEligible`) | Correto, sem erro de fuso |
| Dono confirma | Status "No ar" e datas preenchidas |
| Local com anúncio na janela e outro agendado | Só o da janela aparece no site |

## 4. Causa raiz

O site só mostra anúncios **dentro da janela** (`isEligible`,
`Back_end/src/lib/saas-announcements/select.ts`). Isso está correto. O cartão do
painel (`SaasComunicacaoView.tsx`) dizia "No ar" olhando **só o status** e não
mostrava as datas. Um anúncio agendado para o futuro, ou já vencido, aparecia
como "No ar" e sumia do site sem explicação. Pelo relato, o anúncio do dono está
fora da janela de datas.

Defeito irmão do mesmo sintoma: o formulário aceitava um plano marcado junto
com uma posição pública. O site descarta todo anúncio segmentado por plano,
porque o visitante não tem plano, e isso acontecia sem nenhum aviso.

## 5. Correção

- `lib/saas-announcements/schedule.ts` (puro, com teste): `scheduleState`
  (agendado / no ar / encerrado), a fonte única da regra de datas. O
  `isEligible` passa a usá-lo, sem mudança de comportamento: início inclusivo e
  fim exclusivo, como antes.
- **Cartão do painel:**
  - mostra "Agendado" ou "Encerrado" no lugar de "No ar" quando o anúncio está
    fora da janela;
  - mostra a linha "Começa em…", "Terminou em…" ou "No ar até…".
- **Formulário:** avisa quando há plano marcado com posição pública.
- **Teste que reproduz:** 3 casos em `SaasComunicacaoView.test.tsx`. Os três
  falhavam antes e passam depois.

**Para o anúncio já criado:** depois do deploy, o cartão vai dizer se ele está
agendado ou encerrado. Para ele aparecer agora, edite as datas, ajustando o
início para antes de agora e o fim para depois, ou limpe as datas.

## 6. Validação

- Unitários: `schedule.test.ts` (5) e `SaasComunicacaoView.test.tsx` (15).
- Integração: `announcements.integration.test.ts` (20).
- Navegador, no site local com o banco de teste: o anúncio dentro da janela
  aparece na home e o agendado não aparece.
- A tela do painel (Master com 2FA) não foi aberta no navegador. Ela foi coberta
  pelo teste de componente.
