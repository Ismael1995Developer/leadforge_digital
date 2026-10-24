"""
Testes do bloqueio de SSRF — a peça de segurança mais crítica do worker.
Sem rede real: os casos de resolução DNS usam hostnames de IP literal ou
`localhost`, que a própria função resolve sem sair para a internet.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from ssrf_guard import assert_safe_url, is_safe_url, SsrfBlockedError  # noqa: E402


def test_blocks_localhost():
    assert not is_safe_url("http://localhost/")
    assert not is_safe_url("http://localhost:8080/admin")
    assert not is_safe_url("http://sub.localhost/")


def test_blocks_loopback_ip_literal():
    assert not is_safe_url("http://127.0.0.1/")
    assert not is_safe_url("http://127.0.0.1:5432/")
    assert not is_safe_url("http://[::1]/")


def test_blocks_private_ranges():
    assert not is_safe_url("http://10.0.0.5/")
    assert not is_safe_url("http://172.16.0.1/")
    assert not is_safe_url("http://192.168.1.1/")


def test_blocks_cloud_metadata_address():
    # 169.254.169.254 é link-local (169.254.0.0/16) — AWS/GCP/Azure/DO usam
    # essa faixa pro endpoint de metadados da instância.
    assert not is_safe_url("http://169.254.169.254/latest/meta-data/")


def test_blocks_non_http_schemes():
    assert not is_safe_url("ftp://exemplo.com/")
    assert not is_safe_url("file:///etc/passwd")
    assert not is_safe_url("javascript:alert(1)")
    assert not is_safe_url("chrome://settings")


def test_blocks_malformed_url():
    assert not is_safe_url("")
    assert not is_safe_url("nao-e-uma-url")
    assert not is_safe_url("http://")


def test_allows_public_ip_literal():
    assert is_safe_url("http://8.8.8.8/") is True


def test_assert_safe_url_raises_on_unsafe():
    try:
        assert_safe_url("http://127.0.0.1/")
    except SsrfBlockedError:
        pass
    else:
        raise AssertionError("Deveria ter levantado SsrfBlockedError")


def test_assert_safe_url_does_not_raise_on_safe():
    assert_safe_url("http://8.8.8.8/")
