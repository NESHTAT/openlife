"""Use separate interpreters so other tests cannot pre-load server libraries."""

import os
import subprocess
import sys
from pathlib import Path


def run(tmp_path, script, *, desktop=False):
    env = {k: v for k, v in os.environ.items() if not k.startswith("OPENLIFE_")}
    env.update(
        PYTHONPATH=str(Path(__file__).resolve().parents[1]),
        OPENLIFE_DATABASE_URL="postgresql+psycopg://localhost/test",
        OPENLIFE_REDIS_URL="redis://127.0.0.1:1/0",
        OPENLIFE_S3_ENDPOINT="http://127.0.0.1:1",
        OPENLIFE_S3_ACCESS_KEY="unit",
        OPENLIFE_S3_SECRET_KEY="unit",
    )
    if desktop:
        env["OPENLIFE_DESKTOP_DIR"] = str(tmp_path)
    subprocess.run([sys.executable, "-c", script], cwd=tmp_path, env=env, check=True, timeout=30)


def test_desktop_start_does_not_load_server_clients(tmp_path):
    run(
        tmp_path,
        """
import sys, threading
from openlife import api, desktop, storage
from openlife.local_storage import local_cache, media_cache

stop = threading.Event()
stop.set()
desktop.work(stop)
storage.ensure_bucket()
with media_cache() as cache:
    assert cache is local_cache
assert not {'dramatiq', 'redis', 'boto3'}.intersection(sys.modules)
""",
        desktop=True,
    )


def test_server_still_registers_audio_actors(tmp_path):
    run(
        tmp_path,
        """
import dramatiq
from openlife import worker
broker = dramatiq.get_broker()
for actor in (worker.health_probe, worker.process_audio):
    assert broker.get_actor(actor.actor_name) is actor
    assert actor.queue_name == 'audio'
calls = []
worker.run_audio = calls.append
worker.process_audio('synthetic')
assert calls == ['synthetic']
""",
    )
