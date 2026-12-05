"""Errors a person can report and an operator can find.

- every response carries `X-Request-ID` (chosen here, never taken from the client);
- an error nobody expected answers `{detail: {code: "server_error", request_id}}` and its traceback is logged under
  the same id, with addresses, long numbers and rejected input removed;
- a request that does not fit the schema answers `{detail: {code: "validation_error", fields: [...]}}`, naming each
  field with a stable code and never echoing what was sent.
"""
import logging
import re
import traceback
import uuid

from fastapi.exceptions import RequestValidationError, ResponseValidationError
from pydantic import ValidationError
from starlette.datastructures import MutableHeaders
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

HEADER = "X-Request-ID"
log = logging.getLogger("campushaat")

_PRIVATE = (
    (re.compile(r"(query argument \$\d+): [^\n]*"), r"\1: <value>"),  # asyncpg quotes the value it could not send
    (re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"), "<email>"),
    (re.compile(r"\+?\d(?:[ -]?\d){7,}"), "<number>"),  # phones, NID numbers
)


def new_request_id() -> str:
    return uuid.uuid4().hex[:16]


def safe_traceback(exc: BaseException) -> str:
    chain: list[BaseException] = [exc]
    while (nxt := chain[-1].__cause__ or chain[-1].__context__) is not None and nxt not in chain:
        chain.append(nxt)
    rejected = next((e for e in chain if isinstance(e, ValidationError | ResponseValidationError)), None)
    if rejected is None:
        text = "".join(traceback.format_exception(exc))
    else:  # its message quotes the input: keep where and why only
        why = ", ".join(f"{'.'.join(str(p) for p in e['loc'])} [{e['type']}]" for e in rejected.errors())
        text = "".join(traceback.format_tb(exc.__traceback__)) + f"{type(rejected).__name__}: {why}"
    for pattern, replacement in _PRIVATE:
        text = pattern.sub(replacement, text)
    return text.rstrip()


def server_error(scope: Scope, exc: BaseException) -> JSONResponse:
    """Log the traceback; tell the caller only the id to quote."""
    rid = scope.get("state", {}).get("request_id") or new_request_id()
    log.error("unhandled error request_id=%s %s %s\n%s", rid, scope.get("method"), scope.get("path"), safe_traceback(exc))
    return JSONResponse(status_code=500, content={"detail": {"code": "server_error", "request_id": rid}}, headers={HEADER: rid})


class RequestIdMiddleware:
    """Outermost: gives the request its id and puts it on the answer."""

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        rid = new_request_id()
        scope.setdefault("state", {})["request_id"] = rid

        async def tagged(message: Message) -> None:
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message)[HEADER] = rid
            await send(message)

        await self.app(scope, receive, tagged)


class CatchErrorsMiddleware:
    """Innermost: the 500 answer still passes the CORS and security-header middleware around it."""

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        started = False

        async def watched(message: Message) -> None:
            nonlocal started
            started = started or message["type"] == "http.response.start"
            await send(message)

        try:
            await self.app(scope, receive, watched)
        except Exception as exc:
            if started:  # half an answer is out already: nothing to replace it with
                raise
            await server_error(scope, exc)(scope, receive, send)


_BY_TYPE = {
    "missing": "required",
    "string_too_short": "too_short",
    "string_too_long": "too_long",
    "int_parsing": "invalid_number",
    "int_type": "invalid_number",
    "int_from_float": "invalid_number",
    "float_parsing": "invalid_number",
    "decimal_parsing": "invalid_number",
    "greater_than": "out_of_range",
    "greater_than_equal": "out_of_range",
    "less_than": "out_of_range",
    "less_than_equal": "out_of_range",
    "enum": "invalid_choice",
    "literal_error": "invalid_choice",
}


def _field_code(field: str, error: dict) -> str:
    kind, value = error["type"], error.get("input")
    if kind != "json_invalid" and (value is None or (isinstance(value, str) and not value.strip())):
        return "required"
    if kind == "value_error" and field == "accept_terms":
        return "required"
    if kind == "value_error" and field == "email":
        return "invalid_email"
    return _BY_TYPE.get(kind, "invalid")


def validation_error(exc: RequestValidationError) -> JSONResponse:
    fields = []
    for e in exc.errors():
        loc = e["loc"]
        field = "body" if e["type"] == "json_invalid" or len(loc) < 2 else ".".join(str(p) for p in loc[1:])
        fields.append({"field": field, "code": _field_code(field, e), "message": str(e.get("msg", ""))})
    return JSONResponse(status_code=422, content={"detail": {"code": "validation_error", "fields": fields}})
