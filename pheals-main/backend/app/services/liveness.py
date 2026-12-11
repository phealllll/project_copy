import hashlib
import os
import secrets
import struct
import tempfile
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Tuple

MAX_IMAGE_BYTES = 2 * 1024 * 1024
MAX_RAW_DIMENSION = 4500
MAX_DECODED_PIXELS = 13_000_000   # Allows 12 MP phone JPEGs (which decode at 1/16 area via IMREAD_REDUCED_COLOR_4)
MAX_UNREDUCED_PIXELS = 4_000_000  # ~12 MB uncompressed BGR ceiling per decoded image
MAX_GALLERY_PHOTOS = 6

os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", str(MAX_DECODED_PIXELS))

import cv2
import httpx
import numpy as np

cv2.setNumThreads(1)

MODELS_DIR = Path(__file__).resolve().parents[2] / "models"
AUTO_DOWNLOAD_LIVENESS_MODELS = (
    os.getenv("AUTO_DOWNLOAD_LIVENESS_MODELS", "true").strip().lower()
    not in ("0", "false", "no")
)
INFERENCE_LOCK_TIMEOUT_SECONDS = float(os.getenv("LIVENESS_LOCK_TIMEOUT_SECONDS", "15.0"))

OPENCV_ZOO_COMMIT = "47534e27c9851bb1128ccc0102f1145e27f23f98"

LIVENESS_MODELS = (
    {
        "filename": "face_detection_yunet_2023mar.onnx",
        "url": (
            f"https://media.githubusercontent.com/media/opencv/opencv_zoo/"
            f"{OPENCV_ZOO_COMMIT}/models/face_detection_yunet/face_detection_yunet_2023mar.onnx"
        ),
        "sha256": "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
    },
    {
        "filename": "face_recognition_sface_2021dec.onnx",
        "url": (
            f"https://media.githubusercontent.com/media/opencv/opencv_zoo/"
            f"{OPENCV_ZOO_COMMIT}/models/face_recognition_sface/face_recognition_sface_2021dec.onnx"
        ),
        "sha256": "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79",
    },
    {
        "filename": "MiniFASNetV2.onnx",
        "url": "https://github.com/yakhyo/face-anti-spoofing/releases/download/weights/MiniFASNetV2.onnx",
        "sha256": "b32929adc2d9c34b9486f8c4c7bc97c1b69bc0ea9befefc380e4faae4e463907",
    },
    {
        "filename": "MiniFASNetV1SE.onnx",
        "url": "https://github.com/yakhyo/face-anti-spoofing/releases/download/weights/MiniFASNetV1SE.onnx",
        "sha256": "ebab7f90c7833fbccd46d3a555410e78d969db5438e169b6524be444862b3676",
    },
)

MAX_IMAGE_DIM = 640
MIN_FACE_SIZE_PX = 80
MIN_FACE_SCORE = 0.80
MIN_CENTER_BLUR_VAR = 8.0

PAD_REAL_THRESHOLD = 0.70
SFACE_AVATAR_MATCH_THRESHOLD = 0.363
SFACE_TURN_CONSISTENCY_THRESHOLD = 0.24
DHASH_MIN_HAMMING = 6

YAW_DELTA_MIN = 0.14
PITCH_DELTA_MIN = 0.10
CENTER_YAW_MIN = 0.36
CENTER_YAW_MAX = 0.64

STEP_PROMPTS: Dict[str, str] = {
    "center": "Look straight at the camera",
    "turn_left": "Turn your head toward the left side of the screen",
    "turn_right": "Turn your head toward the right side of the screen",
    "look_up": "Tilt your chin slightly upward",
    "look_down": "Tilt your chin slightly downward",
}

HORIZONTAL_ACTIONS = ("turn_left", "turn_right")
VERTICAL_ACTIONS = ("look_up", "look_down")
ALL_ACTIONS = HORIZONTAL_ACTIONS + VERTICAL_ACTIONS


class LivenessCheckError(Exception):
    def __init__(
        self,
        reason: str,
        status_code: int = 422,
        user_message: Optional[str] = None,
    ):
        super().__init__(reason)
        self.reason = reason
        self.status_code = status_code
        self.user_message = user_message


@dataclass
class FrameAnalysis:
    step: str
    sha256: str
    dhash: int
    yaw_ratio: float
    pitch_ratio: float
    blur_var: float
    pad_real_prob: float
    pad_label_idx: int
    embedding: np.ndarray


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def ensure_liveness_models(models_dir: Path = MODELS_DIR, verbose: bool = False) -> None:
    """Download any missing/corrupt ONNX liveness models using unique temp files and SHA-256 checks."""
    models_dir.mkdir(parents=True, exist_ok=True)
    missing_items = []
    for item in LIVENESS_MODELS:
        expected_sha = item.get("sha256")
        if not expected_sha:
            raise RuntimeError(f"Missing pinned SHA-256 checksum for {item['filename']}")

        dest = models_dir / item["filename"]
        if dest.exists() and dest.stat().st_size >= 10_000:
            if _sha256_file(dest) != expected_sha:
                if verbose:
                    print(f"[warn] Checksum mismatch for {dest.name}; re-downloading.")
                dest.unlink(missing_ok=True)
                missing_items.append(item)
            elif verbose:
                print(f"[ok] {dest.name} already present.")
        else:
            missing_items.append(item)

    if not missing_items:
        return

    with httpx.Client(follow_redirects=True, timeout=120.0) as client:
        for item in missing_items:
            dest = models_dir / item["filename"]
            expected_sha = item["sha256"]
            if verbose:
                print(f"[download] {item['filename']}...")

            tmp_path: Optional[Path] = None
            try:
                with tempfile.NamedTemporaryFile(
                    dir=models_dir,
                    prefix=f".{dest.name}.",
                    suffix=".part",
                    delete=False,
                ) as tmp_fh:
                    tmp_path = Path(tmp_fh.name)
                    digest = hashlib.sha256()
                    total_bytes = 0
                    with client.stream("GET", item["url"]) as resp:
                        resp.raise_for_status()
                        for chunk in resp.iter_bytes(chunk_size=1024 * 256):
                            tmp_fh.write(chunk)
                            digest.update(chunk)
                            total_bytes += len(chunk)

                actual_sha = digest.hexdigest()
                if total_bytes < 10_000:
                    raise RuntimeError(f"Downloaded model '{item['filename']}' was unexpectedly small.")
                if actual_sha != expected_sha:
                    raise RuntimeError(
                        f"SHA-256 mismatch for {item['filename']}: expected {expected_sha}, got {actual_sha}"
                    )

                os.replace(tmp_path, dest)
                tmp_path = None
                if verbose:
                    print(f"[saved] {dest} ({dest.stat().st_size / (1024 * 1024):.2f} MB)")
            except Exception:
                if tmp_path is not None:
                    tmp_path.unlink(missing_ok=True)
                raise


def generate_challenge_steps() -> List[str]:
    """Generate ['center', action_1, action_2] including at least one 3D yaw turn."""
    yaw_action = secrets.choice(HORIZONTAL_ACTIONS)
    remaining = [a for a in ALL_ACTIONS if a != yaw_action]
    second_action = secrets.choice(remaining)
    actions = [yaw_action, second_action]
    if secrets.randbelow(2) == 1:
        actions.reverse()
    return ["center", actions[0], actions[1]]


def format_challenge_prompts(steps: List[str]) -> List[Dict[str, str]]:
    return [{"step": s, "label": STEP_PROMPTS.get(s, s)} for s in steps]


def _probe_image_dimensions(raw_bytes: bytes) -> Optional[Tuple[str, int, int]]:
    """Inspect JPEG/PNG/WebP headers to get (format, width, height) before decoding pixels."""
    if len(raw_bytes) < 24:
        return None

    # PNG
    if raw_bytes[:8] == b"\x89PNG\r\n\x1a\n" and raw_bytes[12:16] == b"IHDR":
        width, height = struct.unpack(">II", raw_bytes[16:24])
        return "png", width, height

    # WebP (VP8, VP8L, VP8X)
    if len(raw_bytes) >= 30 and raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP":
        chunk = raw_bytes[12:16]
        if chunk == b"VP8 " and raw_bytes[23:26] == b"\x9d\x01\x2a":
            width = struct.unpack("<H", raw_bytes[26:28])[0] & 0x3FFF
            height = struct.unpack("<H", raw_bytes[28:30])[0] & 0x3FFF
            return "webp", width, height
        if chunk == b"VP8L" and raw_bytes[20] == 0x2F:
            bits = struct.unpack("<I", raw_bytes[21:25])[0]
            width = (bits & 0x3FFF) + 1
            height = ((bits >> 14) & 0x3FFF) + 1
            return "webp", width, height
        if chunk == b"VP8X":
            width = int.from_bytes(raw_bytes[24:27], "little") + 1
            height = int.from_bytes(raw_bytes[27:30], "little") + 1
            return "webp", width, height
        return None

    # JPEG
    if raw_bytes[:2] == b"\xff\xd8":
        pos = 2
        n = len(raw_bytes)
        while pos < n:
            while pos < n and raw_bytes[pos] != 0xFF:
                pos += 1
            while pos < n and raw_bytes[pos] == 0xFF:
                pos += 1
            if pos >= n:
                break
            marker = raw_bytes[pos]
            pos += 1
            if marker in (0xD8, 0xD9, 0x01) or (0xD0 <= marker <= 0xD7):
                if marker == 0xD9:
                    break
                continue
            if marker == 0xDA:  # Start of Scan
                break
            if pos + 2 > n:
                break
            seg_len = struct.unpack(">H", raw_bytes[pos : pos + 2])[0]
            if seg_len < 2 or pos + seg_len > n:
                break
            if marker in (
                0xC0, 0xC1, 0xC2, 0xC3,
                0xC5, 0xC6, 0xC7,
                0xC9, 0xCA, 0xCB,
                0xCD, 0xCE, 0xCF,
            ):
                if seg_len < 7:
                    break
                height, width = struct.unpack(">HH", raw_bytes[pos + 3 : pos + 7])
                return "jpeg", width, height
            pos += seg_len
        return None

    return None


def _select_decode_flag(fmt: str, width: int, height: int) -> Tuple[int, int]:
    """Return (cv2_flag, area_divisor) so large JPEGs decode at 1/4 or 1/16 memory."""
    if fmt == "jpeg":
        longest = max(width, height)
        if longest > MAX_IMAGE_DIM * 4:
            return cv2.IMREAD_REDUCED_COLOR_4, 16
        if longest > MAX_IMAGE_DIM * 2:
            return cv2.IMREAD_REDUCED_COLOR_2, 4
    return cv2.IMREAD_COLOR, 1


def _decode_and_resize(raw_bytes: bytes, label: str, max_bytes: int = MAX_IMAGE_BYTES) -> np.ndarray:
    if not raw_bytes:
        raise LivenessCheckError(f"Empty image for '{label}'")
    if len(raw_bytes) > max_bytes:
        raise LivenessCheckError(f"Image '{label}' exceeded size limit", status_code=413)

    probed = _probe_image_dimensions(raw_bytes)
    if probed is None:
        user_msg = (
            "Your profile photo format could not be read. Upload a JPEG or PNG profile picture and try again."
            if label == "avatar"
            else None
        )
        raise LivenessCheckError(
            f"Unsupported or invalid image format for '{label}' (expected JPEG, PNG, or WebP)",
            user_message=user_msg,
        )

    fmt, raw_w, raw_h = probed
    flag, area_divisor = _select_decode_flag(fmt, raw_w, raw_h)
    raw_pixels = raw_w * raw_h
    effective_pixels = (raw_pixels + area_divisor - 1) // area_divisor

    if (
        raw_w <= 0
        or raw_h <= 0
        or raw_w > MAX_RAW_DIMENSION
        or raw_h > MAX_RAW_DIMENSION
        or raw_pixels > MAX_DECODED_PIXELS
        or effective_pixels > MAX_UNREDUCED_PIXELS
    ):
        user_msg = (
            "Your profile photo resolution is too large. Re-upload a smaller profile picture and try again."
            if label == "avatar"
            else "Captured image resolution is too large. Please retry with the in-app camera."
        )
        raise LivenessCheckError(
            f"Image '{label}' dimensions too large ({raw_w}x{raw_h}, fmt={fmt}, effective_px={effective_pixels})",
            status_code=413,
            user_message=user_msg,
        )

    arr = np.frombuffer(raw_bytes, dtype=np.uint8)
    img = cv2.imdecode(arr, flag)
    if img is None or img.size == 0:
        raise LivenessCheckError(f"Could not decode image for '{label}'")

    h, w = img.shape[:2]
    if (w * h) > MAX_UNREDUCED_PIXELS:
        raise LivenessCheckError(
            f"Decoded image '{label}' exceeded pixel limit ({w}x{h})",
            status_code=413,
        )

    longest = max(h, w)
    if longest > MAX_IMAGE_DIM:
        scale = MAX_IMAGE_DIM / float(longest)
        img = cv2.resize(
            img,
            (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
            interpolation=cv2.INTER_AREA,
        )
    return img


def _decode_optional(raw_bytes: bytes, max_bytes: int = 10 * 1024 * 1024) -> Optional[np.ndarray]:
    if not raw_bytes or len(raw_bytes) > max_bytes:
        return None
    probed = _probe_image_dimensions(raw_bytes)
    if probed is None:
        return None
    fmt, raw_w, raw_h = probed
    flag, area_divisor = _select_decode_flag(fmt, raw_w, raw_h)
    raw_pixels = raw_w * raw_h
    effective_pixels = (raw_pixels + area_divisor - 1) // area_divisor
    if (
        raw_w <= 0
        or raw_h <= 0
        or raw_w > MAX_RAW_DIMENSION
        or raw_h > MAX_RAW_DIMENSION
        or raw_pixels > MAX_DECODED_PIXELS
        or effective_pixels > MAX_UNREDUCED_PIXELS
    ):
        return None

    arr = np.frombuffer(raw_bytes, dtype=np.uint8)
    img = cv2.imdecode(arr, flag)
    if img is None or img.size == 0:
        return None

    h, w = img.shape[:2]
    if (w * h) > MAX_UNREDUCED_PIXELS:
        return None

    longest = max(h, w)
    if longest > MAX_IMAGE_DIM:
        scale = MAX_IMAGE_DIM / float(longest)
        img = cv2.resize(
            img,
            (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
            interpolation=cv2.INTER_AREA,
        )
    return img


def _compute_dhash(img_bgr: np.ndarray) -> int:
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
    small = cv2.resize(gray, (9, 8), interpolation=cv2.INTER_AREA)
    diff = small[:, 1:] > small[:, :-1]
    bits = 0
    for val in diff.flatten():
        bits = (bits << 1) | int(val)
    return bits


def _hamming_distance(a: int, b: int) -> int:
    return (a ^ b).bit_count()


def _softmax(logits: np.ndarray) -> np.ndarray:
    shifted = logits - np.max(logits, axis=1, keepdims=True)
    exp_vals = np.exp(shifted)
    return exp_vals / np.sum(exp_vals, axis=1, keepdims=True)


def _get_silent_face_box(
    src_w: int,
    src_h: int,
    bbox_xywh: Tuple[float, float, float, float],
    target_scale: float,
) -> Tuple[int, int, int, int]:
    """Match Silent-Face-Anti-Spoofing's box-shifting crop so edge faces aren't squashed."""
    x, y, box_w, box_h = bbox_xywh
    scale = min((src_h - 1) / max(box_h, 1.0), (src_w - 1) / max(box_w, 1.0), target_scale)

    new_w = box_w * scale
    new_h = box_h * scale
    cx = x + box_w / 2.0
    cy = y + box_h / 2.0

    left_top_x = cx - new_w / 2.0
    left_top_y = cy - new_h / 2.0
    right_bottom_x = cx + new_w / 2.0
    right_bottom_y = cy + new_h / 2.0

    if left_top_x < 0:
        right_bottom_x -= left_top_x
        left_top_x = 0.0
    if left_top_y < 0:
        right_bottom_y -= left_top_y
        left_top_y = 0.0
    if right_bottom_x > src_w - 1:
        left_top_x -= right_bottom_x - (src_w - 1)
        right_bottom_x = float(src_w - 1)
    if right_bottom_y > src_h - 1:
        left_top_y -= right_bottom_y - (src_h - 1)
        right_bottom_y = float(src_h - 1)

    return (
        max(0, int(left_top_x)),
        max(0, int(left_top_y)),
        min(src_w - 1, int(right_bottom_x)),
        min(src_h - 1, int(right_bottom_y)),
    )


def _crop_for_pad(
    image_bgr: np.ndarray,
    bbox_xywh: Tuple[float, float, float, float],
    target_scale: float,
) -> np.ndarray:
    src_h, src_w = image_bgr.shape[:2]
    x1, y1, x2, y2 = _get_silent_face_box(src_w, src_h, bbox_xywh, target_scale)
    crop = image_bgr[y1 : y2 + 1, x1 : x2 + 1]
    if crop.size == 0:
        raise LivenessCheckError("Invalid face crop for anti-spoofing")
    resized = cv2.resize(crop, (80, 80), interpolation=cv2.INTER_LINEAR)
    tensor = np.transpose(resized.astype(np.float32), (2, 0, 1))
    return np.expand_dims(tensor, axis=0)


def _face_blur_variance(img_bgr: np.ndarray, face: np.ndarray) -> float:
    h, w = img_bgr.shape[:2]
    x1 = max(0, int(face[0]))
    y1 = max(0, int(face[1]))
    x2 = min(w, int(face[0] + face[2]))
    y2 = min(h, int(face[1] + face[3]))
    roi = img_bgr[y1:y2, x1:x2]
    gray = cv2.cvtColor(roi if roi.size > 0 else img_bgr, cv2.COLOR_BGR2GRAY)
    return float(cv2.Laplacian(gray, cv2.CV_64F).var())


class _LivenessEngine:
    def __init__(self, models_dir: Path = MODELS_DIR) -> None:
        self._load_lock = threading.Lock()
        self._infer_lock = threading.Lock()
        self._models_dir = models_dir
        self._detector = None
        self._recognizer = None
        self._pad_v2 = None
        self._pad_v1se = None

    def _is_loaded(self) -> bool:
        return (
            self._detector is not None
            and self._recognizer is not None
            and self._pad_v2 is not None
            and self._pad_v1se is not None
        )

    def ensure_ready(self) -> None:
        """Atomically load all 4 ONNX models or raise LivenessCheckError(503)."""
        if self._is_loaded():
            return

        with self._load_lock:
            if self._is_loaded():
                return

            yunet_path = self._models_dir / "face_detection_yunet_2023mar.onnx"
            sface_path = self._models_dir / "face_recognition_sface_2021dec.onnx"
            pad_v2_path = self._models_dir / "MiniFASNetV2.onnx"
            pad_v1se_path = self._models_dir / "MiniFASNetV1SE.onnx"
            required_paths = (yunet_path, sface_path, pad_v2_path, pad_v1se_path)

            missing = [
                p.name for p in required_paths if not p.exists() or p.stat().st_size < 10_000
            ]
            if missing and AUTO_DOWNLOAD_LIVENESS_MODELS:
                try:
                    ensure_liveness_models(self._models_dir, verbose=True)
                except Exception as exc:
                    raise LivenessCheckError(
                        f"Failed to provision ONNX liveness models: {exc}",
                        status_code=503,
                    ) from exc
                missing = [
                    p.name for p in required_paths if not p.exists() or p.stat().st_size < 10_000
                ]

            if missing:
                raise LivenessCheckError(
                    f"Missing ONNX liveness models: {', '.join(missing)}",
                    status_code=503,
                )

            if not hasattr(cv2, "FaceDetectorYN") or not hasattr(cv2, "FaceRecognizerSF"):
                raise LivenessCheckError(
                    "OpenCV build lacks FaceDetectorYN / FaceRecognizerSF",
                    status_code=503,
                )

            try:
                import onnxruntime as ort
            except ImportError as exc:
                raise LivenessCheckError(
                    "onnxruntime is not installed on the server",
                    status_code=503,
                ) from exc

            # Load into local variables first so a partial failure never leaves the engine half-initialized
            try:
                detector = cv2.FaceDetectorYN.create(
                    str(yunet_path),
                    "",
                    (320, 320),
                    score_threshold=MIN_FACE_SCORE,
                    nms_threshold=0.3,
                    top_k=10,
                )
                recognizer = cv2.FaceRecognizerSF.create(str(sface_path), "")

                sess_opts = ort.SessionOptions()
                sess_opts.intra_op_num_threads = 1
                sess_opts.inter_op_num_threads = 1

                pad_v2 = ort.InferenceSession(
                    str(pad_v2_path), sess_options=sess_opts, providers=["CPUExecutionProvider"]
                )
                pad_v1se = ort.InferenceSession(
                    str(pad_v1se_path), sess_options=sess_opts, providers=["CPUExecutionProvider"]
                )
            except Exception as exc:
                raise LivenessCheckError(
                    f"Failed to initialize ONNX liveness models: {exc}",
                    status_code=503,
                ) from exc

            self._detector = detector
            self._recognizer = recognizer
            self._pad_v2 = pad_v2
            self._pad_v1se = pad_v1se

    def _detect_faces_with_rotation(
        self, img_bgr: np.ndarray
    ) -> Tuple[Optional[np.ndarray], Optional[np.ndarray]]:
        rotations = (
            None,
            cv2.ROTATE_90_CLOCKWISE,
            cv2.ROTATE_90_COUNTERCLOCKWISE,
            cv2.ROTATE_180,
        )
        for rot in rotations:
            candidate = img_bgr if rot is None else cv2.rotate(img_bgr, rot)
            h, w = candidate.shape[:2]
            self._detector.setInputSize((w, h))
            _, faces = self._detector.detect(candidate)
            if faces is not None and len(faces) > 0:
                return candidate, faces
        return None, None

    def _detect_single_face(
        self,
        img_bgr: np.ndarray,
        label: str,
        enforce_min_size: bool = True,
        allow_multiple_pick_largest: bool = False,
    ) -> Tuple[np.ndarray, np.ndarray]:
        oriented, faces = self._detect_faces_with_rotation(img_bgr)
        if oriented is None or faces is None or len(faces) == 0:
            user_msg = (
                "No clear face was detected in your profile photo. Please upload a clearer front-facing profile picture and try again."
                if label == "avatar"
                else None
            )
            raise LivenessCheckError(f"No face detected in '{label}'", user_message=user_msg)

        if len(faces) > 1:
            if allow_multiple_pick_largest:
                face = max(faces, key=lambda f: float(f[2]) * float(f[3]))
            else:
                raise LivenessCheckError(
                    f"Multiple faces ({len(faces)}) detected in '{label}'",
                    user_message="Multiple faces detected in frame. Make sure only you are visible in the camera.",
                )
        else:
            face = faces[0]

        box_w, box_h = float(face[2]), float(face[3])
        if enforce_min_size and (box_w < MIN_FACE_SIZE_PX or box_h < MIN_FACE_SIZE_PX):
            raise LivenessCheckError(
                f"Face too small in '{label}' ({box_w:.0f}x{box_h:.0f}px < {MIN_FACE_SIZE_PX}px)",
                user_message="Move slightly closer so your face fills the guide oval.",
            )

        eye_mid_y = (float(face[5]) + float(face[7])) / 2.0
        mouth_mid_y = (float(face[11]) + float(face[13])) / 2.0
        if mouth_mid_y <= eye_mid_y:
            user_msg = (
                "Your profile photo appears upside down or rotated. Upload an upright profile picture and try again."
                if label == "avatar"
                else None
            )
            raise LivenessCheckError(f"Face is not upright in '{label}'", user_message=user_msg)

        return oriented, face

    def _run_pad_ensemble(self, img_bgr: np.ndarray, face: np.ndarray) -> Tuple[int, float]:
        bbox = (float(face[0]), float(face[1]), float(face[2]), float(face[3]))

        inp_v2 = _crop_for_pad(img_bgr, bbox, target_scale=2.7)
        in_name_v2 = self._pad_v2.get_inputs()[0].name
        probs_v2 = _softmax(self._pad_v2.run(None, {in_name_v2: inp_v2})[0])

        inp_v1 = _crop_for_pad(img_bgr, bbox, target_scale=4.0)
        in_name_v1 = self._pad_v1se.get_inputs()[0].name
        probs_v1 = _softmax(self._pad_v1se.run(None, {in_name_v1: inp_v1})[0])

        avg_probs = (probs_v2 + probs_v1) / 2.0
        label_idx = int(np.argmax(avg_probs[0]))
        real_prob = float(avg_probs[0, 1])
        return label_idx, real_prob

    def _extract_pose_ratios(self, face: np.ndarray) -> Tuple[float, float]:
        re_x, re_y = float(face[4]), float(face[5])
        le_x, le_y = float(face[6]), float(face[7])
        nose_x, nose_y = float(face[8]), float(face[9])
        rm_y, lm_y = float(face[11]), float(face[13])

        eye_min_x = min(re_x, le_x)
        eye_max_x = max(re_x, le_x)
        eye_dx = max(eye_max_x - eye_min_x, 1.0)
        yaw_ratio = (nose_x - eye_min_x) / eye_dx

        eye_mid_y = (re_y + le_y) / 2.0
        mouth_mid_y = (rm_y + lm_y) / 2.0
        face_v = max(mouth_mid_y - eye_mid_y, 1.0)
        pitch_ratio = (nose_y - eye_mid_y) / face_v
        return yaw_ratio, pitch_ratio

    def _extract_embedding(self, img_bgr: np.ndarray, face: np.ndarray) -> np.ndarray:
        aligned = self._recognizer.alignCrop(img_bgr, face)
        return self._recognizer.feature(aligned)

    def _cosine_similarity(self, feat_a: np.ndarray, feat_b: np.ndarray) -> float:
        return float(self._recognizer.match(feat_a, feat_b, cv2.FaceRecognizerSF_FR_COSINE))

    def verify_challenge(
        self,
        expected_steps: List[str],
        frames_bytes: List[bytes],
        avatar_bytes: bytes,
        gallery_photos: Optional[List[Tuple[str, bytes]]] = None,
    ) -> Dict[str, object]:
        if len(expected_steps) != len(frames_bytes) or len(expected_steps) < 3:
            raise LivenessCheckError("Frame count did not match challenge steps")
        if expected_steps[0] != "center":
            raise LivenessCheckError("Challenge sequence did not start with 'center'")

        self.ensure_ready()

        # Acquire lock before decoding so only one image is decoded in RAM across all concurrent requests
        acquired = self._infer_lock.acquire(timeout=INFERENCE_LOCK_TIMEOUT_SECONDS)
        if not acquired:
            raise LivenessCheckError(
                "Liveness inference lock timed out due to high traffic",
                status_code=503,
                user_message="Verification server is busy right now. Please tap Verify again in a moment.",
            )

        try:
            # Decode and analyze selfie frames one at a time, releasing each decoded array immediately
            analyses: List[FrameAnalysis] = []
            for step, raw in zip(expected_steps, frames_bytes):
                img = _decode_and_resize(raw, step, max_bytes=MAX_IMAGE_BYTES)
                try:
                    oriented, face = self._detect_single_face(img, step, enforce_min_size=True)
                    blur_var = _face_blur_variance(oriented, face)
                    pad_label_idx, pad_real_prob = self._run_pad_ensemble(oriented, face)
                    yaw_ratio, pitch_ratio = self._extract_pose_ratios(face)
                    embedding = self._extract_embedding(oriented, face)
                    dhash = _compute_dhash(oriented)
                finally:
                    del img

                analyses.append(
                    FrameAnalysis(
                        step=step,
                        sha256=hashlib.sha256(raw).hexdigest(),
                        dhash=dhash,
                        yaw_ratio=yaw_ratio,
                        pitch_ratio=pitch_ratio,
                        blur_var=blur_var,
                        pad_real_prob=pad_real_prob,
                        pad_label_idx=pad_label_idx,
                        embedding=embedding,
                    )
                )

            # 1. Reject byte-identical or perceptually near-duplicate frames
            for i in range(len(analyses)):
                for j in range(i + 1, len(analyses)):
                    if analyses[i].sha256 == analyses[j].sha256:
                        raise LivenessCheckError(
                            f"Duplicate bytes between '{analyses[i].step}' and '{analyses[j].step}'"
                        )
                    dist = _hamming_distance(analyses[i].dhash, analyses[j].dhash)
                    if dist < DHASH_MIN_HAMMING:
                        raise LivenessCheckError(
                            f"Near-duplicate frames ({analyses[i].step}/{analyses[j].step}, dhash={dist})"
                        )

            # 2. Check sharpness on center frame
            center = analyses[0]
            if center.blur_var < MIN_CENTER_BLUR_VAR:
                raise LivenessCheckError(
                    f"Center frame too blurry/dark (var={center.blur_var:.2f})"
                )

            # 3. Passive anti-spoofing (MiniFASNetV2 + MiniFASNetV1SE) on every frame
            for item in analyses:
                if item.pad_label_idx != 1 or item.pad_real_prob < PAD_REAL_THRESHOLD:
                    raise LivenessCheckError(
                        f"PAD failed on '{item.step}' (label={item.pad_label_idx}, real_prob={item.pad_real_prob:.4f})"
                    )

            # 4. 3D nose-parallax pose verification against server-issued challenge steps
            if not (CENTER_YAW_MIN <= center.yaw_ratio <= CENTER_YAW_MAX):
                raise LivenessCheckError(
                    f"Center frame not frontal (yaw_ratio={center.yaw_ratio:.4f})"
                )

            for item in analyses[1:]:
                yaw_delta = item.yaw_ratio - center.yaw_ratio
                pitch_delta = item.pitch_ratio - center.pitch_ratio

                if item.step == "turn_left" and yaw_delta > -YAW_DELTA_MIN:
                    raise LivenessCheckError(f"Failed 'turn_left' (yaw_delta={yaw_delta:.4f})")
                elif item.step == "turn_right" and yaw_delta < YAW_DELTA_MIN:
                    raise LivenessCheckError(f"Failed 'turn_right' (yaw_delta={yaw_delta:.4f})")
                elif item.step == "look_up" and pitch_delta > -PITCH_DELTA_MIN:
                    raise LivenessCheckError(f"Failed 'look_up' (pitch_delta={pitch_delta:.4f})")
                elif item.step == "look_down" and pitch_delta < PITCH_DELTA_MIN:
                    raise LivenessCheckError(f"Failed 'look_down' (pitch_delta={pitch_delta:.4f})")

            # 5. Cross-frame identity continuity
            cross_scores: List[float] = []
            for item in analyses[1:]:
                sim = self._cosine_similarity(center.embedding, item.embedding)
                cross_scores.append(sim)
                if sim < SFACE_TURN_CONSISTENCY_THRESHOLD:
                    raise LivenessCheckError(
                        f"Turn frame '{item.step}' identity mismatch (sim={sim:.4f})"
                    )

            # 6. Profile avatar match (decoded only after liveness checks pass)
            avatar_img = _decode_and_resize(avatar_bytes, "avatar", max_bytes=10 * 1024 * 1024)
            try:
                avatar_oriented, avatar_face = self._detect_single_face(
                    avatar_img,
                    "avatar",
                    enforce_min_size=False,
                    allow_multiple_pick_largest=True,
                )
                avatar_emb = self._extract_embedding(avatar_oriented, avatar_face)
            finally:
                del avatar_img

            avatar_similarity = self._cosine_similarity(center.embedding, avatar_emb)
            if avatar_similarity < SFACE_AVATAR_MATCH_THRESHOLD:
                raise LivenessCheckError(
                    f"Avatar similarity {avatar_similarity:.4f} below {SFACE_AVATAR_MATCH_THRESHOLD}"
                )

            # 7. Match optional gallery photos incrementally (one decoded image in memory at a time)
            matched_photo_ids: List[str] = []
            for pid, p_bytes in (gallery_photos or [])[:MAX_GALLERY_PHOTOS]:
                p_img = _decode_optional(p_bytes)
                if p_img is None:
                    continue
                try:
                    p_oriented, p_faces = self._detect_faces_with_rotation(p_img)
                    if p_oriented is None or p_faces is None:
                        continue
                    best_sim = max(
                        self._cosine_similarity(
                            center.embedding, self._extract_embedding(p_oriented, f)
                        )
                        for f in p_faces
                    )
                    if best_sim >= SFACE_AVATAR_MATCH_THRESHOLD:
                        matched_photo_ids.append(pid)
                finally:
                    del p_img

            return {
                "verified": True,
                "min_pad_real_prob": round(min(a.pad_real_prob for a in analyses), 4),
                "min_cross_frame_similarity": round(min(cross_scores), 4),
                "avatar_similarity": round(avatar_similarity, 4),
                "matched_photo_ids": matched_photo_ids,
            }
        finally:
            self._infer_lock.release()


_ENGINE = _LivenessEngine()


def ensure_liveness_ready() -> None:
    _ENGINE.ensure_ready()


def verify_liveness_challenge(
    expected_steps: List[str],
    frames_bytes: List[bytes],
    avatar_bytes: bytes,
    gallery_photos: Optional[List[Tuple[str, bytes]]] = None,
) -> Dict[str, object]:
    return _ENGINE.verify_challenge(
        expected_steps=expected_steps,
        frames_bytes=frames_bytes,
        avatar_bytes=avatar_bytes,
        gallery_photos=gallery_photos,
    )