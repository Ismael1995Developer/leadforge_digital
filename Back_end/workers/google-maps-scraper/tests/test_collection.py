"""Regressões do loop bounded de descoberta/processamento, sem browser/rede."""

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import scraper  # noqa: E402
from scraper import (  # noqa: E402
    ScrapeCancelled,
    collect_until_target,
    extract_coordinates_from_url,
    parse_brazilian_address,
    parse_rating,
    parse_review_count,
    visit_website,
)


def href(index: int, feature: str | None = None) -> str:
    feature_id = feature or f"0xabc:0x{index:x}"
    return f"https://www.google.com/maps/place/X/@-16,-49,17z/data=!1s{feature_id}"


def run_collection(**overrides):
    values = {
        "max_results": 10,
        "timeout_seconds": 100,
        "discover_candidates": lambda: [],
        "process_candidate": lambda url: {"name": url},
        "scroll_once": lambda: False,
        "reached_end": lambda: False,
        "on_business": lambda _business: None,
        "should_cancel": lambda: False,
        "max_stalled_cycles": 3,
    }
    values.update(overrides)
    return collect_until_target(**values)


def test_first_eight_failures_do_not_consume_target_quota():
    candidates = [href(i) for i in range(18)]
    attempts = 0

    def process(url):
        nonlocal attempts
        attempts += 1
        if attempts <= 8:
            raise RuntimeError("falha transitória")
        return {"name": url}

    metrics = run_collection(
        discover_candidates=lambda: candidates,
        process_candidate=process,
    )

    assert metrics.validCount == 10
    assert metrics.processedCount == 18
    assert metrics.failedCount == 8
    assert metrics.terminationReason == "TARGET_REACHED"


def test_four_available_results_finish_as_partial_end_of_results():
    candidates = [href(i) for i in range(4)]
    scrolled = False

    def scroll():
        nonlocal scrolled
        scrolled = True
        return False

    metrics = run_collection(
        discover_candidates=lambda: candidates,
        scroll_once=scroll,
        reached_end=lambda: scrolled,
    )

    assert metrics.validCount == 4
    assert metrics.terminationReason == "END_OF_RESULTS"


def test_duplicate_external_id_does_not_consume_target_quota():
    duplicate_id = "0xabc:0xdead"
    candidates = [
        href(1, duplicate_id),
        href(2, duplicate_id) + "?hl=pt-BR",
        href(3),
    ]
    metrics = run_collection(max_results=2, discover_candidates=lambda: candidates)

    assert metrics.validCount == 2
    assert metrics.duplicateCount == 1
    assert metrics.processedCount == 2


def test_backend_identity_duplicate_does_not_consume_target_quota():
    candidates = [href(i) for i in range(3)]
    callbacks = 0

    def accept_business(_business):
        nonlocal callbacks
        callbacks += 1
        return callbacks != 2

    metrics = run_collection(
        max_results=2,
        discover_candidates=lambda: candidates,
        on_business=accept_business,
    )

    assert metrics.validCount == 2
    assert metrics.duplicateCount == 1
    assert metrics.processedCount == 3


def test_timeout_returns_partial_metrics():
    now = 0.0

    def clock():
        nonlocal now
        now += 1.0
        return now

    metrics = run_collection(timeout_seconds=2, clock=clock)
    assert metrics.terminationReason == "TIMEOUT"
    assert metrics.validCount == 0


def test_cancellation_returns_metrics_on_exception():
    with pytest.raises(ScrapeCancelled) as raised:
        run_collection(should_cancel=lambda: True)
    assert raised.value.metrics.terminationReason == "CANCELLED"


def test_scroll_without_progress_is_bounded():
    scrolls = 0

    def scroll():
        nonlocal scrolls
        scrolls += 1
        return False

    metrics = run_collection(scroll_once=scroll, max_stalled_cycles=3)
    assert metrics.terminationReason == "NO_RESULTS"
    assert scrolls == 3


def test_new_cards_after_several_scrolls_are_processed():
    scrolls = 0

    def discover():
        return [href(1), href(2)] if scrolls >= 4 else [href(1)]

    def scroll():
        nonlocal scrolls
        scrolls += 1
        return False

    metrics = run_collection(
        max_results=2,
        discover_candidates=discover,
        scroll_once=scroll,
        max_stalled_cycles=5,
    )
    assert metrics.validCount == 2
    assert metrics.terminationReason == "TARGET_REACHED"
    assert scrolls == 4


def test_maps_fields_parser_uses_recorded_fixture():
    fixture_path = Path(__file__).parent / "fixtures" / "maps_detail.json"
    fixture = json.loads(fixture_path.read_text(encoding="utf-8"))
    expected = fixture["expected"]

    assert fixture["category"] == "Pet shop"
    assert parse_rating(fixture["rating"]) == expected["rating"]
    assert parse_review_count(fixture["reviews"]) == expected["reviewCount"]
    assert extract_coordinates_from_url(fixture["url"]) == (
        expected["latitude"],
        expected["longitude"],
    )
    assert parse_brazilian_address(fixture["address"]) == {
        key: expected[key]
        for key in ("street", "number", "neighborhood", "city", "state", "zipCode")
    }


def test_website_failure_keeps_maps_candidate_valid(monkeypatch):
    class FailingWebsitePage:
        def goto(self, *_args, **_kwargs):
            raise TimeoutError("site indisponível")

        def close(self):
            return None

    class Context:
        def new_page(self):
            return FailingWebsitePage()

    class MapsPage:
        context = Context()

    monkeypatch.setattr(scraper, "assert_safe_url", lambda _url: None)
    result = visit_website(
        MapsPage(),
        "https://example.com",
        want_emails=True,
        want_enrichment=True,
    )
    assert result == {"emails": set(), "_sources": {}}


def test_successful_website_visit_records_fields_actually_checked(monkeypatch):
    class WebsitePage:
        def goto(self, *_args, **_kwargs):
            return None

        def content(self):
            return "<html><body>Sem canais publicados</body></html>"

        def query_selector_all(self, _selector):
            return []

        def close(self):
            return None

    class Context:
        def new_page(self):
            return WebsitePage()

    class MapsPage:
        context = Context()

    monkeypatch.setattr(scraper, "assert_safe_url", lambda _url: None)
    monkeypatch.setattr(scraper.time, "sleep", lambda _seconds: None)

    result = visit_website(
        MapsPage(),
        "https://example.com",
        want_emails=True,
        want_enrichment=True,
    )

    assert result["_checked"] == {
        "email": "WEBSITE",
        "instagram": "WEBSITE",
        "facebook": "WEBSITE",
        "linkedin": "WEBSITE",
        "whatsapp": "WEBSITE",
    }


def test_empresa_recusada_pelo_backend_conta_como_falha_e_a_coleta_segue():
    """Antes, um 400 numa empresa derrubava o job inteiro (diagnóstico de
    2026-10-06): o envio ficava fora do try do candidato."""
    candidates = [href(i) for i in range(5)]
    enviados = []

    def on_business(business):
        enviados.append(business["name"])
        if len(enviados) == 2:
            raise RuntimeError("backend recusou a empresa: empresas.0.state (too_big)")
        return True

    metrics = run_collection(
        max_results=3,
        discover_candidates=lambda: candidates,
        on_business=on_business,
    )

    assert metrics.validCount == 3
    assert metrics.failedCount == 1
    assert metrics.terminationReason == "TARGET_REACHED"
    assert len(enviados) == 4


def test_job_que_nao_e_mais_do_worker_interrompe_a_coleta_na_hora():
    candidates = [href(i) for i in range(5)]
    enviados = []

    def on_business(business):
        enviados.append(business["name"])
        raise scraper.ScrapeAborted("results respondeu 409")

    with pytest.raises(scraper.ScrapeAborted):
        run_collection(
            discover_candidates=lambda: candidates,
            on_business=on_business,
        )
    assert len(enviados) == 1
