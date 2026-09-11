"""
Bloqueio de SSRF para a navegação a sites de terceiro (extração de e-mail e
enriquecimento opcional).

O scraper coleta um `website` de cada empresa listada no Google Maps e o
navegador (Playwright) NAVEGA de verdade até essa URL para ler o HTML em
busca de e-mails e, opcionalmente, dados de enriquecimento (ver scraper.py,
visit_website). Isso é uma
superfície de SSRF: nada impede, a priori, que o campo "site" de uma listagem
do Maps aponte para `http://169.254.169.254/...` (metadado de nuvem),
`http://localhost:PORTA/admin` ou um IP da rede interna do host que roda o
worker — e o Playwright, sendo um navegador de verdade, seguiria até lá.

Este módulo é chamado ANTES de todo `page.goto()` para uma URL vinda de dado
coletado (nunca para o próprio google.com/maps, que é hardcoded).

Limitação conhecida (documentada, não escondida): a checagem resolve o
hostname e valida os IPs ANTES da navegação; entre essa checagem e o
`page.goto()` real, um DNS malicioso poderia trocar a resposta (DNS
rebinding) e apontar pra um IP privado só no momento da conexão. Dada a
origem dos dados aqui (sites cadastrados no Google Maps, não input direto de
um atacante mirando este worker especificamente), essa checagem pré-conexão
é uma defesa proporcional ao risco — não uma garantia absoluta. Interceptar
cada requisição de rede via `page.route()` para validar o IP resolvido no
momento exato da conexão resolveria o TOCTOU, mas é bem mais invasivo (quebra
prefetch/redirect chains) e não foi pedido — fica registrado aqui como opção
futura, não implementado.
"""

from __future__ import annotations

import ipaddress
import socket
from urllib.parse import urlparse

ALLOWED_SCHEMES = {"http", "https"}

# Hosts que nunca resolvem para um IP roteável de verdade, mas que vale
# recusar explicitamente antes até de tentar o getaddrinfo.
BLOCKED_HOSTNAME_SUFFIXES = (".localhost",)
BLOCKED_HOSTNAMES = {"localhost"}


class SsrfBlockedError(Exception):
    """Levantada quando uma URL é recusada por apontar pra rede interna/local."""


def _is_unsafe_ip(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    # is_private cobre RFC1918 (10/8, 172.16/12, 192.168/16) e outras faixas
    # reservadas; is_link_local cobre 169.254.0.0/16 (INCLUI o metadado de
    # nuvem 169.254.169.254 — AWS/GCP/Azure/DigitalOcean todos usam essa
    # faixa) e fe80::/10 em IPv6; is_loopback cobre 127.0.0.0/8 e ::1;
    # is_reserved/is_multicast/is_unspecified fecham o resto do espaço não
    # roteável publicamente.
    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_reserved
        or ip.is_multicast
        or ip.is_unspecified
    )


def is_safe_url(url: str) -> bool:
    """True só se a URL é http(s), tem hostname, e TODOS os IPs pra que esse
    hostname resolve são públicos. Falha fechado: qualquer erro de parsing,
    resolução DNS ausente, ou IP inseguro entre os resolvidos -> False."""
    try:
        parsed = urlparse(url)
    except ValueError:
        return False

    if parsed.scheme.lower() not in ALLOWED_SCHEMES:
        return False

    hostname = (parsed.hostname or "").lower().strip(".")
    if not hostname:
        return False
    if hostname in BLOCKED_HOSTNAMES or hostname.endswith(
        BLOCKED_HOSTNAME_SUFFIXES
    ):
        return False

    # IP literal na própria URL (ex.: http://169.254.169.254/) — getaddrinfo
    # também cobriria isso, mas checar direto evita uma resolução DNS à toa.
    try:
        literal_ip = ipaddress.ip_address(hostname)
        return not _is_unsafe_ip(literal_ip)
    except ValueError:
        pass  # não é IP literal — segue para resolução DNS normal.

    try:
        addrinfo = socket.getaddrinfo(hostname, None)
    except socket.gaierror:
        return False

    resolved_ips = {info[4][0] for info in addrinfo}
    if not resolved_ips:
        return False

    for raw_ip in resolved_ips:
        try:
            ip = ipaddress.ip_address(raw_ip.split("%")[0])  # descarta zona IPv6
        except ValueError:
            return False
        if _is_unsafe_ip(ip):
            return False

    return True


def assert_safe_url(url: str) -> None:
    """Mesma checagem, lançando SsrfBlockedError — uso no fluxo principal do
    scraper, onde uma URL insegura deve interromper a navegação, não só
    retornar um booleano que poderia ser ignorado por engano."""
    if not is_safe_url(url):
        raise SsrfBlockedError(f"URL bloqueada por política de SSRF: {url!r}")
