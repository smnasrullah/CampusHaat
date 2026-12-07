"""GET /public/config: the few settings every page may read, signed in or not (no secrets)."""
import pytest
from pydantic import ValidationError

from app.core.config import Settings


async def test_public_config_gives_the_feedback_form_to_a_guest(client):
    r = await client.get("/public/config")
    assert r.status_code == 200
    assert r.json() == {"feedback_form_url": "https://forms.gle/LjoZQFhrdVNw5hfCA"}


async def test_public_config_follows_the_setting_and_hides_an_empty_one(client, settings):
    settings(feedback_form_url="https://example.org/form")
    assert (await client.get("/public/config")).json() == {"feedback_form_url": "https://example.org/form"}
    settings(feedback_form_url="")
    assert (await client.get("/public/config")).json() == {"feedback_form_url": None}


@pytest.mark.parametrize("bad", ["http://example.org/form", "javascript:alert(1)", "//example.org", "forms.gle/x", "https://"])
def test_feedback_url_must_be_https(bad):
    with pytest.raises(ValidationError):
        Settings(feedback_form_url=bad)


def test_feedback_url_may_be_switched_off():
    assert Settings(feedback_form_url="").feedback_form_url == ""
