"""Private, offline Qwen3-TTS worker. Only framed PCM leaves the process."""
import json
import os
from pathlib import Path
import re
import struct
import sys

# The host provides two fixed directories. Never put the current directory or
# a user's Python site on the module search path. No pip or model code is run.
packages = Path(sys.executable).parent / "Lib" / "site-packages"
sys.path.extend([sys.argv[1], str(packages), str(packages / "qwen_tts" / "core")])
output = sys.stdout.buffer
sys.stdout = sys.stderr
source = sys.stdin.buffer
READY, DEVICE, MEMORY, STARTUP, FAILED, LONG = range(1, 7)


def send(size, samples=b""):
    output.write(struct.pack("<I", size))
    if samples:
        output.write(samples)
    output.flush()


def load():
    import torch
    if not torch.cuda.is_available() or torch.cuda.get_device_capability() not in (
        (7, 5), (8, 0), (8, 6), (8, 9), (9, 0)
    ):
        send(DEVICE)
        return
    torch.set_num_threads(3)
    from engine import get_decoder, get_text, Engine, Kernels
    with torch.inference_mode():
        tokenizer = get_text()
        codec = get_decoder()
        model = Engine(Kernels())
        model.build()
        return torch, tokenizer, codec, model


def segments(text, tokenizer):
    # Preserve phrases where possible. Bound the context even for very long English words.
    rest = text.strip()
    while rest:
        end = min(140, len(rest))
        while end > 1 and len(tokenizer.encode(rest[:end], add_special_tokens=False)) > 105:
            end = max(1, end * 3 // 4)
        if end < len(rest):
            for pattern in [r"[.!?。？！；;]\s*", r"[,，、]\s*|\s+"]:
                cuts = [m.end() for m in re.finditer(pattern, rest[:end]) if m.end() >= end // 3]
                if cuts:
                    end = cuts[-1]
                    break
        yield rest[:end].strip()
        rest = rest[end:].lstrip()


def stream(torch, tokenizer, codec, model, request):
    import numpy as np
    for part in segments(request["text"], tokenizer):
        prompt = model.prefill(tokenizer, part, request["voice"], request["language"])
        sent, codes = 0, []
        limit = min(345, 500 - prompt.shape[0])

        def deliver():
            nonlocal sent
            left = max(0, sent - 72)
            encoded = torch.stack(codes[left:]).T.contiguous().unsqueeze(0)
            data = codec(encoded).flatten()[(sent - left) * 1920:].cpu().numpy()
            if len(data) != (len(codes) - sent) * 1920 or not np.isfinite(data).all():
                raise ValueError("invalid audio")
            pcm = np.clip(data * 32767, -32767, 32767).astype("<i2").tobytes()
            send(len(pcm), pcm)
            sent = len(codes)
            # The acknowledgement allows the host to stop between blocks without
            # reloading the CUDA graphs for the next word.
            return source.read(1) == b"+"

        for code in model.generate(prompt, seed=36, limit=limit):
            codes.append(code)
            if len(codes) - sent >= (8 if sent else 6) and not deliver():
                return
        if len(codes) > sent and not deliver():
            return


def main():
    try:
        loaded = load()
        if not loaded:
            return
    except Exception as error:
        send(MEMORY if "out of memory" in str(error).lower() else STARTUP)
        if __debug__:
            raise
        return
    torch, tokenizer, codec, model = loaded
    # Report the allocator reservation for this worker only, in MiB.
    send(READY, struct.pack("<I", torch.cuda.memory_reserved() // (1024 * 1024)))
    for line in source:
        try:
            with torch.inference_mode():
                stream(*loaded, json.loads(line))
            send(0, struct.pack("<I", torch.cuda.memory_reserved() // (1024 * 1024)))
        except Exception as error:
            msg = str(error).lower()
            send(MEMORY if "out of memory" in msg else LONG if "within limit" in msg else FAILED)
            raise
    model.close()


if __name__ == "__main__":
    main()
