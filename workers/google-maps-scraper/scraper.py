"""
Núcleo de coleta do Google Maps — adaptado de
https://github.com/parnika-sa/Google-Maps-Lead-Scraper-Pro (maps_scraper.py).
MIT License, Copyright (c) 2026 Ankit Maurya — ver THIRD_PARTY_NOTICES.md.
Os seletores CSS, a estratégia de scroll e a extração de dados/e-mail vêm
quase inalterados do original; o que mudou:

- Sem CLI (`argparse`) e sem I/O de arquivo local (CSV/JSON/checkpoint/log em
  disco) — os resultados vão pro backend em lote via worker.py, nunca pra um
  arquivo compartilhado (isolamento por tenant não permite isso).
- Sem `deduplicate_businesses()`: a deduplicação entre execuções já é feita
  pelo backend (`appendScrapeResults`, em camadas — externalId → CNPJ →
  domínio → telefone/e-mail); duplicar a regra aqui divergiria com o tempo.
- Toda navegação a um site de terceiro (extração de e-mail) passa por
  `ssrf_guard.assert_safe_url()` antes do `page.goto()` — o original não
  tinha essa checagem.
- Progresso e cancelamento são reportados por callback (`on_business`,
  `should_cancel`), não por checkpoint em disco nem variável global do Flask.
- `externalId` de cada empresa é derivado da própria URL do Google Maps (o
  feature id embutido nela, ex. `!1s0x...`, ou a URL inteira como
  fallback) — este scraper não usa a Places API, então não há um place_id
  oficial da Google disponível.
"""

from __future__ import annotations

import logging
import re
import time
from typing import Callable, Dict, List, Optional, Set
from urllib.parse import urlparse

from playwright.sync_api import Page

from ssrf_guard import SsrfBlockedError, assert_safe_url

logger = logging.getLogger("prospect_scraper")

# --- Seletores CSS (com fallback) — inalterados do original ---
SEARCH_BOX_SELECTORS = [
    "input#searchboxinput",
    "input[aria-label*='Search']",
    "input[name='q']",
    "input.searchboxinput",
]
RESULTS_PANEL_SELECTORS = [
    'div[role="feed"]',
    "div.m6QErb[aria-label]",
]
BUSINESS_NAME_SELECTORS = [
    "h1.DUwDvf",
    "h1.fontHeadlineLarge",
    "h1",
]
BUSINESS_CARD_SELECTOR = "a.hfpxzc"

BUSINESS_LOAD_TIMEOUT = 10_000
WEBSITE_LOAD_TIMEOUT = 15_000
ELEMENT_WAIT_TIMEOUT = 5_000

SKIP_EMAIL_DOMAINS = {
    "facebook.com",
    "instagram.com",
    "twitter.com",
    "youtube.com",
    "tiktok.com",
    "linkedin.com",
    "pinterest.com",
    "google.com",
    "maps.google.com",
    "yelp.com",
    "tripadvisor.com",
}

DELAY_BETWEEN_BUSINESS = 2.5
DELAY_BETWEEN_SCROLL = 2
DELAY_AFTER_EMAIL_EXTRACTION = 2

FEATURE_ID_PATTERN = re.compile(r"!1s(0x[0-9a-fA-F]+:0x[0-9a-fA-F]+)")
EMAIL_PATTERN = re.compile(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}")


class ScrapeCancelled(Exception):
    """Levantada quando should_cancel() retorna True entre empresas."""


# ---------------------------------------------------------------------------
# Utilitários puros (testáveis sem browser — ver tests/test_scraper.py)
# ---------------------------------------------------------------------------


def validate_email(email: str) -> bool:
    pattern = r"^[a-zA-Z0-9][a-zA-Z0-9._%+-]*@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$"
    if not re.match(pattern, email):
        return False
    invalid_patterns = (
        "test@",
        "example@",
        "temp@",
        "placeholder@",
        "noreply@",
        "no-reply@",
    )
    invalid_extensions = (".png", ".jpg", ".gif", ".svg", ".webp")
    email_lower = email.lower()
    if any(email_lower.startswith(p) for p in invalid_patterns):
        return False
    if any(email_lower.endswith(ext) for ext in invalid_extensions):
        return False
    return True


def extract_emails_from_text(text: str) -> Set[str]:
    found = EMAIL_PATTERN.findall(text)
    return {e for e in found if validate_email(e)}


def should_skip_email_extraction(website: str) -> bool:
    try:
        domain = urlparse(website).netloc.lower().replace("www.", "")
        return any(skip in domain for skip in SKIP_EMAIL_DOMAINS)
    except ValueError:
        return True


def extract_feature_id(href: str) -> str:
    """Deriva um identificador estável da URL do Maps — não é um place_id
    oficial da Google (este scraper não usa a Places API), mas é estável
    entre execuções pra servir de externalId (dedup no backend)."""
    match = FEATURE_ID_PATTERN.search(href)
    return match.group(1) if match else href


def normalize_phone(phone: Optional[str]) -> Optional[str]:
    if not phone:
        return None
    digits = re.sub(r"[^\d+]", "", phone)
    return digits or None


# ---------------------------------------------------------------------------
# Interação com a página (requer browser) — seletores com fallback
# ---------------------------------------------------------------------------


def wait_for_selector(page: Page, selectors: List[str], timeout: int) -> bool:
    for selector in selectors:
        try:
            page.wait_for_selector(selector, timeout=timeout, state="visible")
            return True
        except Exception:  # noqa: BLE001 — fallback deliberado entre seletores
            continue
    return False


def get_selector(page: Page, selectors: List[str]):
    for selector in selectors:
        try:
            element = page.query_selector(selector)
            if element and element.is_visible():
                return element
        except Exception:  # noqa: BLE001
            continue
    return None


def scroll_results_panel(
    page: Page, results_panel, timeout: int, start_time: float
) -> int:
    if not results_panel:
        return 0
    prev_height = 0
    scroll_count = 0
    no_change_count = 0
    for _ in range(100):
        if time.time() - start_time > timeout:
            logger.warning("Timeout global atingido durante o scroll (%ss)", timeout)
            break
        try:
            page.evaluate("(panel) => panel.scrollTo(0, panel.scrollHeight)", results_panel)
            time.sleep(DELAY_BETWEEN_SCROLL)
            curr_height = page.evaluate("(panel) => panel.scrollHeight", results_panel)
            if curr_height == prev_height:
                no_change_count += 1
                if no_change_count >= 3:
                    break
            else:
                no_change_count = 0
                scroll_count += 1
            prev_height = curr_height
        except Exception as exc:  # noqa: BLE001
            logger.debug("Erro no scroll: %s", exc)
            break
    return scroll_count


def extract_business_data(page: Page) -> Optional[Dict]:
    business: Dict[str, Optional[str]] = {
        "name": None,
        "address": None,
        "phone": None,
        "website": None,
    }

    name_el = get_selector(page, BUSINESS_NAME_SELECTORS)
    if name_el:
        try:
            business["name"] = name_el.inner_text().strip()
        except Exception:  # noqa: BLE001
            pass

    if not business["name"] or business["name"].lower() in {
        "results",
        "overview",
        "about",
        "reviews",
    }:
        return None

    try:
        buttons = page.query_selector_all("button[data-item-id]")
        for btn in buttons:
            try:
                aria = btn.get_attribute("aria-label")
                if not aria:
                    continue
                aria_lower = aria.lower()
                if "address:" in aria_lower or "located at" in aria_lower:
                    business["address"] = aria.split(":", 1)[-1].strip()
                elif "phone:" in aria_lower or "call" in aria_lower:
                    phone_match = re.search(r"[\d\s\-\(\)\+]+", aria)
                    if phone_match:
                        business["phone"] = phone_match.group().strip()
                elif "website:" in aria_lower or aria.startswith("http"):
                    website_match = re.search(r"https?://[^\s]+", aria)
                    if website_match:
                        business["website"] = website_match.group().strip()
                    elif ":" in aria:
                        business["website"] = aria.split(":", 1)[-1].strip()
            except Exception:  # noqa: BLE001
                continue
    except Exception as exc:  # noqa: BLE001
        logger.debug("Erro extraindo contato: %s", exc)

    if not business["website"]:
        for selector in (
            'a[data-item-id*="authority"]',
            'button[data-item-id*="authority"]',
            'a[aria-label*="Website"]',
        ):
            el = page.query_selector(selector)
            if not el:
                continue
            href = el.get_attribute("href")
            aria = el.get_attribute("aria-label")
            if href and href.startswith("http"):
                business["website"] = href
                break
            if aria:
                website_match = re.search(r"https?://[^\s]+", aria)
                if website_match:
                    business["website"] = website_match.group()
                    break

    return business


def extract_emails_from_website(page: Page, website: str) -> Set[str]:
    """Navega até o site coletado pra extrair e-mails — só depois de passar
    por assert_safe_url (bloqueio de SSRF, ver ssrf_guard.py)."""
    emails: Set[str] = set()
    try:
        assert_safe_url(website)
    except SsrfBlockedError as exc:
        logger.warning("Site bloqueado por SSRF, pulando extração: %s", exc)
        return emails

    new_page = page.context.new_page()
    try:
        new_page.goto(website, timeout=WEBSITE_LOAD_TIMEOUT, wait_until="domcontentloaded")
        time.sleep(2)
        emails.update(extract_emails_from_text(new_page.content()))

        contact_links = new_page.query_selector_all(
            'a[href*="contact"], a[href*="about"]'
        )
        for link in contact_links[:2]:
            try:
                href = link.get_attribute("href")
                if not href or href.startswith("javascript:") or href.startswith("mailto:"):
                    continue
                if not href.startswith("http"):
                    href = website.rstrip("/") + "/" + href.lstrip("/")
                assert_safe_url(href)  # o link pode apontar pra fora do site original
                new_page.goto(href, timeout=10_000, wait_until="domcontentloaded")
                time.sleep(1)
                emails.update(extract_emails_from_text(new_page.content()))
            except SsrfBlockedError as exc:
                logger.warning("Link de contato bloqueado por SSRF: %s", exc)
            except Exception as exc:  # noqa: BLE001
                logger.debug("Erro ao checar página de contato: %s", exc)
    except Exception as exc:  # noqa: BLE001
        logger.debug("Falha ao extrair e-mails de %s: %s", website, exc)
    finally:
        new_page.close()
    return emails


# ---------------------------------------------------------------------------
# Orquestração — chamada pelo worker.py
# ---------------------------------------------------------------------------


def scrape(
    page: Page,
    keyword: str,
    city: str,
    max_results: Optional[int],
    skip_emails: bool,
    timeout_seconds: int,
    on_business: Callable[[Dict], None],
    should_cancel: Callable[[], bool],
) -> int:
    """Coleta empresas do Google Maps para `{keyword}, {city}` (ex.:
    "pizzaria, Caxias do Sul - RS" — `city` já vem composto com o UF pelo
    backend quando a busca usa o seletor de Estado, ver claimScrapeJob em
    repository.ts), chamando `on_business(empresa)` para cada uma encontrada
    (o worker.py acumula em lote e envia pro backend). Levanta
    ScrapeCancelled se `should_cancel()` virar True entre uma empresa e
    outra. Retorna o total processado.

    `page` já vem de um browser/context abertos pelo chamador (worker.py) —
    esta função não gerencia o ciclo de vida do Playwright, só a navegação.
    """
    query = f"{keyword}, {city}"
    start_time = time.time()

    logger.info("Carregando Google Maps para: %s", query)
    page.goto("https://www.google.com/maps", timeout=60_000, wait_until="domcontentloaded")

    if not wait_for_selector(page, SEARCH_BOX_SELECTORS, 30_000):
        raise RuntimeError("Caixa de busca do Google Maps não apareceu.")
    time.sleep(2)

    search_box = get_selector(page, SEARCH_BOX_SELECTORS)
    if not search_box:
        raise RuntimeError("Não foi possível localizar a caixa de busca.")
    search_box.click()
    time.sleep(0.5)
    page.keyboard.press("Control+A")
    time.sleep(0.2)
    search_box.fill(query)
    time.sleep(1.5)
    page.keyboard.press("Enter")

    time.sleep(3)
    if not wait_for_selector(page, RESULTS_PANEL_SELECTORS, 20_000):
        if not wait_for_selector(page, [BUSINESS_CARD_SELECTOR], 10_000):
            raise RuntimeError("Nenhum resultado encontrado para esta busca.")

    results_panel = get_selector(page, RESULTS_PANEL_SELECTORS)
    if not results_panel:
        first_card = page.query_selector(BUSINESS_CARD_SELECTOR)
        if first_card:
            results_panel = page.evaluate(
                '(card) => card.closest(\'div[role="feed"]\') || card.closest(\'div[role="list"]\')',
                first_card,
            )
    time.sleep(2)

    scroll_count = scroll_results_panel(page, results_panel, timeout_seconds, start_time)
    logger.info("Scroll concluído (%s scrolls)", scroll_count)
    time.sleep(2)

    all_cards = page.query_selector_all(BUSINESS_CARD_SELECTOR)
    business_hrefs: List[str] = []
    for card in all_cards:
        try:
            href = card.get_attribute("href")
            if href:
                business_hrefs.append(href)
        except Exception:  # noqa: BLE001
            continue

    if max_results:
        business_hrefs = business_hrefs[:max_results]

    logger.info("Total de empresas encontradas: %s", len(business_hrefs))

    processed = 0
    for index, href in enumerate(business_hrefs):
        if time.time() - start_time > timeout_seconds:
            logger.warning("Timeout global atingido, encerrando coleta.")
            break
        if should_cancel():
            raise ScrapeCancelled()

        try:
            time.sleep(DELAY_BETWEEN_BUSINESS)
            page.goto(href, timeout=BUSINESS_LOAD_TIMEOUT)
            if not wait_for_selector(page, BUSINESS_NAME_SELECTORS, BUSINESS_LOAD_TIMEOUT):
                logger.warning("Detalhes não carregaram para o item %s, pulando.", index + 1)
                continue
            time.sleep(1.5)

            business = extract_business_data(page)
            if not business:
                continue

            emails: Set[str] = set()
            website = business.get("website")
            if not skip_emails and website and not should_skip_email_extraction(website):
                emails = extract_emails_from_website(page, website)
                time.sleep(DELAY_AFTER_EMAIL_EXTRACTION)

            empresa = {
                "externalId": extract_feature_id(href),
                "name": business["name"],
                "address": business.get("address"),
                "phone": normalize_phone(business.get("phone")),
                "website": website,
                "email": sorted(emails)[0] if emails else None,
                "emails": sorted(emails) if emails else [],
            }
            on_business(empresa)
            processed += 1
            logger.info("[%s/%s] %s", index + 1, len(business_hrefs), business["name"])
        except ScrapeCancelled:
            raise
        except Exception as exc:  # noqa: BLE001
            logger.error("Falha no item %s: %s", index + 1, exc)
            continue

    logger.info("Coleta concluída — %s empresa(s) processada(s).", processed)
    return processed
