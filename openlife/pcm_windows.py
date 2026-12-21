"""Choose bounded provisional ASR windows. Low energy is a cut point, never a deletion."""

import sys
from array import array

SECOND = 32000
FRAME = 640  # 20 ms of PCM16LE


class WindowClock:
    """Track one append-only capture. Cache at most eight seconds of frame powers."""

    def __init__(self):
        self.start = 0
        self.probe = 4 * SECOND
        self._powers: list[int] = []

    def pop(self, pcm):
        while len(pcm) >= self.probe:
            end = self.probe
            samples = array("h")
            # Only compute new 20 ms frames. Keep the unconsumed tail after a cut,
            # but re-evaluate the relative threshold for each expanded window.
            offset = self.start + len(self._powers) * FRAME
            samples.frombytes(memoryview(pcm)[offset:end])
            if sys.byteorder != "little":
                samples.byteswap()
            powers = self._powers
            powers.extend(
                sum(x * x for x in samples[i : i + 320]) // 320 for i in range(0, len(samples), 320)
            )
            # A quiet *relative* to local speech, sustained for 160 ms.
            threshold = max(1, max(powers) // 500)
            run = 0
            cut = None
            for idx, power in enumerate(powers):
                run = run + 1 if power <= threshold else 0
                if run >= 8 and idx >= 99:
                    cut = self.start + (idx + 1) * FRAME
            if cut is None and end - self.start < 8 * SECOND:
                self.probe += SECOND
                continue
            old = self.start
            self.start = cut if cut is not None else end
            del powers[: (self.start - old) // FRAME]
            self.probe = self.start + 4 * SECOND
            return old, self.start
        return None
