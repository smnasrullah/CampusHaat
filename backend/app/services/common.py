from app.core.security import decrypt_str
from app.models import User
from app.services.notifications import notify

__all__ = ["notify", "user_email", "user_phone"]


def user_email(u: User) -> str:
    return decrypt_str(u.email_enc)


def user_phone(u: User) -> str:
    return decrypt_str(u.phone_enc)
