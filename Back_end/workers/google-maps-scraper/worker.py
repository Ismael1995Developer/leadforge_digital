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
from typing import Callable, Dict, List, Optional

import httpx
from playwright.sync_api import sync_playwright

from scraper import ScrapeAborted, ScrapeCancelled, ScrapeMetrics, scrape

logging.basicConfig(
    level=os.environ.get("PROSPECT_WORKER_LOG_LEVEL", "INFO"),
    format="%(asctime)s %(levelname)s [%(threadName)s] %(message)s",
)
logger = logging.getLogger("prospect_worker")

API_BASE_URL = os.environ.get("LEADFORGE_API_BASE_URL", "http://localhost:3000").rstrip(
    "/"
)
WORKER_KEY = os.environ.get("PROSPECT_WORKER_KEY", "")
CONCURRENCY = max(1, int(os.environ.get("PROSPECT_WORKER_CONCURRENCY", "1")))
POLL_INTERVAL_SECONDS = float(
    os.environ.get("PROSPECT_WORKER_POLL_INTERVAL_SECONDS", "5")
)
HEADLESS = os.environ.get("PROSPECT_WORKER_HEADLESS", "true").lower() != "false"
# Heartbeat por TEMPO, não por empresa: cada um é uma chamada HTTP e uma linha
# no banco. Um pedido de cancelamento (ou job expirado) é visto em até isto.
HEARTBEAT_INTERVAL_SECONDS = max(
    1.0, float(os.environ.get("PROSPECT_WORKER_HEARTBEAT_SECONDS", "15"))
)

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


class CandidateRejected(Exception):
    """O backend recusou UMA empresa (400). Conta como falha dela e a coleta
    segue — nunca derruba o job."""


# Job que sumiu ou não é mais deste worker: o reaper o expirou (409 "não
# está em processamento") ou outro worker o reivindicou (409), ou foi
# excluído (404).
JOB_GONE_STATUSES = {404, 409}


def _rejection_summary(resp: httpx.Response) -> str:
    """Só caminhos e códigos dos campos recusados — nunca valores (são dado
    de página de terceiro) nem o corpo cru da resposta."""
    try:
        issues = resp.json().get("issues") or []
    except ValueError:
        issues = []
    parts = []
    for issue in issues[:5]:
        if not isinstance(issue, dict):
            continue
        path = ".".join(str(p) for p in issue.get("path") or [])
        parts.append(f"{path or '?'} ({issue.get('code', '?')})")
    return ", ".join(parts) or "sem detalhe"


class ApiClient:
    """Cliente HTTP pras rotas internas — nunca loga a chave nem o corpo cru
    de resposta de erro (pode conter detalhe interno)."""

    def __init__(
        self, worker_id: str, transport: Optional[httpx.BaseTransport] = None
    ):
        self.worker_id = worker_id
        self._client = httpx.Client(
            base_url=API_BASE_URL,
            headers={"X-Prospect-Worker-Key": WORKER_KEY},
            timeout=30.0,
            transport=transport,
        )

    def claim_job(self) -> Optional[Dict]:
        resp = self._client.post(
            "/api/internal/prospect/scrape-jobs/claim",
            json={"workerId": self.worker_id},
        )
        resp.raise_for_status()
        return resp.json().get("job")

    def send_results(self, job_id: str, empresas: List[Dict]) -> Dict:
        if not empresas:
            return {"created": 0, "merged": 0}
        resp = self._client.post(
            f"/api/internal/prospect/scrape-jobs/{job_id}/results",
            json={"workerId": self.worker_id, "empresas": empresas},
        )
        if resp.status_code in JOB_GONE_STATUSES:
            raise ScrapeAborted(f"results respondeu {resp.status_code}")
        if resp.status_code == 400:
            raise CandidateRejected(
                f"backend recusou a empresa: {_rejection_summary(resp)}"
            )
        resp.raise_for_status()
        return resp.json()

    def heartbeat(self, job_id: str) -> bool:
        """True = usuário pediu cancelamento. Job que não é mais deste worker
        levanta ScrapeAborted; falha de rede levanta httpx.HTTPError."""
        resp = self._client.post(
            f"/api/internal/prospect/scrape-jobs/{job_id}/heartbeat",
            json={"workerId": self.worker_id},
        )
        if resp.status_code in JOB_GONE_STATUSES:
            raise ScrapeAborted(f"heartbeat respondeu {resp.status_code}")
        resp.raise_for_status()
        return bool(resp.json().get("cancelRequested"))

    def complete_job(self, job_id: str, metrics: Dict) -> None:
        resp = self._client.post(
            f"/api/internal/prospect/scrape-jobs/{job_id}/complete",
            json={"workerId": self.worker_id, "metrics": metrics},
        )
        if resp.status_code in JOB_GONE_STATUSES:
            raise ScrapeAborted(f"complete respondeu {resp.status_code}")
        resp.raise_for_status()

    def fail_job(self, job_id: str, message: str) -> None:
        resp = self._client.post(
            f"/api/internal/prospect/scrape-jobs/{job_id}/failed",
            json={"workerId": self.worker_id, "message": message[:2000]},
        )
        resp.raise_for_status()

    def cancel_job(self, job_id: str, metrics: Dict) -> None:
        resp = self._client.post(
            f"/api/internal/prospect/scrape-jobs/{job_id}/cancelled",
            json={"workerId": self.worker_id, "metrics": metrics},
        )
        resp.raise_for_status()


class ThrottledHeartbeat:
    """Chama `beat` no máximo uma vez a cada `interval` segundos; entre uma e
    outra responde "sem cancelamento". A primeira chamada sempre bate."""

    def __init__(
        self,
        beat: Callable[[], bool],
        interval: float,
        clock: Callable[[], float] = time.monotonic,
    ):
        self._beat = beat
        self._interval = interval
        self._clock = clock
        self._last: Optional[float] = None

    def __call__(self) -> bool:
        now = self._clock()
        if self._last is not None and now - self._last < self._interval:
            return False
        self._last = now
        return self._beat()


def run_job(api: ApiClient, browser, job: Dict) -> None:
    job_id = job["id"]
    created_count = 0
    merged_count = 0

    def metrics_payload(metrics: ScrapeMetrics) -> Dict:
        payload = metrics.to_payload()
        payload.update(
            {
                "createdCount": created_count,
                "mergedCount": merged_count,
                "persistedCount": created_count + merged_count,
            }
        )
        return payload

    def on_business(empresa: Dict) -> bool:
        nonlocal created_count, merged_count
        # A candidata só consome maxResults após a identidade autoritativa do
        # backend confirmar que ela ainda não foi contada neste job.
        result = api.send_results(job_id, [empresa])
        created = int(result.get("created") or 0)
        merged = int(result.get("merged") or 0)
        created_count += created
        merged_count += merged
        return created + merged > 0

    def heartbeat() -> bool:
        try:
            return api.heartbeat(job_id)
        except httpx.HTTPError as exc:
            # Falha de REDE no heartbeat não derruba a coleta em andamento —
            # só tenta de novo no próximo intervalo. Job que não é mais deste
            # worker (404/409) já saiu como ScrapeAborted, sem passar aqui.
            logger.warning("Heartbeat falhou para job %s: %s", job_id, exc)
            return False

    should_cancel = ThrottledHeartbeat(heartbeat, HEARTBEAT_INTERVAL_SECONDS)

    context = browser.new_context(
        viewport={"width": 1280, "height": 720},
        user_agent=USER_AGENT,
    )
    # A coleta depende de HTML, scripts e XHR, não de imagens, mídia ou fontes.
    # Bloqueá-los reduz o pico de RAM do Chromium na VPS e preserva espaço para
    # as páginas de listagem, detalhe e site que podem coexistir no mesmo job.
    context.route(
        "**/*",
        lambda route: (
            route.abort()
            if route.request.resource_type in {"image", "media", "font"}
            else route.continue_()
        ),
    )
    try:
        page = context.new_page()
        metrics = scrape(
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
        api.complete_job(job_id, metrics_payload(metrics))
        logger.info(
            "Job %s concluído: %s",
            job_id,
            metrics_payload(metrics),
        )
    except ScrapeCancelled as exc:
        payload = metrics_payload(exc.metrics)
        _safe_call(lambda: api.cancel_job(job_id, payload), "cancelar", job_id)
        logger.info("Job %s cancelado: %s", job_id, payload)
    except ScrapeAborted as exc:
        # O job já não é deste worker (expirado pelo reaper ou reivindicado
        # por outro): para na hora, libera a fila e não reporta nada — um
        # complete/failed agora só levaria outro 409.
        logger.warning(
            "Job %s não é mais deste worker (%s) — coleta interrompida.",
            job_id,
            exc,
        )
    except Exception as exc:  # noqa: BLE001 — job individual não pode matar o worker
        logger.exception("Job %s falhou", job_id)
        error_message = str(exc)
        _safe_call(
            lambda: api.fail_job(job_id, error_message), "reportar falha de", job_id
        )
    finally:
        context.close()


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
            args=[
                "--disable-dev-shm-usage",
                "--disable-blink-features=AutomationControlled",
            ],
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
                    "Job %s reivindicado — %s em %s",
                    job["id"],
                    job["keyword"],
                    job["city"],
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
        t = threading.Thread(
            target=worker_loop, args=(worker_id,), name=f"worker-{i}", daemon=True
        )
        t.start()
        threads.append(t)

    try:
        for t in threads:
            t.join()
    except KeyboardInterrupt:
        logger.info("Encerrando worker (Ctrl+C)...")


if __name__ == "__main__":
    main()
