from fastapi import HTTPException, status


class AppError(HTTPException):
    """HTTP error with a stable machine-readable `code` (frontend maps code -> bn/en message)."""

    def __init__(self, code: str, detail: str = "", http_status: int = status.HTTP_400_BAD_REQUEST, headers: dict[str, str] | None = None):
        super().__init__(status_code=http_status, detail={"code": code, "message": detail or code}, headers=headers)


def bad_request(code: str, msg: str = "") -> AppError:
    return AppError(code, msg, status.HTTP_400_BAD_REQUEST)


def unauthorized(code: str = "unauthorized", msg: str = "") -> AppError:
    return AppError(code, msg, status.HTTP_401_UNAUTHORIZED)


def forbidden(code: str = "forbidden", msg: str = "") -> AppError:
    return AppError(code, msg, status.HTTP_403_FORBIDDEN)


def not_found(code: str = "not_found", msg: str = "") -> AppError:
    return AppError(code, msg, status.HTTP_404_NOT_FOUND)


def conflict(code: str, msg: str = "") -> AppError:
    return AppError(code, msg, status.HTTP_409_CONFLICT)


def too_many(code: str = "rate_limited", msg: str = "", retry_after: int | None = None) -> AppError:
    headers = {"Retry-After": str(max(1, retry_after))} if retry_after is not None else None
    return AppError(code, msg, status.HTTP_429_TOO_MANY_REQUESTS, headers)


def unavailable(code: str = "service_unavailable", msg: str = "") -> AppError:
    return AppError(code, msg, status.HTTP_503_SERVICE_UNAVAILABLE)
