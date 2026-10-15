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
- Toda navegação a um site de terceiro (extração de e-mail/enriquecimento)
  passa por `ssrf_guard.assert_safe_url()` antes do `page.goto()` — o
  original não tinha essa checagem.
- Progresso e cancelamento são reportados por callback (`on_business`,
  `should_cancel`), não por checkpoint em disco nem variável global do Flask.
- `externalId` de cada empresa é derivado da própria URL do Google Maps (o
  feature id embutido nela, ex. `!1s0x...`, ou a URL inteira como
  fallback) — este scraper não usa a Places API, então não há um place_id
  oficial da Google disponível.
- Enriquecimento por site (Fase B, opcional — flag `enrich` do job): a MESMA
  visita ao site que já existia pra extração de e-mail agora também extrai,
  puramente por código (regex/JSON parse — sem IA, ver seção 13 do plano),
  JSON-LD Organization/LocalBusiness, links de rede social, link wa.me/
  api.whatsapp.com (única forma de confirmar WhatsApp de verdade — nunca o
  telefone comum) e CNPJ em texto (com validação de dígito verificador, pra
  nunca gravar um "parece CNPJ" errado como identidade da empresa). Nenhuma
  página extra é visitada só por causa do enriquecimento — continua sendo
  no máximo home + 2 páginas de contato/sobre, o mesmo limite de sempre.
"""

from __future__ import annotations

import json
import logging
import re
import time
from collections import deque
from dataclasses import asdict, dataclass
from typing import Callable, Deque, Dict, List, Optional, Set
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

# "Sites" que não são da empresa: rede social, link na bio, WhatsApp, perfil
# do Google, encurtador, agregador. Visitar um deles custa até 15 s + 2
# páginas de contato e não traz e-mail da empresa. Espelha `SHARED_HOSTS` de
# src/lib/prospect/scrape/company-identity.ts (lá: o host não identifica a
# empresa). Casa o host e qualquer subdomínio — nunca por trecho de texto.
SKIP_EMAIL_DOMAINS = {
    # Redes sociais e mensageiros
    "facebook.com",
    "fb.com",
    "fb.me",
    "m.me",
    "instagram.com",
    "twitter.com",
    "x.com",
    "youtube.com",
    "youtu.be",
    "tiktok.com",
    "linkedin.com",
    "lnkd.in",
    "pinterest.com",
    "threads.net",
    "kwai.com",
    "whatsapp.com",
    "wa.me",
    "wa.link",
    "t.me",
    "telegram.me",
    # Link na bio
    "linktr.ee",
    "beacons.ai",
    "bio.link",
    "taplink.cc",
    "lnk.bio",
    "msha.ke",
    "solo.to",
    "about.me",
    # Google (perfil da empresa, Sites, Maps) e encurtadores
    "google.com",
    "google.com.br",
    "g.page",
    "g.co",
    "goo.gl",
    "bit.ly",
    "tinyurl.com",
    "cutt.ly",
    "abre.ai",
    "encurtador.com.br",
    "rebrand.ly",
    "is.gd",
    # Agregadores com perfil por caminho
    "ifood.com.br",
    "anota.ai",
    "doctoralia.com.br",
    "booksy.com",
    "trinks.com",
    "jusbrasil.com.br",
    "mercadolivre.com.br",
    "shopee.com.br",
    "olx.com.br",
    "yelp.com",
    "tripadvisor.com",
    "tripadvisor.com.br",
    "booking.com",
    "airbnb.com.br",
}

DELAY_BETWEEN_BUSINESS = 2.5
DELAY_BETWEEN_SCROLL = 2

MAX_SCROLL_CYCLES = 100
MAX_STALLED_SCROLL_CYCLES = 5

FEATURE_ID_PATTERN = re.compile(r"!1s(0x[0-9a-fA-F]+:0x[0-9a-fA-F]+)")
EMAIL_PATTERN = re.compile(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}")
COORDINATES_PATTERN = re.compile(r"/@(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)")
REVIEW_COUNT_PATTERN = re.compile(
    r"([\d.,]+)\s*(?:reviews?|avalia(?:ç|c)(?:ões|oes))", re.IGNORECASE
)
RATING_PATTERN = re.compile(
    r"(?:rated|classificado|avalia(?:ç|c)(?:ão|ao))?\s*([0-5](?:[.,]\d)?)",
    re.IGNORECASE,
)
CEP_PATTERN = re.compile(r"\b(\d{5})-?(\d{3})\b")
BRAZIL_ADDRESS_PATTERN = re.compile(
    r"^(?P<street>[^,]+),\s*(?P<number>\d+[A-Za-z]?|s/?n)"
    r"(?:\s*[-–—]\s*(?P<neighborhood>[^,]+))?,\s*"
    r"(?P<city>[^,]+?)\s*[-–—]\s*(?P<state>[A-Za-z]{2})"
    r"(?:,\s*(?P<zip>\d{5}-?\d{3}))?$",
    re.IGNORECASE,
)

TERMINATION_REASONS = {
    "TARGET_REACHED",
    "END_OF_RESULTS",
    "TIMEOUT",
    "CANCELLED",
    "NO_RESULTS",
    "ATTEMPT_LIMIT",
}


@dataclass
class ScrapeMetrics:
    requested: int
    discoveredCount: int = 0
    processedCount: int = 0
    validCount: int = 0
    skippedCount: int = 0
    failedCount: int = 0
    duplicateCount: int = 0
    terminationReason: str = "END_OF_RESULTS"
    elapsedSeconds: float = 0.0

    def to_payload(self) -> Dict:
        payload = asdict(self)
        payload["elapsedSeconds"] = round(self.elapsedSeconds, 2)
        return payload


class ScrapeCancelled(Exception):
    """Levantada quando should_cancel() retorna True entre empresas."""

    def __init__(self, metrics: ScrapeMetrics):
        super().__init__("Coleta cancelada pelo usuário.")
        self.metrics = metrics


class CandidateSkipped(Exception):
    """Candidato sem dados mínimos; não é falha transitória do browser."""


class ScrapeAborted(Exception):
    """O job deixou de ser deste worker (o reaper expirou ou outro worker o
    reivindicou — backend respondeu 404/409). A coleta para na hora e não
    reporta nada: o job já não está mais em nome dele."""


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
    """True quando o "site" é de um host compartilhado (SKIP_EMAIL_DOMAINS):
    o host ou um subdomínio dele — `fox.com.br` não casa com `x.com`."""
    try:
        host = (urlparse(website).hostname or "").lower()
    except ValueError:
        return True
    host = host.removeprefix("www.")
    return any(host == d or host.endswith(f".{d}") for d in SKIP_EMAIL_DOMAINS)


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


def parse_localized_number(value: Optional[str]) -> Optional[float]:
    if not value:
        return None
    normalized = value.strip().replace(" ", "")
    if not normalized:
        return None
    if "," in normalized and "." in normalized:
        if normalized.rfind(",") > normalized.rfind("."):
            normalized = normalized.replace(".", "").replace(",", ".")
        else:
            normalized = normalized.replace(",", "")
    elif "," in normalized:
        tail = normalized.rsplit(",", 1)[-1]
        normalized = normalized.replace(",", "." if len(tail) <= 2 else "")
    elif normalized.count(".") == 1 and len(normalized.rsplit(".", 1)[-1]) == 3:
        normalized = normalized.replace(".", "")
    try:
        return float(normalized)
    except ValueError:
        return None


def parse_rating(value: Optional[str]) -> Optional[float]:
    if not value:
        return None
    match = RATING_PATTERN.search(value)
    rating = parse_localized_number(match.group(1)) if match else None
    return rating if rating is not None and 0 <= rating <= 5 else None


def parse_review_count(value: Optional[str]) -> Optional[int]:
    if not value:
        return None
    match = REVIEW_COUNT_PATTERN.search(value)
    parsed = parse_localized_number(match.group(1)) if match else None
    return int(parsed) if parsed is not None and parsed >= 0 else None


def extract_coordinates_from_url(url: str) -> tuple[Optional[float], Optional[float]]:
    match = COORDINATES_PATTERN.search(url)
    if not match:
        return None, None
    latitude, longitude = float(match.group(1)), float(match.group(2))
    if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
        return None, None
    return latitude, longitude


def parse_brazilian_address(address: Optional[str]) -> Dict[str, str]:
    """Estrutura apenas o formato brasileiro completo e inequívoco.

    Endereços parciais continuam somente em `address`, sem inferências.
    """
    if not address:
        return {}
    cleaned = re.sub(
        r"^Address:\s*|^Endereço:\s*", "", address.strip(), flags=re.IGNORECASE
    )
    match = BRAZIL_ADDRESS_PATTERN.match(cleaned)
    if not match:
        return {}
    result = {
        "street": match.group("street").strip(),
        "number": match.group("number").strip(),
        "city": match.group("city").strip(),
        "state": match.group("state").upper(),
    }
    if match.group("neighborhood"):
        result["neighborhood"] = match.group("neighborhood").strip()
    if match.group("zip"):
        zip_match = CEP_PATTERN.search(match.group("zip"))
        if zip_match:
            result["zipCode"] = f"{zip_match.group(1)}-{zip_match.group(2)}"
    return result


# ---------------------------------------------------------------------------
# Enriquecimento por site — funções puras (HTML in, dado extraído out),
# testáveis sem browser (ver tests/test_enrichment.py). Só rodam quando o
# job pede enriquecimento (`enrich=True`) — nunca IA, sempre código.
# ---------------------------------------------------------------------------

HREF_PATTERN = re.compile(r'href=["\']([^"\']+)["\']', re.IGNORECASE)

# Ordem importa pouco aqui (primeiro link de cada tipo vence); host como
# substring é suficiente porque HREF_PATTERN já garante que é uma URL.
SOCIAL_HOST_FIELDS = {
    "instagram.com": "instagram",
    "facebook.com": "facebook",
    "linkedin.com": "linkedin",
    "youtube.com": "youtube",
    "youtu.be": "youtube",
}

CNPJ_CANDIDATE_PATTERN = re.compile(r"\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}")

JSONLD_SCRIPT_PATTERN = re.compile(
    r'<script[^>]*type=["\']application/ld\+json["\'][^>]*>(.*?)</script>',
    re.IGNORECASE | re.DOTALL,
)

ORG_TYPES = {"organization", "localbusiness", "corporation"}


def is_valid_cnpj(digits: str) -> bool:
    """Mesmo algoritmo de dígito verificador usado em
    src/utils/documento.ts (isValidCnpj) — reimplementado aqui porque o
    worker Python não compartilha dependências com o Next.js; é um
    algoritmo público padrão, não lógica de negócio proprietária a manter
    em dois lugares. CNPJ é chave de dedup no backend — um valor "parece
    CNPJ" (14 dígitos) mas com DV errado nunca deve virar identidade."""
    if len(digits) != 14 or len(set(digits)) == 1:
        return False

    def check_digit(length: int) -> int:
        weights = (
            [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
            if length == 12
            else [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        )
        total = sum(int(digits[i]) * weights[i] for i in range(length))
        remainder = total % 11
        return 0 if remainder < 2 else 11 - remainder

    return check_digit(12) == int(digits[12]) and check_digit(13) == int(digits[13])


def extract_cnpj(text: str) -> Optional[str]:
    """Primeiro CNPJ com dígito verificador válido no texto — nunca aceita
    só por "parecer" 14 dígitos formatados como CNPJ."""
    for match in CNPJ_CANDIDATE_PATTERN.findall(text):
        digits = re.sub(r"\D", "", match)
        if is_valid_cnpj(digits):
            return digits
    return None


def extract_whatsapp_link(html: str) -> Optional[str]:
    """Só retorna um número quando um link wa.me/api.whatsapp.com foi
    encontrado — a única fonte que este worker trata como WhatsApp
    CONFIRMADO (nunca o telefone comum extraído do Maps)."""
    for href in HREF_PATTERN.findall(html):
        low = href.lower()
        if "wa.me/" in low:
            digits = re.sub(r"\D", "", href.split("wa.me/", 1)[-1])
            if digits:
                return digits
        elif "api.whatsapp.com" in low:
            match = re.search(r"phone=(\d+)", href)
            if match:
                return match.group(1)
    return None


def extract_social_links(html: str) -> Dict[str, str]:
    """Varre hrefs por hostname conhecido (Instagram/Facebook/LinkedIn/
    YouTube) — primeiro link de cada tipo vence, nunca sobrescreve."""
    found: Dict[str, str] = {}
    for href in HREF_PATTERN.findall(html):
        low = href.lower()
        if not low.startswith("http"):
            continue
        for host, field in SOCIAL_HOST_FIELDS.items():
            if field in found:
                continue
            if host in low:
                found[field] = href
    return found


def extract_jsonld_organization(html: str) -> Dict[str, Optional[str]]:
    """Lê blocos <script type="application/ld+json">, procura um item
    Organization/LocalBusiness/Corporation (direto ou dentro de @graph) e
    extrai os campos que o schema.org padroniza. Preferido a qualquer
    heurística de texto livre — é dado estruturado que o próprio site
    publicou, não uma suposição nossa."""
    result: Dict[str, Optional[str]] = {}
    for block in JSONLD_SCRIPT_PATTERN.findall(html):
        try:
            data = json.loads(block.strip())
        except (json.JSONDecodeError, ValueError):
            continue

        items = list(data) if isinstance(data, list) else [data]
        for item in list(items):
            if isinstance(item, dict) and isinstance(item.get("@graph"), list):
                items.extend(g for g in item["@graph"] if isinstance(g, dict))

        for item in items:
            if not isinstance(item, dict):
                continue
            raw_types = item.get("@type")
            type_list = raw_types if isinstance(raw_types, list) else [raw_types]
            if not any(
                isinstance(t, str) and t.strip().lower() in ORG_TYPES for t in type_list
            ):
                continue

            if item.get("legalName") and not result.get("legalName"):
                result["legalName"] = str(item["legalName"]).strip()
            if item.get("name") and not result.get("tradeName"):
                result["tradeName"] = str(item["name"]).strip()
            if item.get("description") and not result.get("description"):
                result["description"] = str(item["description"]).strip()[:2000]
            if item.get("telephone") and not result.get("phone"):
                result["phone"] = str(item["telephone"]).strip()
            if item.get("email") and not result.get("email"):
                result["email"] = str(item["email"]).strip()

            address = item.get("address")
            if isinstance(address, dict):
                if address.get("streetAddress") and not result.get("street"):
                    result["street"] = str(address["streetAddress"]).strip()
                if address.get("addressLocality") and not result.get("city"):
                    result["city"] = str(address["addressLocality"]).strip()
                if address.get("addressRegion") and not result.get("state"):
                    result["state"] = str(address["addressRegion"]).strip()
                if address.get("postalCode") and not result.get("zipCode"):
                    result["zipCode"] = str(address["postalCode"]).strip()

            same_as = item.get("sameAs")
            if isinstance(same_as, list):
                for url in same_as:
                    if not isinstance(url, str):
                        continue
                    low = url.lower()
                    for host, field in SOCIAL_HOST_FIELDS.items():
                        if host in low and field not in result:
                            result[field] = url
    return result


# ---------------------------------------------------------------------------
# Interação com a página (requer browser) — seletores com fallback
# ---------------------------------------------------------------------------


def wait_for_selector(page: Page, selectors: List[str], timeout: int) -> bool:
    """Espera QUALQUER um dos seletores ficar visível, numa espera só.

    Antes esperava um de cada vez, cada um com o timeout inteiro: se o Google
    trocasse a classe do primeiro, cada ficha perdia 10 s (20 s com dois
    seletores mortos) antes de tentar o seguinte. A ordem de preferência
    continua valendo onde importa — em `get_selector`, que escolhe o elemento.
    """
    try:
        page.wait_for_selector(", ".join(selectors), timeout=timeout, state="visible")
        return True
    except Exception:  # noqa: BLE001 — nenhum apareceu no prazo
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


def scroll_results_panel(page: Page, results_panel) -> bool:
    """Executa um único scroll; o loop bounded fica em `collect_until_target`.

    O retorno indica mudança de altura, mas a decisão de progresso também usa
    URLs novas. Assim, altura estável por um ciclo não encerra a busca.
    """
    if not results_panel:
        return False
    try:
        before = page.evaluate("(panel) => panel.scrollHeight", results_panel)
        page.evaluate("(panel) => panel.scrollTo(0, panel.scrollHeight)", results_panel)
        time.sleep(DELAY_BETWEEN_SCROLL)
        after = page.evaluate("(panel) => panel.scrollHeight", results_panel)
        return after != before
    except Exception as exc:  # noqa: BLE001
        logger.debug("Erro no scroll: %s", exc)
        return False


def discover_business_hrefs(page: Page) -> List[str]:
    hrefs: List[str] = []
    for card in page.query_selector_all(BUSINESS_CARD_SELECTOR):
        try:
            href = card.get_attribute("href")
            if href:
                hrefs.append(href)
        except Exception:  # noqa: BLE001
            continue
    return hrefs


def has_end_of_results(page: Page) -> bool:
    markers = (
        "You've reached the end of the list.",
        "You've reached the end of the list",
        "Você chegou ao final da lista.",
        "Você chegou ao final da lista",
    )
    for marker in markers:
        try:
            if page.get_by_text(marker, exact=False).count() > 0:
                return True
        except Exception:  # noqa: BLE001
            continue
    return False


def first_text_or_label(page: Page, selectors: tuple[str, ...]) -> Optional[str]:
    for selector in selectors:
        try:
            element = page.query_selector(selector)
            if not element:
                continue
            value = element.get_attribute("aria-label") or element.inner_text()
            if value and value.strip():
                return value.strip()
        except Exception:  # noqa: BLE001
            continue
    return None


def extract_business_data(page: Page, maps_url: Optional[str] = None) -> Optional[Dict]:
    business: Dict = {
        "name": None,
        "address": None,
        "phone": None,
        "website": None,
        "category": None,
        "rating": None,
        "reviewCount": None,
        "openingHours": None,
        "latitude": None,
        "longitude": None,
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
                item_id = (btn.get_attribute("data-item-id") or "").lower()
                if not aria:
                    continue
                aria_lower = aria.lower()
                if (
                    item_id == "address"
                    or "address:" in aria_lower
                    or "endereço:" in aria_lower
                    or "located at" in aria_lower
                ):
                    business["address"] = aria.split(":", 1)[-1].strip()
                elif (
                    item_id.startswith("phone")
                    or "phone:" in aria_lower
                    or "telefone:" in aria_lower
                    or "call" in aria_lower
                    or "ligar" in aria_lower
                ):
                    phone_match = re.search(r"[\d\s\-\(\)\+]+", aria)
                    if phone_match:
                        business["phone"] = phone_match.group().strip()
                elif (
                    "authority" in item_id
                    or "website:" in aria_lower
                    or "site:" in aria_lower
                    or aria.startswith("http")
                ):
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

    business["category"] = first_text_or_label(
        page,
        (
            'button[jsaction*="pane.rating.category"]',
            "button.DkEaL",
            "div.DkEaL",
        ),
    )
    rating_text = first_text_or_label(
        page,
        (
            'div.F7nice span[aria-hidden="true"]',
            "span.ceNzKf[aria-label]",
            "div.fontDisplayLarge",
        ),
    )
    review_text = first_text_or_label(
        page,
        (
            'button[jsaction*="pane.reviewChart.moreReviews"]',
            'div.F7nice span[aria-label*="review"]',
            'div.F7nice span[aria-label*="avalia"]',
        ),
    )
    business["rating"] = parse_rating(rating_text)
    business["reviewCount"] = parse_review_count(review_text)

    hours_text = first_text_or_label(
        page,
        (
            'button[data-item-id="oh"]',
            'div[aria-label*="hours"]',
            'div[aria-label*="Horário"]',
        ),
    )
    if hours_text:
        business["openingHours"] = {"summary": hours_text}

    resolved_maps_url = maps_url or page.url
    latitude, longitude = extract_coordinates_from_url(resolved_maps_url)
    business["latitude"] = latitude
    business["longitude"] = longitude
    business.update(parse_brazilian_address(business["address"]))

    return business


CONTACT_LINK_SELECTOR = (
    'a[href*="contact"], a[href*="about"], a[href*="contato"], '
    'a[href*="sobre"], a[href*="quem-somos"]'
)


def visit_website(
    page: Page,
    website: str,
    want_emails: bool,
    want_enrichment: bool,
) -> Dict:
    """Uma ÚNICA visita ao site (home + até 2 páginas de contato/sobre) —
    reaproveitada tanto pra extração de e-mail quanto pro enriquecimento
    (Fase B), nunca navega duas vezes pro mesmo site nem visita mais
    páginas por causa do enriquecimento. Cada página passa por
    `assert_safe_url` antes do `goto` (SSRF guard, ver ssrf_guard.py).

    `result["_sources"]` registra, por campo, de onde o valor veio
    (WEBSITE = achado por regex/scan de link comum; JSON_LD = só achado
    dentro de um bloco Organization/LocalBusiness/sameAs, nunca sobrescreve
    um valor já achado por WEBSITE — mesma prioridade que o valor em si já
    respeitava) — usado pra proveniência (ver scrape/repository.ts,
    `ProspectEvent.payload.sources`). `result["_checked"]` registra os campos
    realmente inspecionados mesmo quando nada foi encontrado; ele só é criado
    depois que a página inicial carregou com sucesso."""
    result: Dict = {"emails": set(), "_sources": {}}
    if not want_emails and not want_enrichment:
        return result

    try:
        assert_safe_url(website)
    except SsrfBlockedError as exc:
        logger.warning("Site bloqueado por SSRF, pulando: %s", exc)
        return result

    new_page = page.context.new_page()
    try:
        new_page.goto(
            website, timeout=WEBSITE_LOAD_TIMEOUT, wait_until="domcontentloaded"
        )
        time.sleep(2)
        html_pages = [new_page.content()]
        checked: Dict[str, str] = {}
        if want_emails:
            checked["email"] = "WEBSITE"
        if want_enrichment:
            checked.update(
                {
                    "instagram": "WEBSITE",
                    "facebook": "WEBSITE",
                    "linkedin": "WEBSITE",
                    "whatsapp": "WEBSITE",
                }
            )
        result["_checked"] = checked

        visited_hrefs: Set[str] = set()
        contact_links = new_page.query_selector_all(CONTACT_LINK_SELECTOR)
        for link in contact_links[:2]:
            try:
                href = link.get_attribute("href")
                if (
                    not href
                    or href.startswith("javascript:")
                    or href.startswith("mailto:")
                ):
                    continue
                if not href.startswith("http"):
                    href = website.rstrip("/") + "/" + href.lstrip("/")
                if href in visited_hrefs:
                    continue
                visited_hrefs.add(href)
                assert_safe_url(href)  # o link pode apontar pra fora do site original
                new_page.goto(href, timeout=10_000, wait_until="domcontentloaded")
                time.sleep(1)
                html_pages.append(new_page.content())
            except SsrfBlockedError as exc:
                logger.warning("Link de contato bloqueado por SSRF: %s", exc)
            except Exception as exc:  # noqa: BLE001
                logger.debug("Erro ao checar página adicional: %s", exc)

        if want_emails:
            emails: Set[str] = set()
            for html in html_pages:
                emails.update(extract_emails_from_text(html))
            result["emails"] = emails
            if emails:
                result["_sources"]["email"] = "WEBSITE"

        if want_enrichment:
            combined_html = "\n".join(html_pages)

            whatsapp = extract_whatsapp_link(combined_html)
            if whatsapp:
                result["whatsapp"] = whatsapp
                result["_sources"]["whatsapp"] = "WEBSITE"

            cnpj = extract_cnpj(combined_html)
            if cnpj:
                result["cnpj"] = cnpj
                result["_sources"]["cnpj"] = "WEBSITE"

            for field, value in extract_social_links(combined_html).items():
                result[field] = value
                result["_sources"][field] = "WEBSITE"

            for key, value in extract_jsonld_organization(combined_html).items():
                if key not in result:  # mesma prioridade do setdefault original
                    result[key] = value
                    result["_sources"][key] = "JSON_LD"
    except Exception as exc:  # noqa: BLE001
        logger.debug("Falha ao visitar %s: %s", website, exc)
    finally:
        new_page.close()
    return result


# ---------------------------------------------------------------------------
# Orquestração — chamada pelo worker.py
# ---------------------------------------------------------------------------


def collect_until_target(
    *,
    max_results: int,
    timeout_seconds: int,
    discover_candidates: Callable[[], List[str]],
    process_candidate: Callable[[str], Optional[Dict]],
    scroll_once: Callable[[], bool],
    reached_end: Callable[[], bool],
    on_business: Callable[[Dict], Optional[bool]],
    should_cancel: Callable[[], bool],
    max_scroll_cycles: int = MAX_SCROLL_CYCLES,
    max_stalled_cycles: int = MAX_STALLED_SCROLL_CYCLES,
    max_attempts: Optional[int] = None,
    clock: Callable[[], float] = time.time,
    started_at: Optional[float] = None,
) -> ScrapeMetrics:
    """Descobre e processa candidatos até obter `max_results` válidos.

    URLs repetidas já vistas na mesma listagem não inflam `duplicateCount`;
    esse contador representa URLs novas que apontam para um externalId já
    visto. Todas as condições de parada são explícitas e bounded.
    """
    target = max(1, max_results)
    attempt_limit = max_attempts or max(50, target * 10)
    metrics = ScrapeMetrics(requested=target)
    pending: Deque[str] = deque()
    seen_urls: Set[str] = set()
    seen_external_ids: Set[str] = set()
    start_time = started_at if started_at is not None else clock()
    scroll_cycles = 0
    stalled_cycles = 0

    def finish(reason: str) -> ScrapeMetrics:
        if reason not in TERMINATION_REASONS:
            raise ValueError(f"Motivo de término inválido: {reason}")
        metrics.terminationReason = reason
        metrics.elapsedSeconds = max(0.0, clock() - start_time)
        return metrics

    while True:
        if clock() - start_time >= timeout_seconds:
            return finish("TIMEOUT")
        if should_cancel():
            raise ScrapeCancelled(finish("CANCELLED"))

        added = 0
        for href in discover_candidates():
            if not href or href in seen_urls:
                continue
            seen_urls.add(href)
            metrics.discoveredCount += 1
            external_id = extract_feature_id(href)
            if external_id in seen_external_ids:
                metrics.duplicateCount += 1
                continue
            seen_external_ids.add(external_id)
            pending.append(href)
            added += 1

        if added:
            stalled_cycles = 0
            logger.info(
                "Descoberta: %s URL(s) única(s), %s pendente(s).",
                metrics.discoveredCount,
                len(pending),
            )
        elif scroll_cycles > 0:
            stalled_cycles += 1

        while pending and metrics.validCount < target:
            if clock() - start_time >= timeout_seconds:
                return finish("TIMEOUT")
            if should_cancel():
                raise ScrapeCancelled(finish("CANCELLED"))
            if metrics.processedCount >= attempt_limit:
                return finish("ATTEMPT_LIMIT")

            href = pending.popleft()
            metrics.processedCount += 1
            try:
                business = process_candidate(href)
            except CandidateSkipped:
                metrics.skippedCount += 1
                continue
            except Exception as exc:  # noqa: BLE001 — falha de um card não encerra o job
                metrics.failedCount += 1
                logger.warning(
                    "Candidato %s falhou (%s/%s): %s",
                    metrics.processedCount,
                    metrics.failedCount,
                    attempt_limit,
                    exc,
                )
                continue

            if not business:
                metrics.skippedCount += 1
                continue
            # O backend é a autoridade final de identidade. Dois place ids
            # diferentes ainda podem representar a mesma empresa por domínio,
            # CNPJ, telefone ou e-mail. Repetições rejeitadas pelo callback não
            # consomem uma vaga de maxResults.
            try:
                accepted = on_business(business)
            except ScrapeAborted:
                raise
            except Exception as exc:  # noqa: BLE001 — uma empresa recusada (ou rede instável no envio) não encerra o job
                metrics.failedCount += 1
                logger.warning(
                    "Empresa %s não foi gravada pelo backend (%s/%s): %s",
                    metrics.processedCount,
                    metrics.failedCount,
                    attempt_limit,
                    exc,
                )
                continue
            if accepted is False:
                metrics.duplicateCount += 1
                continue
            metrics.validCount += 1
            logger.info(
                "Válida %s/%s — %s",
                metrics.validCount,
                target,
                business.get("name", "empresa sem nome no log"),
            )

        if metrics.validCount >= target:
            return finish("TARGET_REACHED")
        if metrics.processedCount >= attempt_limit:
            return finish("ATTEMPT_LIMIT")
        if reached_end():
            return finish("END_OF_RESULTS" if metrics.discoveredCount else "NO_RESULTS")
        if stalled_cycles >= max_stalled_cycles:
            return finish("END_OF_RESULTS" if metrics.discoveredCount else "NO_RESULTS")
        if scroll_cycles >= max_scroll_cycles:
            return finish("END_OF_RESULTS" if metrics.discoveredCount else "NO_RESULTS")

        scroll_once()
        scroll_cycles += 1


def scrape(
    page: Page,
    keyword: str,
    city: str,
    max_results: Optional[int],
    skip_emails: bool,
    enrich: bool,
    timeout_seconds: int,
    on_business: Callable[[Dict], None],
    should_cancel: Callable[[], bool],
) -> ScrapeMetrics:
    """Coleta empresas do Google Maps para `{keyword}, {city}` (ex.:
    "pizzaria, Caxias do Sul - RS" — `city` já vem composto com o UF pelo
    backend quando a busca usa o seletor de Estado, ver claimScrapeJob em
    repository.ts), chamando `on_business(empresa)` para cada uma encontrada
    (o worker.py acumula em lote e envia pro backend). Levanta
    ScrapeCancelled se `should_cancel()` virar True entre uma empresa e
    outra. Retorna métricas completas da execução.

    `enrich=True` ativa a Fase B opcional: a mesma visita ao site (que já
    acontece quando `skip_emails=False`) também extrai JSON-LD, redes
    sociais, WhatsApp confirmado e CNPJ — ver `visit_website`.

    `page` já vem de um browser/context abertos pelo chamador (worker.py) —
    esta função não gerencia o ciclo de vida do Playwright, só a navegação.
    """
    query = f"{keyword}, {city}"
    start_time = time.time()

    logger.info("Carregando Google Maps para: %s", query)
    page.goto(
        "https://www.google.com/maps", timeout=60_000, wait_until="domcontentloaded"
    )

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

    def locate_results_panel():
        panel = get_selector(page, RESULTS_PANEL_SELECTORS)
        if panel:
            return panel
        first_card = page.query_selector(BUSINESS_CARD_SELECTOR)
        if not first_card:
            return None
        return page.evaluate(
            "(card) => card.closest('div[role=\"feed\"]') || card.closest('div[role=\"list\"]')",
            first_card,
        )

    detail_page = page.context.new_page()

    def process_candidate(href: str) -> Dict:
        try:
            time.sleep(DELAY_BETWEEN_BUSINESS)
            detail_page.goto(
                href, timeout=BUSINESS_LOAD_TIMEOUT, wait_until="domcontentloaded"
            )
            if not wait_for_selector(
                detail_page, BUSINESS_NAME_SELECTORS, BUSINESS_LOAD_TIMEOUT
            ):
                raise RuntimeError("Detalhes do Maps não carregaram.")
            time.sleep(1.5)

            business = extract_business_data(detail_page, href)
            if not business:
                raise CandidateSkipped("Ficha sem nome válido.")

            visited: Dict = {"emails": set()}
            website = business.get("website")
            # Mesma checagem de sempre (não é um perfil social/agregador) —
            # agora também guarda o enriquecimento, não só o e-mail: um link
            # de "website" que na verdade aponta pro Instagram não é a
            # própria página da empresa em nenhum dos dois sentidos.
            if website and not should_skip_email_extraction(website):
                # Sem pausa fixa depois: o site visitado é de terceiro, não do
                # Google — o ritmo do Maps já é dado pelo DELAY_BETWEEN_BUSINESS
                # antes da próxima ficha.
                visited = visit_website(
                    detail_page,
                    website,
                    want_emails=not skip_emails,
                    want_enrichment=enrich,
                )

            emails: Set[str] = visited.get("emails", set())
            maps_phone = normalize_phone(business.get("phone"))
            maps_email = sorted(emails)[0] if emails else None

            empresa = {
                "externalId": extract_feature_id(href),
                "name": business["name"],
                "address": business.get("address"),
                "mapsUrl": href,
                "phone": maps_phone,
                "website": website,
                "email": maps_email,
                "emails": sorted(emails) if emails else [],
                "category": business.get("category"),
                "rating": business.get("rating"),
                "reviewCount": business.get("reviewCount"),
                "openingHours": business.get("openingHours"),
                "latitude": business.get("latitude"),
                "longitude": business.get("longitude"),
                "street": business.get("street"),
                "number": business.get("number"),
                "neighborhood": business.get("neighborhood"),
                "city": business.get("city"),
                "state": business.get("state"),
                "zipCode": business.get("zipCode"),
                # A ficha do Maps foi carregada e o campo de website foi
                # inspecionado, exista link ou não.
                "checked": {"website": "GOOGLE_MAPS"},
            }
            # Proveniência: campos de origem fixa (sempre veio do Maps,
            # nunca do site) primeiro. `email`/`phone` são resolvidos abaixo
            # (o Maps pode ter dado o telefone; e-mail nunca vem do Maps).
            visited_sources: Dict[str, str] = visited.get("_sources", {})
            sources: Dict[str, str] = {}
            for field in (
                "name",
                "address",
                "mapsUrl",
                "website",
                "category",
                "rating",
                "reviewCount",
                "openingHours",
                "latitude",
                "longitude",
                "street",
                "number",
                "neighborhood",
                "city",
                "state",
                "zipCode",
            ):
                if empresa.get(field):
                    sources[field] = "GOOGLE_MAPS"
            if maps_phone:
                sources["phone"] = "GOOGLE_MAPS"
            if maps_email:
                sources["email"] = visited_sources.get("email", "WEBSITE")

            if enrich:
                # Telefone/e-mail do site só preenchem se o Maps não deu
                # nada — o dado do Maps é considerado mais confiável (é a
                # ficha que o próprio dono da empresa mantém no Google).
                empresa["phone"] = maps_phone or normalize_phone(visited.get("phone"))
                empresa["email"] = maps_email or visited.get("email")
                empresa["whatsapp"] = normalize_phone(visited.get("whatsapp"))
                empresa["cnpj"] = visited.get("cnpj")
                empresa["instagram"] = visited.get("instagram")
                empresa["facebook"] = visited.get("facebook")
                empresa["linkedin"] = visited.get("linkedin")
                empresa["youtube"] = visited.get("youtube")
                empresa["legalName"] = visited.get("legalName")
                empresa["tradeName"] = visited.get("tradeName")
                empresa["description"] = visited.get("description")
                empresa["street"] = empresa.get("street") or visited.get("street")
                empresa["city"] = empresa.get("city") or visited.get("city")
                empresa["state"] = empresa.get("state") or visited.get("state")
                empresa["zipCode"] = empresa.get("zipCode") or visited.get("zipCode")

                if not maps_phone and empresa["phone"]:
                    sources["phone"] = visited_sources.get("phone", "WEBSITE")
                if not maps_email and empresa["email"]:
                    sources["email"] = visited_sources.get("email", "WEBSITE")
                for field in (
                    "whatsapp",
                    "cnpj",
                    "instagram",
                    "facebook",
                    "linkedin",
                    "youtube",
                    "legalName",
                    "tradeName",
                    "description",
                    "street",
                    "city",
                    "state",
                    "zipCode",
                ):
                    if empresa.get(field) and field not in sources:
                        sources[field] = visited_sources.get(field, "WEBSITE")

            empresa["checked"].update(visited.get("_checked", {}))

            empresa["sources"] = sources
            return empresa
        except CandidateSkipped:
            raise

    try:
        metrics = collect_until_target(
            max_results=max_results or 200,
            timeout_seconds=timeout_seconds,
            discover_candidates=lambda: discover_business_hrefs(page),
            process_candidate=process_candidate,
            scroll_once=lambda: scroll_results_panel(page, locate_results_panel()),
            reached_end=lambda: has_end_of_results(page),
            on_business=on_business,
            should_cancel=should_cancel,
            clock=time.time,
            started_at=start_time,
        )
    finally:
        detail_page.close()

    metrics.elapsedSeconds = max(metrics.elapsedSeconds, time.time() - start_time)
    logger.info(
        "Coleta encerrada: reason=%s discovered=%s processed=%s valid=%s "
        "skipped=%s failed=%s duplicates=%s elapsed=%.2fs",
        metrics.terminationReason,
        metrics.discoveredCount,
        metrics.processedCount,
        metrics.validCount,
        metrics.skippedCount,
        metrics.failedCount,
        metrics.duplicateCount,
        metrics.elapsedSeconds,
    )
    return metrics
