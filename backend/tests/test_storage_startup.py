"""Listing photos vanished on the hosted site (Phase 25). First they sat on Render's wiped disk (STORAGE_BACKEND=local);
then STORAGE_BACKEND=s3 was set without S3_BUCKET, the API started anyway and every image request was a 500. A storage
setting that cannot work must stop the start, and a bucket the API cannot write, read and delete must be named in the
log before the first visitor sees a broken photo."""
import asyncio
import logging

import pytest
from botocore.exceptions import ClientError

from app import main
from app.core import storage
from app.core.config import Settings


def test_s3_without_bucket_is_a_startup_problem():
    assert any("S3_BUCKET" in p for p in Settings(_env_file=None, storage_backend="s3", s3_bucket="").storage_problems())
    assert Settings(_env_file=None, storage_backend="s3", s3_bucket="photos").storage_problems() == []
    assert Settings(_env_file=None, storage_backend="local").storage_problems() == []


def test_startup_refuses_s3_without_bucket(monkeypatch):
    monkeypatch.setattr(main, "settings", Settings(_env_file=None, storage_backend="s3", s3_bucket=""))
    with pytest.raises(RuntimeError, match="S3_BUCKET"):
        main.run_startup_checks()


class _Bucket:
    class exceptions:  # noqa: N801 - boto3's shape
        class NoSuchKey(Exception):
            pass

    def __init__(self, fail: str | None = None):
        self.objects: dict[str, bytes] = {}
        self.fail = fail

    def put_object(self, Bucket, Key, Body, ContentType):  # noqa: N803 - boto3 names
        if self.fail:
            raise ClientError({"Error": {"Code": self.fail, "Message": "secret-free"}}, "PutObject")
        self.objects[Key] = Body

    def get_object(self, Bucket, Key):  # noqa: N803
        if Key not in self.objects:
            raise self.exceptions.NoSuchKey()
        data = self.objects[Key]

        class Body:
            def iter_chunks(self, size):
                yield data

        return {"Body": Body()}

    def delete_object(self, Bucket, Key):  # noqa: N803
        self.objects.pop(Key, None)


def _s3(client) -> storage.S3Storage:
    return storage.S3Storage(Settings(_env_file=None, storage_backend="s3", s3_bucket="photos"), client=client)


def test_self_test_writes_reads_and_deletes():
    bucket = _Bucket()
    assert asyncio.run(storage.self_test(_s3(bucket))) is None
    assert bucket.objects == {}  # nothing left behind


def test_self_test_names_the_provider_error():
    problem = asyncio.run(storage.self_test(_s3(_Bucket(fail="AccessDenied"))))
    assert problem is not None and "AccessDenied" in problem


def test_storage_line_names_backend_and_bucket_not_secrets():
    s = Settings(_env_file=None, storage_backend="s3", s3_bucket="photos", s3_endpoint_url="https://acc.r2.cloudflarestorage.com/x", s3_access_key="AKIA-SECRET", s3_secret_key="very-secret")
    line = storage.describe(s)
    assert "storage=s3" in line and "bucket=photos" in line and "acc.r2.cloudflarestorage.com" in line
    assert "SECRET" not in line and "very-secret" not in line
    assert storage.describe(Settings(_env_file=None, storage_backend="local")).startswith("storage=local")


def test_failed_self_test_stops_production_start(monkeypatch):
    s = Settings(_env_file=None, env="production", storage_backend="s3", s3_bucket="photos")
    monkeypatch.setattr(storage, "get_storage", lambda: _s3(_Bucket(fail="NoSuchBucket")))
    with pytest.raises(RuntimeError, match="NoSuchBucket"):
        asyncio.run(storage.check_on_startup(s))


def test_failed_self_test_only_warns_outside_production(monkeypatch, caplog):
    s = Settings(_env_file=None, env="development", storage_backend="s3", s3_bucket="photos")
    monkeypatch.setattr(storage, "get_storage", lambda: _s3(_Bucket(fail="NoSuchBucket")))
    with caplog.at_level(logging.WARNING):
        asyncio.run(storage.check_on_startup(s))
    assert "NoSuchBucket" in caplog.text


def test_local_storage_in_production_warns_that_files_can_vanish(caplog):
    with caplog.at_level(logging.WARNING):
        asyncio.run(storage.check_on_startup(Settings(_env_file=None, env="production", storage_backend="local")))
    assert "wiped" in caplog.text
