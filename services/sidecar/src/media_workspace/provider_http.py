"""How a request to an AI provider is sent: to the provider's own address and
nowhere else. Every request with an API key goes through `ask_provider`. What
has none, such as the link to a finished picture, is for `urlopen`."""
from __future__ import annotations

import re
from email.message import Message
from http.client import HTTPResponse, responses
from io import BytesIO
from ipaddress import ip_address
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

_PORTS = {"http": 80, "https": 443}
# A host and a port. With a user or a backslash in it, who reads it decides which
# host it is.
_HOST = re.compile(r"[\w.:\[\]-]+", re.ASCII)


class SentElsewhereError(URLError):
    """The server passes requests on to another address, and the request ended
    there. Of that address only the scheme, host and port are kept (`address`):
    the rest of a link can hold a signature."""

    def __init__(self, link: str) -> None:
        scheme, host, port = _place(link)
        name = f"[{host}]" if ":" in host else host
        self.address = f"{scheme}://{name}" + ("" if port == _PORTS[scheme] else f":{port}")
        super().__init__(
            f"The server passes requests on to {self.address}. Nothing was sent there. "
            "If the service has moved there, update its address in Settings."
        )

    def __str__(self) -> str:
        return str(self.reason)


def _place(url: str) -> tuple[str, str, int]:
    """Scheme, host and port. ValueError where it is no web address."""
    parts = urlsplit(url)
    if parts.scheme not in _PORTS or not parts.hostname or not _HOST.fullmatch(parts.netloc):
        raise ValueError("no web address")
    return parts.scheme, parts.hostname, parts.port or _PORTS[parts.scheme]


def _is_same_server(url: str, link: str) -> bool:
    """Also where an http address leads to https on the same host, at any port."""
    old, new = _place(url), _place(link)
    return new == old or (old[0], new[0], new[1]) == ("http", "https", old[1])


def _is_nearby(host: str) -> bool:
    """This computer or one in the network around it."""
    try:
        address = ip_address(host)
    except ValueError:
        return "." not in host or host.endswith((".local", ".localhost"))
    return not address.is_global


class _SameServerOnly(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not _is_same_server(req.full_url, newurl):
            fp.close()
            raise SentElsewhereError(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)

    def http_error_302(self, req, fp, code, msg, headers):
        try:
            return super().http_error_302(req, fp, code, msg, headers)
        except ValueError:  # the link is no web address, and is in what Python says of it
            raise HTTPError(req.full_url, code, msg, headers, fp) from None

    http_error_301 = http_error_303 = http_error_307 = http_error_308 = http_error_302


def ask_provider(request: Request, *, timeout: float) -> HTTPResponse:
    """`urlopen` for a request with an API key. Raises what that raises, and
    SentElsewhereError where the server passes the request on to another.

    Any other redirect that isn't followed is an error by its status alone: the
    link can be in the headers, in the page and in the server's own words.

    A server nearby is asked directly. Python asks a Mac's system proxy for
    localhost:11434 even with localhost among the proxy's exceptions, and a proxy
    elsewhere can't reach it."""
    handlers = [ProxyHandler({})] if _is_nearby(urlsplit(request.full_url).hostname or "") else []
    try:
        return build_opener(_SameServerOnly, *handlers).open(request, timeout=timeout)
    except HTTPError as error:
        if not 300 <= error.code < 400:
            raise
        error.close()
        words = responses.get(error.code, "Redirect")
        raise HTTPError(request.full_url, error.code, words, Message(), BytesIO(words.encode())) from None
