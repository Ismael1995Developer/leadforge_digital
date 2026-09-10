"""Testes das funções puras de scraper.py — sem browser, sem rede."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from scraper import (  # noqa: E402
    extract_emails_from_text,
    extract_feature_id,
    normalize_phone,
    should_skip_email_extraction,
    validate_email,
)


def test_validate_email_accepts_normal_address():
    assert validate_email("contato@empresa.com.br") is True


def test_validate_email_rejects_placeholder_addresses():
    assert validate_email("test@empresa.com") is False
    assert validate_email("noreply@empresa.com") is False
    assert validate_email("no-reply@empresa.com") is False


def test_validate_email_rejects_image_like_matches():
    assert validate_email("logo@2x.png") is False


def test_validate_email_rejects_malformed():
    assert validate_email("nao-e-email") is False
    assert validate_email("@empresa.com") is False


def test_extract_emails_from_text_deduplicates_and_filters():
    text = "Fale conosco: contato@empresa.com ou vendas@empresa.com. Teste: test@empresa.com"
    emails = extract_emails_from_text(text)
    assert emails == {"contato@empresa.com", "vendas@empresa.com"}


def test_should_skip_email_extraction_for_social_domains():
    assert should_skip_email_extraction("https://www.facebook.com/empresa") is True
    assert should_skip_email_extraction("https://instagram.com/empresa") is True


def test_should_skip_email_extraction_for_regular_site():
    assert should_skip_email_extraction("https://www.empresa.com.br") is False


def test_should_skip_email_extraction_for_empty_url():
    # Callers só chamam isto quando `website` já é truthy (ver scraper.py,
    # `scrape()`) — vazio nunca chega aqui na prática; documentamos o
    # comportamento (não pula, `netloc` vazio não casa nenhum domínio da
    # lista) em vez de simular uma exceção que urlparse não levanta.
    assert should_skip_email_extraction("") is False


def test_extract_feature_id_prefers_place_fragment():
    href = "https://www.google.com/maps/place/X/@-8.05,-34.9,17z/data=!4m6!3m5!1s0x7ab1a1234567890:0xabcdef1234567890!8m2!3d-8.05!4d-34.9"
    assert extract_feature_id(href) == "0x7ab1a1234567890:0xabcdef1234567890"


def test_extract_feature_id_falls_back_to_full_url():
    href = "https://www.google.com/maps/place/X/@-8.05,-34.9,17z"
    assert extract_feature_id(href) == href


def test_normalize_phone_strips_formatting():
    assert normalize_phone("(81) 99999-1234") == "81999991234"


def test_normalize_phone_handles_missing():
    assert normalize_phone(None) is None
    assert normalize_phone("") is None
