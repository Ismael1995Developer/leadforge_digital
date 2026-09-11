"""
Worker de prospecção (Google Maps) — processo Python plano, sem Flask, sem
porta pública. Faz polling em /api/internal/prospect/scrape-jobs/claim,
roda scraper.scrape() num browser Playwright, e reporta progresso/resultados
de volta pro Next.js via HTTP autenticado (X-Prospect-Worker-Key). Nunca fala
com o Postgres diretamente: toda validação e deduplicação ficam no backend
(TypeScript), que é a autoridade — este processo só coleta.

Concorrência: PROSPECT_WORKER_CONCURRENCY threads, cada uma com seu próprio
browser Playwright e seu próprio loop de claim — comece em 1 (padrão) numa
VPS com orçamento de RAM apertado; suba só se o host tiver folga.
"""

from __future__ import annotations

import logging
import os
import socket
import threading
import time
import uuid
from typing import Dict, List, Optional

import httpx
from playwright.sync_api import sync_playwright

from scraper import ScrapeCancelled, scrape

logging.basicConfig(
    level=os.environ.get("PROSPECT_WORKER_LOG_LEVEL", "INFO"),
    format="%(asctime)s %(levelname)s [%(threadName)s] %(message)s",
)
logger = logging.getLogger("prospect_worker")

API_BASE_URL = os.environ.get("LEADFORGE_API_BASE_URL", "http://localhost:3000").rstrip("/")
WORKER_KEY = os.environ.get("PROSPECT_WORKER_KEY", "")
CONCURRENCY = max(1, int(os.environ.get("PROSPECT_WORKER_CONCURRENCY", "1")))
POLL_INTERVAL_SECONDS = float(os.environ.get("PROSPECT_WORKER_POLL_INTERVAL_SECONDS", "5"))
HEADLESS = os.environ.get("PROSPECT_WORKER_HEADLESS", "true").lower() != "false"
RESULTS_BATCH_SIZE = int(os.environ.get("PROSPECT_WORKER_BATCH_SIZE", "10"))

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)

if not WORKER_KEY:
    raise SystemExit(
        "PROSPECT_WORKER_KEY não configurado — defina a mesma chave de "
        "LEADFORGE_PROSPECT_WORKER_KEY no Next.js. Sem ela, o worker não "
        "autentica em nenhuma rota interna (ver .env.example)."
    )


class ApiClient:
    """Cliente HTTP pras rotas internas — nunca loga a chave nem o corpo cru
    de resposta de erro (pode conter detalhe interno)."""

    def __init__(self, worker_id: str):
        self.worker_id = worker_id
        self._client = httpx.Client(
            base_url=API_BASE_URL,
            headers={"X-Prospect-Worker-Key": WORKER_KEY},
            timeout=30.0,
        )

    def claim_job(self) -> Optional[Dict]:
        resp = self._client.post(
            "/api/internal/prospect/scrape-jobs/claim",
            json={"workerId": self.worker_id},
        )
        resp.raise_for_status()
        return resp.json().get("job")

    def send_results(self, job_id: str, empresas: List[Dict]) -> None:
        if not empresas:
            return
        resp = self._client.post(
            f"/api/internal/prospect/scrape-jobs/{job_id}/results",
            json={"workerId": self.worker_id, "empresas": empresas},
        )
        resp.raise_for_status()

    def heartbeat(self, job_id: str) -> bool:
        resp = self._client.post(
            f"/api/internal/prospect/scrape-jobs/{job_id}/heartbeat",
            json={"workerId": self.worker_id},
        )
        resp.raise_for_status()
        return bool(resp.json().get("cancelRequested"))

    def complete_job(self, job_id: str) -> None:
        resp = self._client.post(
            f"/api/internal/prospect/scrape-jobs/{job_id}/complete",
            json={"workerId": self.worker_id},
        )
        resp.raise_for_status()

    def fail_job(self, job_id: str, message: str) -> None:
        resp = self._client.post(
            f"/api/internal/prospect/scrape-jobs/{job_id}/failed",
            json={"workerId": self.worker_id, "message": message[:2000]},
        )
        resp.raise_for_status()

    def cancel_job(self, job_id: str) -> None:
        resp = self._client.post(
            f"/api/internal/prospect/scrape-jobs/{job_id}/cancelled",
            json={"workerId": self.worker_id},
        )
        resp.raise_for_status()


def run_job(api: ApiClient, browser, job: Dict) -> None:
    job_id = job["id"]
    pending: List[Dict] = []

    def flush() -> None:
        nonlocal pending
        if pending:
            api.send_results(job_id, pending)
            pending = []

    def on_business(empresa: Dict) -> None:
        pending.append(empresa)
        if len(pending) >= RESULTS_BATCH_SIZE:
            flush()

    def should_cancel() -> bool:
        try:
            return api.heartbeat(job_id)
        except httpx.HTTPError as exc:
            # Falha de rede no heartbeat não derruba a coleta em andamento —
            # só tenta de novo na próxima empresa.
            logger.warning("Heartbeat falhou para job %s: %s", job_id, exc)
            return False

    context = browser.new_context(
        viewport={"width": 1920, "height": 1080},
        user_agent=USER_AGENT,
    )
    try:
        page = context.new_page()
        scrape(
            page=page,
            keyword=job["keyword"],
            city=job["city"],
            max_results=job.get("maxResults"),
            skip_emails=bool(job.get("skipEmails")),
            enrich=bool(job.get("enrich")),
            timeout_seconds=int(job.get("timeoutSeconds") or 900),
            on_business=on_business,
            should_cancel=should_cancel,
        )
        flush()
        api.complete_job(job_id)
        logger.info("Job %s concluído.", job_id)
    except ScrapeCancelled:
        _safe_flush(flush, job_id)
        _safe_call(lambda: api.cancel_job(job_id), "cancelar", job_id)
        logger.info("Job %s cancelado.", job_id)
    except Exception as exc:  # noqa: BLE001 — job individual não pode matar o worker
        logger.exception("Job %s falhou", job_id)
        _safe_flush(flush, job_id)
        _safe_call(lambda: api.fail_job(job_id, str(exc)), "reportar falha de", job_id)
    finally:
        context.close()


def _safe_flush(flush, job_id: str) -> None:
    """flush() nunca pode propagar aqui dentro — já estamos tratando uma
    falha/cancelamento; se o POST de resultados falhar de novo, perdemos
    esse lote (ele fica só no log), mas o worker segue vivo pro próximo job."""
    try:
        flush()
    except httpx.HTTPError:
        logger.exception("Falha ao enviar último lote de resultados do job %s", job_id)


def _safe_call(action, verb: str, job_id: str) -> None:
    try:
        action()
    except httpx.HTTPError:
        logger.exception("Não foi possível %s o job %s", verb, job_id)


def worker_loop(worker_id: str) -> None:
    api = ApiClient(worker_id)
    logger.info("Worker %s iniciado (headless=%s)", worker_id, HEADLESS)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            headless=HEADLESS,
            args=["--disable-dev-shm-usage", "--disable-blink-features=AutomationControlled"],
        )
        try:
            while True:
                try:
                    job = api.claim_job()
                except httpx.HTTPError as exc:
                    logger.warning("Falha ao reivindicar job: %s", exc)
                    job = None

                if not job:
                    time.sleep(POLL_INTERVAL_SECONDS)
                    continue

                logger.info(
                    "Job %s reivindicado — %s em %s", job["id"], job["keyword"], job["city"]
                )
                try:
                    run_job(api, browser, job)
                except Exception:  # noqa: BLE001 — um job ruim não pode matar a thread
                    logger.exception("Job %s falhou de forma inesperada", job["id"])
        finally:
            browser.close()


def main() -> None:
    hostname = socket.gethostname()
    threads = []
    for i in range(CONCURRENCY):
        worker_id = f"{hostname}-{uuid.uuid4().hex[:8]}-{i}"
        t = threading.Thread(target=worker_loop, args=(worker_id,), name=f"worker-{i}", daemon=True)
        t.start()
        threads.append(t)

    try:
        for t in threads:
            t.join()
    except KeyboardInterrupt:
        logger.info("Encerrando worker (Ctrl+C)...")


if __name__ == "__main__":
    main()
