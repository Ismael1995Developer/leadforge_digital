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
                isinstance(t, str) and t.strip().lower() in ORG_TYPES
                for t in type_list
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
    `ProspectEvent.payload.sources`)."""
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
        new_page.goto(website, timeout=WEBSITE_LOAD_TIMEOUT, wait_until="domcontentloaded")
        time.sleep(2)
        html_pages = [new_page.content()]

        visited_hrefs: Set[str] = set()
        contact_links = new_page.query_selector_all(CONTACT_LINK_SELECTOR)
        for link in contact_links[:2]:
            try:
                href = link.get_attribute("href")
                if not href or href.startswith("javascript:") or href.startswith("mailto:"):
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
) -> int:
    """Coleta empresas do Google Maps para `{keyword}, {city}` (ex.:
    "pizzaria, Caxias do Sul - RS" — `city` já vem composto com o UF pelo
    backend quando a busca usa o seletor de Estado, ver claimScrapeJob em
    repository.ts), chamando `on_business(empresa)` para cada uma encontrada
    (o worker.py acumula em lote e envia pro backend). Levanta
    ScrapeCancelled se `should_cancel()` virar True entre uma empresa e
    outra. Retorna o total processado.

    `enrich=True` ativa a Fase B opcional: a mesma visita ao site (que já
    acontece quando `skip_emails=False`) também extrai JSON-LD, redes
    sociais, WhatsApp confirmado e CNPJ — ver `visit_website`.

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

            visited: Dict = {"emails": set()}
            website = business.get("website")
            # Mesma checagem de sempre (não é um perfil social/agregador) —
            # agora também guarda o enriquecimento, não só o e-mail: um link
            # de "website" que na verdade aponta pro Instagram não é a
            # própria página da empresa em nenhum dos dois sentidos.
            if website and not should_skip_email_extraction(website):
                visited = visit_website(
                    page,
                    website,
                    want_emails=not skip_emails,
                    want_enrichment=enrich,
                )
                time.sleep(DELAY_AFTER_EMAIL_EXTRACTION)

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
            }
            # Proveniência: campos de origem fixa (sempre veio do Maps,
            # nunca do site) primeiro. `email`/`phone` são resolvidos abaixo
            # (o Maps pode ter dado o telefone; e-mail nunca vem do Maps).
            visited_sources: Dict[str, str] = visited.get("_sources", {})
            sources: Dict[str, str] = {}
            for field in ("name", "address", "mapsUrl", "website"):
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
                empresa["street"] = visited.get("street")
                empresa["city"] = visited.get("city")
                empresa["state"] = visited.get("state")
                empresa["zipCode"] = visited.get("zipCode")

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
                    if empresa.get(field):
                        sources[field] = visited_sources.get(field, "WEBSITE")

            empresa["sources"] = sources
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
