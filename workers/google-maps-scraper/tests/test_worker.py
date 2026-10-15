"""ApiClient do worker × respostas do backend, sem rede (httpx.MockTransport).

Prova o que decide se o job continua: 400 numa empresa é falha DELA
(CandidateRejected, sem valores no texto); 404/409 é job que não é mais
deste worker (ScrapeAborted); falha de rede no heartbeat não derruba nada.
"""

import importlib
import os
import sys
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
# worker.py encerra o processo sem a chave — só para importar no teste.
os.environ.setdefault("PROSPECT_WORKER_KEY", "chave-de-teste")

worker = importlib.import_module("worker")  # noqa: E402
from scraper import ScrapeAborted  # noqa: E402


def client_com(handler):
    return worker.ApiClient("w-teste", transport=httpx.MockTransport(handler))


def test_400_numa_empresa_vira_candidate_rejected_so_com_caminho_e_codigo():
    valor_de_terceiro = "Rio Grande do Sul"

    def handler(request):
        return httpx.Response(
            400,
            json={
                "error": "Dados inválidos.",
                "issues": [
                    {
                        "path": ["empresas", 0, "externalId"],
                        "code": "too_big",
                        "message": f"recebido {valor_de_terceiro}",
                    }
                ],
            },
        )

    with pytest.raises(worker.CandidateRejected) as exc:
        client_com(handler).send_results("job-1", [{"name": "x"}])
    assert "empresas.0.externalId (too_big)" in str(exc.value)
    assert valor_de_terceiro not in str(exc.value)


@pytest.mark.parametrize("status", [404, 409])
def test_results_ou_heartbeat_de_job_que_sumiu_viram_scrape_aborted(status):
    api = client_com(lambda request: httpx.Response(status, json={"error": "x"}))
    with pytest.raises(ScrapeAborted):
        api.send_results("job-1", [{"name": "x"}])
    with pytest.raises(ScrapeAborted):
        api.heartbeat("job-1")
    with pytest.raises(ScrapeAborted):
        api.complete_job("job-1", {})


def test_heartbeat_ok_devolve_pedido_de_cancelamento():
    api = client_com(
        lambda request: httpx.Response(200, json={"cancelRequested": True})
    )
    assert api.heartbeat("job-1") is True


def test_erro_de_servidor_no_heartbeat_continua_sendo_httperror():
    """500/rede segue o caminho antigo (should_cancel registra e segue)."""
    api = client_com(lambda request: httpx.Response(500, json={}))
    with pytest.raises(httpx.HTTPError):
        api.heartbeat("job-1")


def test_heartbeat_por_tempo_e_nao_por_empresa():
    agora = [0.0]
    batidas = []

    def beat():
        batidas.append(agora[0])
        return False

    hb = worker.ThrottledHeartbeat(beat, 15, clock=lambda: agora[0])

    hb()  # primeira sempre bate
    agora[0] = 5
    hb()
    agora[0] = 14.9
    hb()
    agora[0] = 15
    hb()
    agora[0] = 20
    hb()

    assert batidas == [0.0, 15]


def test_heartbeat_repassa_pedido_de_cancelamento_e_job_que_sumiu():
    hb = worker.ThrottledHeartbeat(lambda: True, 15, clock=lambda: 0.0)
    assert hb() is True

    def sumiu():
        raise ScrapeAborted("heartbeat respondeu 409")

    with pytest.raises(ScrapeAborted):
        worker.ThrottledHeartbeat(sumiu, 15, clock=lambda: 0.0)()
