"""Who may see a posting. PUBLIC: everyone. UNIVERSITY: same institution. PRIVATE: poster and invited users."""
from sqlalchemy import ColumnElement, and_, or_, select

from app.models import Posting, PostingInvite, User
from app.models.enums import AccountStatus, Visibility


def is_invited(p: Posting, user: User) -> bool:
    return any(i.user_id == user.id or (i.email_idx is not None and i.email_idx == user.email_idx) for i in p.invites)


def can_see(p: Posting, user: User) -> bool:
    if p.visibility == Visibility.PUBLIC or p.poster_id == user.id:
        return True
    if p.visibility == Visibility.UNIVERSITY:
        return bool(p.institution_id and user.profile and user.profile.institution_id == p.institution_id)
    return is_invited(p, user)


def may_read(p: Posting, user: User) -> bool:
    """Opening or listing a post. An account whose NID is not verified yet reads public posts only: its university
    and its address are only what it typed, so they open neither a university post nor a private one."""
    if user.status != AccountStatus.ACTIVE:
        return p.visibility == Visibility.PUBLIC or p.poster_id == user.id
    return can_see(p, user)


def invited_sql(user: User) -> ColumnElement[bool]:
    return (
        select(PostingInvite.id)
        .where(PostingInvite.posting_id == Posting.id, or_(PostingInvite.user_id == user.id, PostingInvite.email_idx == user.email_idx))
        .exists()
    )


def visible_to(user: User) -> ColumnElement[bool]:
    """may_read in SQL, so lists can be filtered and paged by the database."""
    if user.status != AccountStatus.ACTIVE:
        return or_(Posting.visibility == Visibility.PUBLIC, Posting.poster_id == user.id)
    rules = [
        Posting.visibility == Visibility.PUBLIC,
        Posting.poster_id == user.id,
        and_(Posting.visibility == Visibility.PRIVATE, invited_sql(user)),
    ]
    if user.profile and user.profile.institution_id:
        rules.append(and_(Posting.visibility == Visibility.UNIVERSITY, Posting.institution_id == user.profile.institution_id))
    return or_(*rules)
