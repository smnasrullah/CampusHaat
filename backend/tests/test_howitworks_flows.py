"""The "How it works" animation (frontend/src/features/howItWorks/flows.json) shows real order statuses: every change
from one chip to the next must be a transition the order state machine allows, and every status must exist."""
import json
from pathlib import Path

from app.models.enums import OrderStatus
from app.services.order_state import TRANSITIONS

FLOWS = Path(__file__).resolve().parents[2] / "frontend" / "src" / "features" / "howItWorks" / "flows.json"


def _trails():
    data = json.loads(FLOWS.read_text(encoding="utf-8"))
    for role, body in data["roles"].items():
        for name, steps in body["flows"].items():
            trail: list[str] = []
            for step in steps:
                if step.get("statuses") == []:  # an empty list clears the chip
                    trail = []
                for s in step.get("statuses", []):
                    if not trail or trail[-1] != s:  # the same status on two steps is one chip
                        trail.append(s)
            yield f"{role}.{name}", trail


def test_the_story_file_exists_and_has_every_role():
    data = json.loads(FLOWS.read_text(encoding="utf-8"))
    assert set(data["roles"]) == {"user", "delivery", "shop"}


def test_every_status_on_a_chip_is_a_real_order_status():
    real = {s.value for s in OrderStatus}
    for name, trail in _trails():
        assert set(trail) <= real, name


def test_every_chip_to_chip_change_is_an_allowed_transition():
    allowed = {(a.value, b.value) for (a, b) in TRANSITIONS}
    for name, trail in _trails():
        for a, b in zip(trail, trail[1:]):
            assert (a, b) in allowed, f"{name}: {a} -> {b} is not an order transition"


def test_the_delivery_story_reaches_completed_through_the_courier_steps():
    trails = dict(_trails())
    assert trails["user.buy"][0] == "placed" and trails["user.buy"][-1] == "completed"
    assert "courier_assigned" in trails["delivery.main"] and "out_for_delivery" in trails["delivery.main"]
    assert trails["shop.main"] == ["placed", "seller_accepted", "ready_for_pickup", "completed"]
