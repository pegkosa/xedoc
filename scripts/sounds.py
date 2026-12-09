#!/usr/bin/env python3
"""Our own short sine tones. No sampled or system sounds."""
import math
import struct
import wave
from pathlib import Path

root = Path(__file__).resolve().parent.parent / 'media/sounds'
root.mkdir(exist_ok=True)
for name, notes in {'chime': [523.25, 659.25, 783.99], 'bell': [880, 660], 'soft': [392, 523.25], 'pulse': [440, 440], 'alert': [330, 261.63, 220]}.items():
    samples = []
    for note in notes:
        count = int(22050 * 0.14)
        for index in range(count):
            t = index / 22050
            envelope = min(1, index / 220) * (1 - index / count) ** 2
            samples.append(int(10000 * envelope * math.sin(2 * math.pi * note * t)))
        samples.extend([0] * 500)
    with wave.open(str(root / (name + '.wav')), 'wb') as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(22050)
        output.writeframes(struct.pack('<' + 'h' * len(samples), *samples))
