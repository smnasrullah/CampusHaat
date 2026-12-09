"""Background work without separate processes (a single free web service, infra/hosting-vercel-render.md):
RUN_BACKGROUND_IN_API runs the scheduler and the notifier inside the API, and the daily backup is copied off the
machine, because a free instance's disk is wiped on every deploy, restart or sleep."""
import asyncio
from pathlib import Path

import pytest
from botocore.exceptions import ClientError

from app.core import background
from app.models.base import utcnow
from app.services import backup, notifications, scheduled

URL = "postgresql+asyncpg://app:pw@db:5432/campushaat"


class FakeS3:
    def __init__(self, keys=()):
        self.objects = {k: b"old" for k in keys}
        self.uploads: list[str] = []

    def head_object(self, Bucket, Key):  # noqa: N803 - boto3 names
        if Key not in self.objects:
            raise ClientError({"Error": {"Code": "404"}}, "HeadObject")
        return {}

    def upload_file(self, Filename, Bucket, Key, ExtraArgs=None):  # noqa: N803
        self.objects[Key] = Path(Filename).read_bytes()
        self.uploads.append(Key)

    def list_objects_v2(self, Bucket, Prefix):  # noqa: N803
        return {"Contents": [{"Key": k} for k in sorted(self.objects) if k.startswith(Prefix)]}

    def delete_object(self, Bucket, Key):  # noqa: N803
        self.objects.pop(Key, None)


@pytest.fixture
def s3(settings, tmp_path, monkeypatch):
    settings(database_url=URL, backup_dir=str(tmp_path), backup_keep_days=3, backup_offsite="s3", storage_backend="s3", s3_bucket="b")
    fake = FakeS3(["backups/campushaat-20000101.dump", "listings/aa/bb.webp"])
    monkeypatch.setattr(backup, "_s3_client", lambda: fake)
    dumps = []

    def dump(database_url, target: Path, timeout):
        dumps.append(target)
        target.write_bytes(b"PGDMP")

    monkeypatch.setattr(backup, "_dump", dump)
    return fake, dumps, tmp_path


async def test_the_dump_is_copied_off_the_machine_and_old_copies_there_are_pruned(s3):
    fake, dumps, _ = s3
    today = f"backups/campushaat-{utcnow():%Y%m%d}.dump"
    assert await backup.run_daily() == {"created": 1, "pruned": 0, "uploaded": 1, "pruned_offsite": 1}
    assert fake.uploads == [today] and fake.objects[today] == b"PGDMP"
    assert "backups/campushaat-20000101.dump" not in fake.objects
    assert "listings/aa/bb.webp" in fake.objects  # only our own prefix is pruned


async def test_a_fresh_disk_after_a_restart_does_not_dump_again_when_today_is_already_off_site(s3):
    fake, dumps, tmp_path = s3
    await backup.run_daily()
    for p in tmp_path.iterdir():  # the instance slept and woke with an empty disk
        p.unlink()
    assert (await backup.run_daily())["created"] == 0
    assert len(dumps) == 1 and len(fake.uploads) == 1


async def test_without_offsite_nothing_changes(settings, tmp_path, monkeypatch):
    settings(database_url=URL, backup_dir=str(tmp_path), backup_offsite="")
    monkeypatch.setattr(backup, "_dump", lambda url, target, timeout: target.write_bytes(b"PGDMP"))
    monkeypatch.setattr(backup, "_s3_client", lambda: pytest.fail("no S3 without BACKUP_OFFSITE"))
    assert await backup.run_daily() == {"created": 1, "pruned": 0}


def test_offsite_needs_the_s3_storage_settings():
    from app.core.config import Settings

    assert any("BACKUP_OFFSITE" in p for p in Settings(backup_offsite="s3", storage_backend="local").backup_problems())
    assert Settings(backup_offsite="s3", storage_backend="s3", s3_bucket="b").backup_problems() == []
    assert Settings().backup_problems() == []


async def test_in_api_background_runs_the_jobs_and_the_notifier_then_stops(settings, monkeypatch):
    settings(run_background_in_api=True, background_start_delay_seconds=0, notification_poll_seconds=0.01)
    ran, delivered = [], []

    async def job():
        ran.append(1)
        return {"n": 1}

    async def deliver(_factory):
        delivered.append(1)
        return {"sent": 0}

    monkeypatch.setattr(scheduled, "jobs", lambda: [scheduled.Job("quick", job, 3600)])
    monkeypatch.setattr(notifications, "deliver_due", deliver)
    started = background.start()
    assert started
    for _ in range(100):
        if ran and len(delivered) >= 2:
            break
        await asyncio.sleep(0.02)
    assert ran and len(delivered) >= 2
    await background.stop()
    count = len(delivered)
    await asyncio.sleep(0.05)
    assert len(delivered) == count  # stopped for good
    assert background.running() is False


async def test_off_by_default(settings):
    settings(run_background_in_api=False)
    assert background.start() is False
    assert background.running() is False
    await background.stop()  # harmless


async def test_a_failing_notifier_pass_keeps_the_loop_alive(settings, monkeypatch, caplog):
    settings(run_background_in_api=True, background_start_delay_seconds=3600, notification_poll_seconds=0.01)
    calls = []

    async def flaky(_factory):
        calls.append(1)
        raise ConnectionError("database restarting")

    monkeypatch.setattr(notifications, "deliver_due", flaky)
    background.start()
    for _ in range(100):
        if len(calls) >= 3:
            break
        await asyncio.sleep(0.02)
    await background.stop()
    assert len(calls) >= 3
    assert "database restarting" not in caplog.text  # the type only: errors can echo row values


def test_the_api_refuses_to_start_with_offsite_backups_and_no_bucket(settings):
    from app.main import run_startup_checks

    settings(backup_offsite="s3", storage_backend="local")
    with pytest.raises(RuntimeError, match="BACKUP_OFFSITE"):
        run_startup_checks()
