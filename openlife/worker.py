"""Dramatiq entry points for the server deployment, not the desktop DB queue."""

import dramatiq
from dramatiq.brokers.redis import RedisBroker

from .audio_jobs import run_audio
from .config import settings

if not settings().desktop_dir:
    dramatiq.set_broker(RedisBroker(url=settings().redis_url.get_secret_value(), namespace="openlife"))


@dramatiq.actor(queue_name="audio", max_retries=0)
def health_probe():
    from redis import Redis

    with Redis.from_url(
        settings().redis_url.get_secret_value(), socket_timeout=2, socket_connect_timeout=2
    ) as redis:
        redis.set("openlife:health:worker", "1", ex=90)


@dramatiq.actor(queue_name="audio", max_retries=0, time_limit=3_600_000)
def process_audio(record_id: str):
    run_audio(record_id)
