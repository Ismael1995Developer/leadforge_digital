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

# Caminho compartilhado e explícito pro Chromium — bug real já visto em
# produção sem isso: `playwright install` roda como root (abaixo, precisa
# de root pro --with-deps rodar apt-get) e, SEM esta variável, grava o
# browser em /root/.cache/ms-playwright; em runtime o processo já troca
# pro usuário `worker` (não-root, mais abaixo) e o Playwright procura em
# /home/worker/.cache/ms-playwright — diretório que nunca existiu. Erro
# visto: "BrowserType.launch: Executable doesn't exist at
# /home/worker/.cache/ms-playwright/...". Com o caminho fixo, instalação
# (como root) e runtime (como worker) sempre apontam pro mesmo lugar.
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

# --with-deps instala as libs de sistema que o Chromium headless precisa
# (fontes, libnss, etc.) — sem isso o browser falha ao iniciar no container.
RUN playwright install --with-deps chromium

COPY scraper.py ssrf_guard.py worker.py ./

# Usuário não-root — o processo só faz requisições de saída, não precisa de
# privilégio nenhum. O Chromium foi instalado como root (acima); libera
# leitura/execução de /ms-playwright pro usuário `worker` sem torná-lo
# gravável por todo mundo (755, nunca 777 — o binário do Chromium só
# precisa ser lido e executado em runtime, nunca escrito).
RUN useradd --create-home --shell /bin/bash worker \
    && chmod -R 755 /ms-playwright
USER worker

CMD ["python", "worker.py"]
