"""Smoke check do container do worker — roda DENTRO da imagem já
construída (nunca copiado pra imagem de produção; é alimentado via stdin
por `docker_smoke_test.sh`, `docker run ... python - < este_arquivo`).

Prova exatamente o que o Dockerfile promete, na ordem que o bug real
(worker em produção com "Executable doesn't exist at
/home/worker/.cache/ms-playwright/...") teria pego:

1. processo roda como usuário não-root;
2. Playwright encontra o executável do Chromium instalado (PLAYWRIGHT_
   BROWSERS_PATH aponta pro mesmo lugar em build-time e runtime);
3. chromium.launch(headless=True) funciona de verdade (não só "existe o
   arquivo", mas o processo sobe e responde);
4. o browser fecha sem erro.

Imprime "SMOKE_OK" no stdout só se tudo passar; qualquer exceção propaga
(exit code != 0) pro script de shell detectar falha.
"""

from __future__ import annotations

import getpass
import os
import sys

from playwright.sync_api import sync_playwright


def check_non_root() -> None:
    user = getpass.getuser()
    uid = os.geteuid() if hasattr(os, "geteuid") else None
    if user == "root":
        raise AssertionError(f"processo rodando como usuário root ({user})")
    if uid == 0:
        raise AssertionError(f"processo rodando com uid 0 (root), esperado não-root")
    print(f"[1/4] usuário não-root confirmado: {user} (uid={uid})")


def check_chromium_launch() -> None:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        print("[2/4] Chromium encontrado e lançado com sucesso")
        context = browser.new_context()
        page = context.new_page()
        page.goto("about:blank")
        print("[3/4] página em branco carregada (browser respondendo)")
        browser.close()
        print("[4/4] browser fechado sem erro")


def main() -> None:
    check_non_root()
    check_chromium_launch()
    print("SMOKE_OK")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # noqa: BLE001 — smoke check: qualquer falha propaga
        print(f"SMOKE_FAIL: {exc}", file=sys.stderr)
        raise
