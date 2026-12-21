"""
Cloud Render Worker cho AI Movie Translator.
- Tải video CÔNG KHAI, KHÔNG DRM từ link phim (Bilibili miễn phí, YouTube, Douyin khi không bị chặn, link .mp4/.m3u8...) bằng yt-dlp mà không cần tài khoản.
- Hỗ trợ tùy chọn cookie cá nhân (biến môi trường YTDLP_COOKIES_TXT trong GitHub Secrets) cho nền tảng không DRM cho phép tải chất lượng cao hơn bằng tài khoản của chính bạn.
- Không vượt DRM, không vượt tường phí VIP.
- Cắt đoạn 3 phút theo clipStartSec/clipEndSec, upload video gốc lên Backblaze B2 để người dùng có thể bấm "Dịch AI từ file đã lưu trên B2" và chỉnh sửa riêng Phụ đề & Giọng đọc.
- Khi đã có subtitle_cues, tạo giọng đọc Edge-TTS (ưu tiên voiceScriptOverrides nếu người dùng đã tách riêng lời đọc!), trộn âm thanh, chèn phụ đề ASS và upload MP4 thành phẩm lên Backblaze B2.
"""

from __future__ import annotations

import asyncio
import base64
import os
import subprocess
import tempfile
from pathlib import Path
from typing import Any

import boto3
import edge_tts
import requests

SUPABASE_URL = os.environ["SUPABASE_URL"].rstrip("/")
SUPABASE_SERVICE_ROLE_KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
B2_ENDPOINT = os.environ["B2_ENDPOINT"]
B2_BUCKET = os.environ["B2_BUCKET"]
B2_ACCESS_KEY_ID = os.environ["B2_ACCESS_KEY_ID"]
B2_SECRET_ACCESS_KEY = os.environ["B2_SECRET_ACCESS_KEY"]
JOB_ID = os.environ.get("JOB_ID", "").strip()
YTDLP_COOKIES_TXT = os.environ.get("YTDLP_COOKIES_TXT", "").strip()
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "").strip()

EMOTION_STYLE_MAP: dict[str, str] = {
    "auto": "Natural, expressive Vietnamese movie dubbing actor, clear emotion and natural pauses",
    "warm": "Warm, gentle, tender romantic drama voice acting in Vietnamese with soft breathy pauses",
    "dramatic": "Dramatic, intense cinema voice actor delivering emotional emphasis and suspense in Vietnamese",
    "sad": "Soft, sorrowful, heartbroken movie dubbing tone in Vietnamese with slower emotional pacing",
    "angry": "Firm, stern, angry confrontation voice acting in Vietnamese, powerful projection",
    "whisper": "Low, hushed, mysterious whispered movie voiceover in Vietnamese",
    "excited": "Bright, cheerful, energetic Vietnamese dubbing performance",
    "historical": "Noble, dignified historical period drama voice acting in Vietnamese with resonant cadence",
}

SB_HEADERS = {
    "apikey": SUPABASE_SERVICE_ROLE_KEY,
    "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}",
    "Content-Type": "application/json",
    "Prefer": "return=representation",
}


def sb_update_job(job_id: str, patch: dict[str, Any]) -> None:
    url = f"{SUPABASE_URL}/rest/v1/episode_jobs?id=eq.{job_id}"
    resp = requests.patch(url, headers=SB_HEADERS, json=patch, timeout=30)
    resp.raise_for_status()


def sb_fetch_job(job_id: str) -> dict[str, Any] | None:
    if job_id:
        url = (
            f"{SUPABASE_URL}/rest/v1/episode_jobs"
            f"?id=eq.{job_id}&select=*,subtitle_cues(*)"
        )
    else:
        url = (
            f"{SUPABASE_URL}/rest/v1/episode_jobs"
            f"?status=in.(Pending,Rendering)&order=updated_at.asc&limit=1"
            f"&select=*,subtitle_cues(*)"
        )
    resp = requests.get(url, headers=SB_HEADERS, timeout=30)
    resp.raise_for_status()
    rows = resp.json()
    return rows[0] if rows else None


def get_s3_client():
    return boto3.client(
        "s3",
        endpoint_url=B2_ENDPOINT if B2_ENDPOINT.startswith("http") else f"https://{B2_ENDPOINT}",
        aws_access_key_id=B2_ACCESS_KEY_ID,
        aws_secret_access_key=B2_SECRET_ACCESS_KEY,
    )


def run_cmd(cmd: list[str]) -> None:
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(
            f"Lệnh thất bại ({' '.join(cmd[:3])}): {proc.stderr[-600:]}"
        )


def download_public_video(
    source_url: str,
    dest_path: Path,
    work_dir: Path,
) -> Path:
    """Tải video công khai không DRM bằng yt-dlp (không cần đăng nhập)."""
    cmd = [
        "yt-dlp",
        "--no-playlist",
        "--no-warnings",
        "--merge-output-format",
        "mp4",
        "-f",
        "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b",
        "-o",
        str(dest_path),
    ]
    if YTDLP_COOKIES_TXT:
        cookie_file = work_dir / "cookies.txt"
        cookie_file.write_text(YTDLP_COOKIES_TXT, encoding="utf-8")
        cmd.extend(["--cookies", str(cookie_file)])

    cmd.append(source_url)
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or "").strip()
        if "DRM" in err.upper() or "WIDEVINE" in err.upper():
            raise RuntimeError(
                "Video này có mã hóa DRM (thường gặp trên tập VIP iQIYI/Youku/Tencent). "
                "Hệ thống không hỗ trợ vượt DRM; hãy tải file MP4 hợp pháp bạn có quyền sử dụng."
            )
        if "LOGIN" in err.upper() or "COOKIE" in err.upper() or "403" in err:
            raise RuntimeError(
                "Trang nguồn yêu cầu đăng nhập hoặc chặn IP máy chủ. "
                "Nếu bạn có tài khoản hợp lệ trên nền tảng không DRM (như Bilibili), "
                "có thể cấu hình secret YTDLP_COOKIES_TXT trên GitHub hoặc tải file MP4 từ máy."
            )
        raise RuntimeError(f"yt-dlp không tải được link công khai: {err[-500:]}")

    if dest_path.exists():
        return dest_path
    candidates = list(work_dir.glob("raw_download*.mp4"))
    if candidates:
        return candidates[0]
    raise RuntimeError("Không tìm thấy file MP4 sau khi yt-dlp hoàn tất.")


def trim_video(
    src_path: Path,
    out_path: Path,
    clip_start: float | None,
    clip_end: float | None,
) -> Path:
    if clip_start is None and clip_end is None:
        return src_path
    start = max(0.0, float(clip_start or 0))
    end = float(clip_end or 0)
    if start == 0 and end <= 0:
        return src_path
    cmd = ["ffmpeg", "-y", "-ss", f"{start:.2f}", "-i", str(src_path)]
    if end > start:
        cmd.extend(["-t", f"{end - start:.2f}"])
    cmd.extend(["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-c:a", "aac", "-b:a", "128k", str(out_path)])
    run_cmd(cmd)
    return out_path


def format_ass_time(sec: float) -> str:
    total_cs = round(max(0.0, sec) * 100)
    h = total_cs // 360_000
    m = (total_cs % 360_000) // 6_000
    s = (total_cs % 6_000) // 100
    cs = total_cs % 100
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def escape_ass(text: str) -> str:
    return (
        text.replace("\\", "\\\\")
        .replace("{", "\\{")
        .replace("}", "\\}")
        .replace("\r\n", "\\N")
        .replace("\n", "\\N")
    )


def build_ass_file(cues: list[dict[str, Any]], aspect: str, out_path: Path) -> None:
    is_landscape = aspect == "16:9"
    res_x, res_y = (1920, 1080) if is_landscape else (1080, 1920)
    margin_v = 50 if is_landscape else 180
    header = (
        "[Script Info]\n"
        "ScriptType: v4.00+\n"
        f"PlayResX: {res_x}\n"
        f"PlayResY: {res_y}\n"
        "WrapStyle: 0\n\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        f"Style: Default,DejaVu Sans,44,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,2,40,40,{margin_v},1\n\n"
        "[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )
    lines = []
    for c in cues:
        text = escape_ass((c.get("vietnamese_text") or "").strip())
        if not text:
            continue
        lines.append(
            f"Dialogue: 0,{format_ass_time(float(c['start_sec']))},"
            f"{format_ass_time(float(c['end_sec']))},Default,,0,0,0,,{text}"
        )
    out_path.write_text(header + "\n".join(lines) + "\n", encoding="utf-8")


def map_gemini_voice(voice_id: str | None, role: str) -> str:
    if voice_id and voice_id.startswith("gemini-"):
        raw = voice_id.replace("gemini-", "").replace("-Narrator", "")
        if raw in ("Puck", "Charon", "Kore", "Fenrir", "Zephyr"):
            return raw
    if role == "female":
        return "Kore"
    if role == "narrator":
        return "Charon"
    return "Charon"


def synthesize_gemini_tts_wav(
    text: str,
    voice_name: str,
    style_prompt: str,
    provider: str,
    out_wav: Path,
) -> bool:
    if not GEMINI_API_KEY:
        return False
    model = (
        "gemini-3.8-flash-tts"
        if provider == "gemini_drama"
        else "gemini-3.8-flash-lite-tts"
    )
    url = f"https://generativelanguage.googleapis.com/v1beta/interactions?key={GEMINI_API_KEY}"
    payload = {
        "model": model,
        "input": [
            {
                "type": "text",
                "text": text,
                "annotations": [
                    {
                        "type": "speech_metadata",
                        "style": style_prompt,
                    }
                ],
            }
        ],
        "response_format": {"type": "audio"},
        "generation_config": {
            "speech_config": [
                {
                    "language": "vi-VN",
                    "voice": voice_name,
                }
            ]
        },
        "store": False,
    }
    try:
        resp = requests.post(url, json=payload, timeout=60)
        if resp.status_code != 200:
            print(f"[Gemini TTS fallback -> Edge-TTS] HTTP {resp.status_code}: {resp.text[:220]}")
            return False
        data = resp.json()
        audio_b64 = (data.get("output_audio") or {}).get("data")
        if not audio_b64:
            print("[Gemini TTS fallback -> Edge-TTS] Không có dữ liệu output_audio.")
            return False
        out_wav.write_bytes(base64.b64decode(audio_b64))
        return True
    except Exception as exc:
        print(f"[Gemini TTS fallback -> Edge-TTS] Lỗi: {exc}")
        return False


def map_edge_voice(voice_id: str | None, role: str) -> str:
    if voice_id in ("vi-VN-NamMinhNeural", "vi-VN-HoaiMyNeural"):
        return voice_id
    if role == "female":
        return "vi-VN-HoaiMyNeural"
    return "vi-VN-NamMinhNeural"


async def synthesize_voice_track(
    cues: list[dict[str, Any]],
    vo_config: dict[str, Any],
    work_dir: Path,
    total_duration: float,
) -> Path:
    overrides: dict[str, str] = vo_config.get("voiceScriptOverrides") or {}
    emotion_overrides: dict[str, str] = vo_config.get("voiceEmotionOverrides") or {}
    tts_provider = str(vo_config.get("ttsProvider") or "gemini_lite")
    default_emotion = str(vo_config.get("voiceActingStyle") or "auto")
    rate_val = float(vo_config.get("speechRate") or 1.0)
    rate_pct = int(round((rate_val - 1.0) * 100))
    rate_str = f"{rate_pct:+d}%"

    segments: list[tuple[float, Path]] = []
    for idx, c in enumerate(cues, start=1):
        cue_id = str(c.get("id") or "")
        cue_idx_key = str(c.get("cue_index") or idx)
        # Ưu tiên lời đọc đã tách riêng (voiceScriptOverrides) trước chữ phụ đề
        spoken = (
            overrides.get(cue_id)
            or overrides.get(cue_idx_key)
            or c.get("vietnamese_text")
            or ""
        ).strip()
        if not spoken:
            continue
        role = c.get("speaker") or "male"
        chosen_id = (
            vo_config.get("femaleVoiceId")
            if role == "female"
            else vo_config.get("narratorVoiceId")
            if role == "narrator"
            else vo_config.get("maleVoiceId")
        )
        emotion_id = (
            emotion_overrides.get(cue_id)
            or emotion_overrides.get(cue_idx_key)
            or default_emotion
        )
        style_prompt = EMOTION_STYLE_MAP.get(emotion_id, EMOTION_STYLE_MAP["auto"])

        used_gemini = False
        if tts_provider in ("gemini_lite", "gemini_drama"):
            wav_path = work_dir / f"cue_{idx:04d}.wav"
            g_voice = map_gemini_voice(chosen_id, role)
            used_gemini = synthesize_gemini_tts_wav(
                spoken, g_voice, style_prompt, tts_provider, wav_path
            )
            if used_gemini:
                segments.append((max(0.0, float(c["start_sec"])), wav_path))

        if not used_gemini:
            voice = map_edge_voice(chosen_id, role)
            mp3_path = work_dir / f"cue_{idx:04d}.mp3"
            communicate = edge_tts.Communicate(spoken, voice, rate=rate_str)
            await communicate.save(str(mp3_path))
            segments.append((max(0.0, float(c["start_sec"])), mp3_path))

    out_wav = work_dir / "voice_full.wav"
    if not segments:
        run_cmd(
            [
                "ffmpeg",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "anullsrc=r=24000:cl=mono",
                "-t",
                f"{max(1.0, total_duration):.2f}",
                str(out_wav),
            ]
        )
        return out_wav

    inputs: list[str] = []
    filters: list[str] = []
    for i, (start_sec, seg_path) in enumerate(segments):
        delay_ms = int(round(start_sec * 1000))
        inputs.extend(["-i", str(seg_path)])
        filters.append(f"[{i}:a]adelay={delay_ms}|{delay_ms}[a{i}]")
    mix_inputs = "".join(f"[a{i}]" for i in range(len(segments)))
    filters.append(f"{mix_inputs}amix=inputs={len(segments)}:normalize=0[outa]")

    run_cmd(
        [
            "ffmpeg",
            "-y",
            *inputs,
            "-filter_complex",
            ";".join(filters),
            "-map",
            "[outa]",
            str(out_wav),
        ]
    )
    return out_wav


def main() -> None:
    job = sb_fetch_job(JOB_ID)
    if not job:
        print("Không tìm thấy tác vụ cần xử lý.")
        return

    job_id = job["id"]
    owner_id = job["owner_id"]
    source_url = (job.get("source_url") or "").strip()
    input_key = (job.get("input_storage_key") or "").strip()
    vo_config: dict[str, Any] = job.get("voiceover_config") or {}
    output_mode = job.get("output_mode") or "both"
    export_aspect = job.get("export_aspect") or "original"
    source_aspect = job.get("source_aspect") or "9:16"
    target_aspect = source_aspect if export_aspect == "original" else export_aspect
    cues = sorted(job.get("subtitle_cues") or [], key=lambda x: x.get("cue_index", 0))

    s3 = get_s3_client()

    with tempfile.TemporaryDirectory() as tmp:
        work_dir = Path(tmp)
        try:
            # Bước 1: Chuẩn bị file video nguồn (từ B2 hoặc tải công khai không tài khoản qua yt-dlp)
            local_video = work_dir / "source.mp4"
            if input_key:
                sb_update_job(job_id, {"status": "Rendering", "progress_percent": 15, "error_message": None})
                s3.download_file(B2_BUCKET, input_key, str(local_video))
            elif source_url:
                sb_update_job(job_id, {"status": "Uploading", "progress_percent": 15, "error_message": None})
                downloaded = download_public_video(source_url, work_dir / "raw_download.mp4", work_dir)
                trimmed = trim_video(
                    downloaded,
                    local_video,
                    vo_config.get("clipStartSec"),
                    vo_config.get("clipEndSec"),
                )
                local_video = trimmed
                # Lưu lên Backblaze B2 để người dùng xem trước & bấm Dịch AI ngay trong mục Dịch phim
                input_key = f"users/{owner_id}/jobs/{job_id}/input.mp4"
                s3.upload_file(
                    str(local_video),
                    B2_BUCKET,
                    input_key,
                    ExtraArgs={"ContentType": "video/mp4"},
                )
                sb_update_job(
                    job_id,
                    {
                        "input_storage_key": input_key,
                        "progress_percent": 45,
                        "error_message": None,
                    },
                )
            else:
                raise RuntimeError("Tác vụ không có file trên B2 và cũng không có link phim.")

            # Nếu chưa có phụ đề (chỉ mới tải link công khai về): dừng ở Pending để người dùng bấm Dịch AI & sửa riêng Phụ đề / Giọng đọc!
            if not cues:
                sb_update_job(
                    job_id,
                    {
                        "status": "Pending",
                        "progress_percent": 100,
                        "error_message": "Đã tải video công khai về B2! Mở tab Phụ đề trong Dịch phim rồi bấm 'Dịch AI từ file đã lưu trên B2'.",
                    },
                )
                print(f"Đã tải xong video nguồn cho job {job_id} -> {input_key}")
                return

            # Bước 2: Tạo phụ đề & giọng đọc Edge-TTS tách riêng
            sb_update_job(job_id, {"status": "Generating Voice", "progress_percent": 60})
            ass_path = work_dir / "subs.ass"
            build_ass_file(cues, target_aspect, ass_path)

            output_mp4 = work_dir / "output.mp4"
            voice_vol = max(0.1, min(1.5, float(vo_config.get("voiceVolume") or 92) / 100.0))
            orig_vol = max(0.0, min(1.0, float(vo_config.get("originalDialogueVolume") or 18) / 100.0))
            duration = float(job.get("duration_sec") or 180)

            vf_chain = f"subtitles={ass_path}"
            if output_mode == "vietsub":
                run_cmd(
                    [
                        "ffmpeg",
                        "-y",
                        "-i",
                        str(local_video),
                        "-vf",
                        vf_chain,
                        "-c:v",
                        "libx264",
                        "-preset",
                        "veryfast",
                        "-crf",
                        "22",
                        "-c:a",
                        "copy",
                        str(output_mp4),
                    ]
                )
            else:
                voice_wav = asyncio.run(synthesize_voice_track(cues, vo_config, work_dir, duration))
                sb_update_job(job_id, {"status": "Rendering", "progress_percent": 80})
                cmd = [
                    "ffmpeg",
                    "-y",
                    "-i",
                    str(local_video),
                    "-i",
                    str(voice_wav),
                    "-filter_complex",
                    f"[0:a]volume={orig_vol:.2f}[bg];[1:a]volume={voice_vol:.2f}[vo];[bg][vo]amix=inputs=2:duration=first:normalize=0[aout]",
                ]
                if output_mode == "both":
                    cmd.extend(["-vf", vf_chain])
                cmd.extend(
                    [
                        "-map",
                        "0:v:0",
                        "-map",
                        "[aout]",
                        "-c:v",
                        "libx264",
                        "-preset",
                        "veryfast",
                        "-crf",
                        "22",
                        "-c:a",
                        "aac",
                        "-b:a",
                        "128k",
                        str(output_mp4),
                    ]
                )
                run_cmd(cmd)

            output_key = f"users/{owner_id}/jobs/{job_id}/output.mp4"
            s3.upload_file(
                str(output_mp4),
                B2_BUCKET,
                output_key,
                ExtraArgs={"ContentType": "video/mp4"},
            )
            sb_update_job(
                job_id,
                {
                    "status": "Completed",
                    "progress_percent": 100,
                    "output_storage_key": output_key,
                    "error_message": None,
                },
            )
            print(f"Hoàn tất xuất MP4 cho job {job_id} -> {output_key}")

        except Exception as exc:
            sb_update_job(
                job_id,
                {
                    "status": "Failed",
                    "error_message": str(exc)[:500],
                },
            )
            raise


if __name__ == "__main__":
    main()
