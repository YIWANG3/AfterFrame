"""How a request to an AI provider is sent: to the provider's own address and
nowhere else. Every request with an API key goes through `ask_provider`. What
has none, such as the link to a finished picture, is for `urlopen`."""
from __future__ import annotations

from http.client import HTTPResponse
from io import BytesIO
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

_PORTS = {"http": 80, "https": 443}


class SentElsewhereError(URLError):
    """The server passes requests on to another address, and the request ended
    there. Of that address only the scheme, host and port are kept (`address`):
    the rest of a link can hold a signature."""

    def __init__(self, link: str) -> None:
        scheme, host, port = _place(link)
        name = f"[{host}]" if ":" in host else host
        self.address = f"{scheme}://{name}" + ("" if port == _PORTS.get(scheme) else f":{port}")
        super().__init__(
            f"The server passes requests on to {self.address}. Nothing was sent there. "
            "If that is the service's address now, enter it in Settings."
        )

    def __str__(self) -> str:
        return str(self.reason)


def _place(url: str) -> tuple[str, str, int | None]:
    """ValueError where it is no address, or one that could be read in two ways."""
    parts = urlsplit(url)
    if "@" in parts.netloc:
        raise ValueError("an address with a user in it")
    return parts.scheme, parts.hostname or "", parts.port or _PORTS.get(parts.scheme)


def _is_same_server(url: str, link: str) -> bool:
    """Also where an http address leads to https on the same host, as many do."""
    old, new = _place(url), _place(link)
    return new == old or (old[0], new[0], new[1]) == ("http", "https", old[1])


class _SameServerOnly(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not _is_same_server(req.full_url, newurl):
            fp.close()
            raise SentElsewhereError(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)

    def http_error_302(self, req, fp, code, msg, headers):
        """A link that can't be read or is no web address is an error of the
        server's, by its status: what Python says of one has the link in it."""
        try:
            return super().http_error_302(req, fp, code, msg, headers)
        except ValueError:
            pass
        except HTTPError as error:
            if urlsplit(error.url).scheme in _PORTS:
                raise
        fp.close()
        raise HTTPError(req.full_url, code, msg, headers, BytesIO())

    http_error_301 = http_error_303 = http_error_307 = http_error_308 = http_error_302


def ask_provider(request: Request, *, timeout: float) -> HTTPResponse:
    """`urlopen` for a request with an API key. Raises what that raises, and
    SentElsewhereError where the server passes the request on to another."""
    return build_opener(_SameServerOnly).open(request, timeout=timeout)
