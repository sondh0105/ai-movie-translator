import { supabase } from '../lib/supabase';
import {
  ExportAspect,
  FilmFormat,
  GlossaryTerm,
  OutputMode,
  SubtitleCue,
  SubtitleStyleConfig,
  VoiceoverMixConfig,
} from '../types/translator';

const rawBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim() || '';
export const API_BASE_URL = rawBaseUrl.replace(/\/+$/, '');
export const isBackendConfigured = Boolean(
  API_BASE_URL &&
    API_BASE_URL.startsWith('http') &&
    !API_BASE_URL.includes('YOUR_SUBDOMAIN')
);

async function getAccessToken(): Promise<string> {
  if (!supabase) {
    throw new Error('Chưa cấu hình Supabase Auth.');
  }
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new Error('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.');
  }
  return token;
}

export interface PresignUploadInput {
  projectId: string;
  episodeTitle: string;
  fileName: string;
  fileFormat: 'MP4' | 'MOV' | 'MKV';
  fileSizeBytes: number;
  durationSec: number;
  sourceAspect: FilmFormat;
  exportAspect: ExportAspect;
  verticalFillMode: 'crop' | 'blur';
  exportQuality: '720p' | '1080p';
  outputMode: OutputMode;
  subtitleStyle: SubtitleStyleConfig;
  voiceoverConfig: VoiceoverMixConfig;
}

export async function requestPresignedUpload(
  payload: PresignUploadInput
): Promise<{ jobId: string; uploadUrl: string; storageKey: string }> {
  const token = await getAccessToken();
  const res = await fetch(`${API_BASE_URL}/api/upload/presign`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Không tạo được link upload bảo mật.');
  }
  return data;
}

export function uploadFileDirectToStorage(
  uploadUrl: string,
  file: File,
  onProgress: (percent: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', file.type || 'video/mp4');

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        const pct = Math.round((event.loaded / event.total) * 100);
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(
          new Error(
            `Lỗi upload lên kho lưu trữ (HTTP ${xhr.status}). Hãy kiểm tra cấu hình CORS Backblaze B2 ở trang Admin.`
          )
        );
      }
    };

    xhr.onerror = () => {
      reject(
        new Error(
          'Kết nối upload bị chặn hoặc mất mạng. Nếu là lỗi CORS, Admin hãy bấm nút Cấu hình CORS Backblaze B2.'
        )
      );
    };

    xhr.send(file);
  });
}

export async function markUploadComplete(jobId: string): Promise<void> {
  const token = await getAccessToken();
  const res = await fetch(`${API_BASE_URL}/api/upload/complete`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jobId }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Không thể xác nhận hoàn tất upload.');
  }
}

export async function configureBackblazeCors(): Promise<string> {
  const token = await getAccessToken();
  const res = await fetch(`${API_BASE_URL}/api/admin/configure-b2-cors`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Không cấu hình được CORS Backblaze B2.');
  }
  return data.message || 'Đã cấu hình CORS s3_put thành công!';
}

export async function getProtectedDownloadUrl(
  jobId: string,
  target: 'input' | 'output' = 'output'
): Promise<string> {
  const token = await getAccessToken();
  const res = await fetch(`${API_BASE_URL}/api/jobs/download-url`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jobId, target }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Không lấy được link tải bảo mật.');
  }
  return data.downloadUrl;
}

export interface DouyinInspectResult {
  cleanUrl: string;
  canonicalUrl: string;
  videoId: string | null;
  title?: string;
  author?: string;
  durationSec?: number;
  directPlayUrl?: string;
  coverUrl?: string;
  note?: string;
}

export async function inspectDouyinLink(
  douyinUrl: string
): Promise<DouyinInspectResult> {
  const token = await getAccessToken();
  const res = await fetch(`${API_BASE_URL}/api/douyin/inspect`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ douyinUrl }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(
      data.error || 'Không kiểm tra được link Douyin từ máy chủ.'
    );
  }
  return data as DouyinInspectResult;
}

export interface ImportDouyinInput {
  projectId: string;
  episodeTitle: string;
  douyinUrl: string;
  durationSec?: number;
  exportAspect: ExportAspect;
  verticalFillMode: 'crop' | 'blur';
  exportQuality: '720p' | '1080p';
  outputMode: OutputMode;
  subtitleStyle: SubtitleStyleConfig;
  voiceoverConfig: VoiceoverMixConfig;
}

export async function importDouyinLink(
  payload: ImportDouyinInput
): Promise<{
  jobId: string;
  canonicalUrl: string;
  videoId: string | null;
  fileName: string;
  downloadedToStorage: boolean;
  note?: string;
}> {
  const token = await getAccessToken();
  const res = await fetch(`${API_BASE_URL}/api/import/douyin`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(
      data.error || 'Không tạo được tác vụ từ link Douyin.'
    ) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data;
}

export interface TranscribedSegment {
  startSec: number;
  endSec: number;
  chineseText: string;
}

export async function transcribeAudioChunk(
  jobId: string,
  audioBlob: Blob,
  fileName: string,
  offsetSec = 0
): Promise<{ segments: TranscribedSegment[] }> {
  const token = await getAccessToken();
  const form = new FormData();
  form.append('audio', audioBlob, fileName);
  form.append('jobId', jobId);
  form.append('offsetSec', String(offsetSec));

  const res = await fetch(`${API_BASE_URL}/api/ai/transcribe`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    body: form,
  });

  const data = await res.json();
  if (!res.ok) {
    const err = new Error(
      data.error || 'Không tách được lời thoại tiếng Trung bằng AI.'
    ) as Error & { code?: string; status?: number };
    err.code = data.code;
    err.status = res.status;
    throw err;
  }
  return data as { segments: TranscribedSegment[] };
}

export async function transcribeJobFromStorage(
  jobId: string
): Promise<{ segments: TranscribedSegment[] }> {
  const token = await getAccessToken();
  const res = await fetch(`${API_BASE_URL}/api/ai/transcribe`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jobId }),
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(
      data.error || 'Không tách được lời thoại từ video trên Backblaze B2.'
    ) as Error & { code?: string; status?: number };
    err.code = data.code;
    err.status = res.status;
    throw err;
  }
  return data as { segments: TranscribedSegment[] };
}

export async function translateJobSubtitles(payload: {
  jobId: string;
  projectId: string;
  cues: Array<{
    startSec: number;
    endSec: number;
    chineseText: string;
  }>;
  glossary?: Array<Pick<GlossaryTerm, 'chinese' | 'vietnamese' | 'category'>>;
}): Promise<{ cues: SubtitleCue[]; status: 'Completed' }> {
  const token = await getAccessToken();
  const res = await fetch(`${API_BASE_URL}/api/ai/translate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(
      data.error || 'Không dịch được phụ đề sang tiếng Việt bằng AI.'
    ) as Error & { code?: string; status?: number };
    err.code = data.code;
    err.status = res.status;
    throw err;
  }
  return data as { cues: SubtitleCue[]; status: 'Completed' };
}

export async function requestRenderJob(jobId: string): Promise<{
  ok: boolean;
  dispatched: boolean;
  message: string;
}> {
  const token = await getAccessToken();
  const res = await fetch(`${API_BASE_URL}/api/jobs/render`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jobId }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(
      data.error || 'Không gửi được yêu cầu xuất MP4 tới Cloud Render Worker.'
    );
  }
  return data as { ok: boolean; dispatched: boolean; message: string };
}

export async function synthesizeExpressiveVoicePreview(payload: {
  text: string;
  voiceId: string;
  style: string;
  provider: 'gemini_lite' | 'gemini_drama';
  speaker: 'male' | 'female' | 'narrator';
}): Promise<{ audioBase64: string; mimeType: string; model?: string }> {
  const token = await getAccessToken();
  const res = await fetch(`${API_BASE_URL}/api/ai/tts`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(
      data.error || `Máy chủ chưa bật API giọng đọc biểu cảm (HTTP ${res.status}).`
    ) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data as { audioBase64: string; mimeType: string; model?: string };
}

