import sys
import wave

import pytest

from openlife.audio import InvalidAudio, peaks, waveform


def pcm(tmp_path, data):
    path = tmp_path / "synthetic.wav"
    with wave.open(str(path), "wb") as target:
        target.setparams((1, 2, 16000, 0, "NONE", ""))
        target.writeframes(data)
    return path


@pytest.mark.parametrize("last", [0, 1, -1])
def test_silence_before_rounding(tmp_path, last):
    path = pcm(tmp_path, bytes(65536) + last.to_bytes(2, "little", signed=True))
    assert waveform(path, 1) == ([0.0], last == 0)
    assert peaks(path) == [0.0] * 512


@pytest.mark.parametrize("fallback", [False, True])
def test_long_pcm_extremes_and_uneven_buckets(tmp_path, monkeypatch, fallback):
    if fallback:
        monkeypatch.setitem(sys.modules, "numpy", None)
    data = bytearray(2 * (16000 * 300 + 1))
    data[3199998:3200000] = b"\x00\x80"
    data[3200000:3200002] = b"\x00\x40"
    data[-2:] = b"\x00\xe0"
    assert waveform(pcm(tmp_path, data), 3) == ([1.0, 0.5, 0.25], False)


def test_truncated_pcm_is_not_silence(tmp_path):
    path = pcm(tmp_path, bytes(32))
    with path.open("r+b") as file:
        file.truncate(path.stat().st_size - 2)
    with pytest.raises(InvalidAudio):
        waveform(path)


def test_uneven_buckets_and_empty_intervals(tmp_path):
    values = [1, -32768, 16384, -2, 8192, 0, -1]
    data = b"".join(v.to_bytes(2, "little", signed=True) for v in values)
    assert waveform(pcm(tmp_path, data), 3) == ([1.0, 0.5, 0.25], False)
    assert waveform(pcm(tmp_path, b"\x00\x00\x01\x00"), 3) == ([0.0, 0.0, 0.0], False)
