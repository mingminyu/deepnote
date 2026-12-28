"""Local ONNX embedding for model reference recall.

Runs entirely offline from ``backend/models/bge-small-zh-v1.5`` using
onnxruntime + tokenizers (no PyTorch, no vector database, no external API).
The quantized BGE small Chinese model emits an L2-normalised 512-d
``sentence_embedding`` output.  Every public helper degrades gracefully when
the optional dependencies or model files are absent, so the reference library
still works with keyword + model-index recall.
"""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any

EMBEDDING_MODEL_ID = "bge-small-zh-v1.5-quantized"
EMBEDDING_DIM = 512
MODEL_DIR = Path(__file__).resolve().parent.parent / "models" / "bge-small-zh-v1.5"
MAX_LENGTH = 512

_lock = threading.Lock()
_state: tuple[Any, Any, list[str], list[str]] | None = None
_failed = False


def _configure_tokenizer(tok: Any) -> Any:
    if hasattr(tok, "enable_truncation"):
        tok.enable_truncation(max_length=MAX_LENGTH)
        tok.enable_padding()
    else:
        from tokenizers import Padding, Truncation  # tokenizers >= 1.0

        tok.truncation = Truncation(max_length=MAX_LENGTH)
        tok.padding = Padding()
    return tok


def _load() -> tuple[Any, Any, list[str], list[str]] | None:
    global _state, _failed
    if _state is not None:
        return _state
    if _failed:
        return None
    with _lock:
        if _state is not None:
            return _state
        if _failed:
            return None
        try:
            import numpy as np  # noqa: F401
            import onnxruntime as ort
            from tokenizers import Tokenizer

            model_path = MODEL_DIR / "model_quantized.onnx"
            tokenizer_path = MODEL_DIR / "tokenizer.json"
            if not model_path.is_file() or not tokenizer_path.is_file():
                _failed = True
                return None
            tok = _configure_tokenizer(Tokenizer.from_file(str(tokenizer_path)))
            sess = ort.InferenceSession(
                str(model_path), providers=["CPUExecutionProvider"]
            )
            input_names = [item.name for item in sess.get_inputs()]
            output_names = [item.name for item in sess.get_outputs()]
            _state = (tok, sess, input_names, output_names)
            return _state
        except Exception:
            _failed = True
            return None


def is_available() -> bool:
    """True only when the local model loaded successfully."""
    return _load() is not None


def embed(texts: list[str]) -> list[bytes] | None:
    """Return L2-normalised float32 embedding blobs, one per input text."""
    if not texts:
        return []
    state = _load()
    if state is None:
        return None
    tok, sess, input_names, output_names = state
    try:
        import numpy as np

        enc = tok.encode_batch([str(t or "")[:8000] for t in texts])
        ids = np.array([e.ids for e in enc], dtype=np.int64)
        mask = np.array([e.attention_mask for e in enc], dtype=np.int64)
        feeds: dict[str, np.ndarray] = {}
        for name in input_names:
            if name == "input_ids":
                feeds[name] = ids
            elif name == "attention_mask":
                feeds[name] = mask
            else:
                feeds[name] = np.zeros_like(ids)
        outputs = sess.run(None, feeds)
        if "sentence_embedding" in output_names:
            vectors = outputs[output_names.index("sentence_embedding")]
        else:
            hidden = outputs[0]
            vectors = (hidden * mask[:, :, None]).sum(1) / np.maximum(
                mask.sum(1)[:, None], 1
            )
        vectors = np.asarray(vectors, dtype=np.float32)
        vectors /= np.linalg.norm(vectors, axis=1, keepdims=True) + 1e-12
        return [v.tobytes() for v in vectors]
    except Exception:
        return None


def rank_by_query(query: str, rows: list[tuple[int, bytes]], top_n: int = 20) -> list[int]:
    """Rank ``[(reference_id, embedding_blob)]`` by cosine similarity."""
    if not rows or not query.strip():
        return []
    blobs = embed([query])
    if not blobs:
        return []
    try:
        import numpy as np

        q = np.frombuffer(blobs[0], dtype=np.float32)
        candidates: list[tuple[int, float]] = []
        for ref_id, blob in rows:
            if not blob:
                continue
            vec = np.frombuffer(blob, dtype=np.float32)
            if vec.shape != q.shape:
                continue
            candidates.append((ref_id, float(vec @ q)))
        candidates.sort(key=lambda item: item[1], reverse=True)
        return [ref_id for ref_id, _ in candidates[:top_n]]
    except Exception:
        return []
