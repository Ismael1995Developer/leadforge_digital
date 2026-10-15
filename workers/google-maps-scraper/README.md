# prospect-scraper-worker

Worker de **prospecção via Google Maps** adaptado de
[Google-Maps-Lead-Scraper-Pro](https://github.com/parnika-sa/Google-Maps-Lead-Scraper-Pro)
(ver `THIRD_PARTY_NOTICES.md`). Processo Python plano — **sem Flask, sem
servidor HTTP, sem porta pública** — que faz polling na API interna do
Next.js, coleta empresas via Playwright/Chromium e devolve resultados em
lote. O backend (`src/lib/prospect/scrape/`) é a autoridade: valida cada
campo, aplica a deduplicação em camadas e persiste no Postgres — este worker
nunca fala com o banco diretamente.

Roda como **container próprio** (não exposto publicamente) na mesma rede
Docker do painel, mesmo molde do `gateway/` (wpp-gateway).

## Rodando local

```bash
python -m venv .venv
.venv/Scripts/activate            # Windows; source .venv/bin/activate no Linux/Mac
pip install -r requirements-dev.txt
playwright install --with-deps chromium

cp .env.example .env              # ajuste PROSPECT_WORKER_KEY (idêntico ao
                                   # LEADFORGE_PROSPECT_WORKER_KEY do Next.js)
python worker.py
```

## Testes

```bash
python -m pytest tests/ -v
```

Só lógica pura (bloqueio de SSRF, parsing/validação de e-mail e telefone) —
sem Playwright, sem rede. Não há teste end-to-end contra o Google Maps real
na suíte automatizada (frágil, lento, e repetição excessiva pode violar os
Termos de Serviço do Google); a verificação manual está descrita no plano de
implementação do módulo.

## Variáveis de ambiente

Ver `.env.example` — todas documentadas ali. As duas obrigatórias são
`LEADFORGE_API_BASE_URL` (URL interna do Next.js) e `PROSPECT_WORKER_KEY`
(precisa bater com `LEADFORGE_PROSPECT_WORKER_KEY` do painel; sem ela o
worker recusa iniciar).

Opcionais com padrão no código: `PROSPECT_WORKER_CONCURRENCY` (1),
`PROSPECT_WORKER_POLL_INTERVAL_SECONDS` (5), `PROSPECT_WORKER_HEADLESS`
(true), `PROSPECT_WORKER_LOG_LEVEL` (INFO) e
`PROSPECT_WORKER_HEARTBEAT_SECONDS` (15 — intervalo do heartbeat durante a
coleta; cancelamento ou job expirado é percebido em até esse tempo).

## Segurança

- **SSRF**: toda navegação a um site coletado (extração de e-mail) passa por
  `ssrf_guard.assert_safe_url()` — bloqueia esquemas não-HTTP(S), localhost,
  IP privado/loopback/link-local (inclui o metadado de nuvem
  `169.254.169.254`). Ver docstring do módulo pra limitação conhecida de
  TOCTOU/DNS-rebinding.
- **Autenticação**: header `X-Prospect-Worker-Key`, comparação em tempo
  constante no lado do Next.js (`src/lib/security/prospect-worker-auth.ts`).
- **Sem persistência local**: nenhum resultado é gravado em arquivo — tudo
  vai pro backend via API, que isola por `tenantId`+`space`.
