"""Testes das funções puras de enriquecimento por site (scraper.py) — sem
browser, sem rede. HTML in, dado extraído out."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from scraper import (  # noqa: E402
    extract_cnpj,
    extract_jsonld_organization,
    extract_social_links,
    extract_whatsapp_link,
    is_valid_cnpj,
)

# CNPJ de teste válido (Serasa Experian, uso público conhecido) — dígito
# verificador confere pelo mesmo algoritmo de src/utils/documento.ts.
VALID_CNPJ = "11222333000181"


def test_is_valid_cnpj_accepts_known_valid_document():
    assert is_valid_cnpj(VALID_CNPJ) is True


def test_is_valid_cnpj_rejects_wrong_check_digit():
    assert is_valid_cnpj("11222333000199") is False


def test_is_valid_cnpj_rejects_wrong_length():
    assert is_valid_cnpj("1122233300018") is False


def test_is_valid_cnpj_rejects_repeated_digits():
    assert is_valid_cnpj("11111111111111") is False


def test_extract_cnpj_finds_formatted_valid_cnpj_in_text():
    text = "Empresa XYZ — CNPJ: 11.222.333/0001-81 — Todos os direitos reservados."
    assert extract_cnpj(text) == VALID_CNPJ


def test_extract_cnpj_ignores_invalid_looking_candidates():
    text = "Pedido #11.222.333/0001-99 confirmado."  # dígito verificador errado
    assert extract_cnpj(text) is None


def test_extract_cnpj_returns_none_when_absent():
    assert extract_cnpj("Nenhum documento nesta página.") is None


def test_extract_whatsapp_link_from_wa_me():
    html = '<a href="https://wa.me/5511987654321">Fale conosco</a>'
    assert extract_whatsapp_link(html) == "5511987654321"


def test_extract_whatsapp_link_from_api_whatsapp_com():
    html = '<a href="https://api.whatsapp.com/send?phone=5511987654321&text=oi">WhatsApp</a>'
    assert extract_whatsapp_link(html) == "5511987654321"


def test_extract_whatsapp_link_absent_returns_none():
    html = '<a href="https://example.com/contato">Contato</a>'
    assert extract_whatsapp_link(html) is None


def test_extract_social_links_finds_known_hosts():
    html = """
    <a href="https://instagram.com/empresa">IG</a>
    <a href="https://www.facebook.com/empresa">FB</a>
    <a href="https://linkedin.com/company/empresa">LI</a>
    <a href="https://youtube.com/@empresa">YT</a>
    """
    links = extract_social_links(html)
    assert links["instagram"] == "https://instagram.com/empresa"
    assert links["facebook"] == "https://www.facebook.com/empresa"
    assert links["linkedin"] == "https://linkedin.com/company/empresa"
    assert links["youtube"] == "https://youtube.com/@empresa"


def test_extract_social_links_first_match_wins():
    html = """
    <a href="https://instagram.com/empresa-oficial">Perfil oficial</a>
    <a href="https://instagram.com/empresa-outra">Outro link</a>
    """
    links = extract_social_links(html)
    assert links["instagram"] == "https://instagram.com/empresa-oficial"


def test_extract_social_links_ignores_relative_hrefs():
    html = '<a href="/instagram">Não é um link real</a>'
    assert extract_social_links(html) == {}


def test_extract_jsonld_organization_reads_localbusiness():
    html = """
    <script type="application/ld+json">
    {
      "@context": "https://schema.org",
      "@type": "LocalBusiness",
      "name": "Pizzaria do Zé",
      "legalName": "Ze Pizzas Ltda",
      "description": "A melhor pizza da cidade.",
      "telephone": "+55 11 4444-5555",
      "email": "contato@pizzariadoze.com.br",
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "Rua das Flores, 123",
        "addressLocality": "São Paulo",
        "addressRegion": "SP",
        "postalCode": "01234-000"
      },
      "sameAs": [
        "https://instagram.com/pizzariadoze",
        "https://facebook.com/pizzariadoze"
      ]
    }
    </script>
    """
    data = extract_jsonld_organization(html)
    assert data["tradeName"] == "Pizzaria do Zé"
    assert data["legalName"] == "Ze Pizzas Ltda"
    assert data["description"] == "A melhor pizza da cidade."
    assert data["phone"] == "+55 11 4444-5555"
    assert data["email"] == "contato@pizzariadoze.com.br"
    assert data["street"] == "Rua das Flores, 123"
    assert data["city"] == "São Paulo"
    assert data["state"] == "SP"
    assert data["zipCode"] == "01234-000"
    assert data["instagram"] == "https://instagram.com/pizzariadoze"
    assert data["facebook"] == "https://facebook.com/pizzariadoze"


def test_extract_jsonld_organization_reads_graph_wrapped_organization():
    html = """
    <script type="application/ld+json">
    {
      "@context": "https://schema.org",
      "@graph": [
        {"@type": "WebSite", "name": "Site institucional"},
        {"@type": "Organization", "name": "Empresa ABC", "email": "ola@abc.com"}
      ]
    }
    </script>
    """
    data = extract_jsonld_organization(html)
    assert data["tradeName"] == "Empresa ABC"
    assert data["email"] == "ola@abc.com"


def test_extract_jsonld_organization_ignores_unrelated_types():
    html = """
    <script type="application/ld+json">
    {"@type": "BreadcrumbList", "name": "Não deveria aparecer"}
    </script>
    """
    assert extract_jsonld_organization(html) == {}


def test_extract_jsonld_organization_ignores_malformed_json():
    html = '<script type="application/ld+json">{ isso não é json }</script>'
    assert extract_jsonld_organization(html) == {}


def test_extract_jsonld_organization_returns_empty_dict_when_absent():
    assert extract_jsonld_organization("<html><body>Sem JSON-LD aqui.</body></html>") == {}
