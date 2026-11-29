"""Who may see a posting. PUBLIC: everyone. UNIVERSITY: same institution. PRIVATE: poster and invited users."""
from sqlalchemy import ColumnElement, and_, or_, select

from app.models import Posting, PostingInvite, User
from app.models.enums import Visibility


def is_invited(p: Posting, user: User) -> bool:
    return any(i.user_id == user.id or (i.email_idx is not None and i.email_idx == user.email_idx) for i in p.invites)


def can_see(p: Posting, user: User) -> bool:
    if p.visibility == Visibility.PUBLIC or p.poster_id == user.id:
        return True
    if p.visibility == Visibility.UNIVERSITY:
        return bool(p.institution_id and user.profile and user.profile.institution_id == p.institution_id)
    return is_invited(p, user)


def invited_sql(user: User) -> ColumnElement[bool]:
    return (
        select(PostingInvite.id)
        .where(PostingInvite.posting_id == Posting.id, or_(PostingInvite.user_id == user.id, PostingInvite.email_idx == user.email_idx))
        .exists()
    )


def visible_to(user: User) -> ColumnElement[bool]:
    """The same rule in SQL, so lists can be filtered and paged by the database."""
    rules = [
        Posting.visibility == Visibility.PUBLIC,
        Posting.poster_id == user.id,
        and_(Posting.visibility == Visibility.PRIVATE, invited_sql(user)),
    ]
    if user.profile and user.profile.institution_id:
        rules.append(and_(Posting.visibility == Visibility.UNIVERSITY, Posting.institution_id == user.profile.institution_id))
    return or_(*rules)
