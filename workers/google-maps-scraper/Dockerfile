# Worker de prospecção (Google Maps) — processo Python plano, sem servidor
# HTTP: só faz polling em /api/internal/prospect/scrape-jobs/* e navega com
# Playwright/Chromium. Sem EXPOSE: não há porta nenhuma pra publicar.
#
# Codinome Debian fixo (bookworm), não "slim" flutuante: a tag "3.12-slim"
# passou a resolver pra "trixie" (Debian 13), que `playwright install
# --with-deps` não reconhece — cai no fallback ubuntu20.04-x64 e falha
# (ttf-ubuntu-font-family/ttf-unifont não existem no repositório do trixie).
# bookworm (Debian 12) é oficialmente suportado pelo instalador.
FROM python:3.12-slim-bookworm

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# --with-deps instala as libs de sistema que o Chromium headless precisa
# (fontes, libnss, etc.) — sem isso o browser falha ao iniciar no container.
RUN playwright install --with-deps chromium

COPY scraper.py ssrf_guard.py worker.py ./

# Usuário não-root — o processo só faz requisições de saída, não precisa de
# privilégio nenhum.
RUN useradd --create-home --shell /bin/bash worker
USER worker

CMD ["python", "worker.py"]
