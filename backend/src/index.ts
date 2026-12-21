export interface Env {
  ALLOWED_ORIGIN?: string;
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  S3_ENDPOINT: string;
  S3_BUCKET: string;
  S3_ACCESS_KEY_ID: string;
  S3_SECRET_ACCESS_KEY: string;
  GROQ_API_KEY?: string;
  GEMINI_API_KEY?: string;
  GITHUB_PAT?: string;
  GITHUB_REPO?: string;
}

interface AuthResult {
  userId: string;
  email: string;
  role: 'user' | 'admin';
  userAuthHeader: string;
}

const enc = new TextEncoder();

function corsHeaders(origin: string | null, env: Env): Record<string, string> {
  const allowed = env.ALLOWED_ORIGIN?.trim() || '*';
  const allowOrigin = allowed === '*' ? '*' : origin || allowed;
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
  };
}

function json(
  data: unknown,
  status: number,
  origin: string | null,
  env: Env
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(origin, env),
    },
  });
}

function supabaseAdminHeaders(env: Env, userAuthHeader?: string): Record<string, string> {
  const svc = env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  if (svc) {
    const h: Record<string, string> = {
      apikey: svc,
      'Content-Type': 'application/json',
      'User-Agent': 'Cloudflare-Worker/1.0',
    };
    if (!svc.startsWith('sb_secret_')) {
      h.Authorization = `Bearer ${svc}`;
    }
    return h;
  }
  return {
    apikey: env.SUPABASE_ANON_KEY.trim(),
    Authorization: userAuthHeader || '',
    'Content-Type': 'application/json',
    'User-Agent': 'Cloudflare-Worker/1.0',
  };
}

async function supaRestFetch(
  env: Env,
  path: string,
  init: RequestInit,
  userAuthHeader?: string
): Promise<Response> {
  const baseUrl = env.SUPABASE_URL.trim().replace(/\/+$/, '');
  const primaryHeaders = {
    ...supabaseAdminHeaders(env, userAuthHeader),
    ...((init.headers as Record<string, string>) || {}),
  };
  let res = await fetch(`${baseUrl}/rest/v1/${path}`, {
    ...init,
    headers: primaryHeaders,
  });

  if (
    (res.status === 401 || res.status === 403) &&
    userAuthHeader &&
    env.SUPABASE_SERVICE_ROLE_KEY
  ) {
    res = await fetch(`${baseUrl}/rest/v1/${path}`, {
      ...init,
      headers: {
        apikey: env.SUPABASE_ANON_KEY.trim(),
        Authorization: userAuthHeader,
        'Content-Type': 'application/json',
        'User-Agent': 'Cloudflare-Worker/1.0',
        ...((init.headers as Record<string, string>) || {}),
      },
    });
  }
  return res;
}

async function verifyUserAndProfile(
  request: Request,
  env: Env
): Promise<AuthResult> {
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    throw new Error('Thiếu token đăng nhập.');
  }
  const baseUrl = env.SUPABASE_URL.trim().replace(/\/+$/, '');
  const userRes = await fetch(`${baseUrl}/auth/v1/user`, {
    headers: {
      apikey: env.SUPABASE_ANON_KEY.trim(),
      Authorization: authHeader,
      'User-Agent': 'Cloudflare-Worker/1.0',
    },
  });
  if (!userRes.ok) {
    throw new Error('Phiên đăng nhập không hợp lệ hoặc đã hết hạn.');
  }
  const userData = (await userRes.json()) as { id: string; email?: string };
  if (!userData?.id) {
    throw new Error('Không xác thực được tài khoản.');
  }

  const profRes = await supaRestFetch(
    env,
    `profiles?id=eq.${encodeURIComponent(userData.id)}&select=id,email,role,status`,
    { method: 'GET' },
    authHeader
  );
  if (!profRes.ok) {
    throw new Error('Không tìm thấy hồ sơ người dùng trên Supabase.');
  }
  const rows = (await profRes.json()) as Array<{
    id: string;
    email: string;
    role: 'user' | 'admin';
    status: string;
  }>;
  const profile = rows[0];
  if (!profile) {
    throw new Error('Tài khoản chưa có hồ sơ trong bảng profiles.');
  }
  if (profile.status === 'restricted') {
    throw new Error('Tài khoản đang bị giới hạn quyền sử dụng.');
  }

  return {
    userId: profile.id,
    email: profile.email || userData.email || '',
    role: profile.role || 'user',
    userAuthHeader: authHeader,
  };
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === 'string' ? enc.encode(data) : data;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return toHex(digest);
}

async function hmacSha256(
  key: Uint8Array | ArrayBuffer,
  data: string
): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return crypto.subtle.sign('HMAC', cryptoKey, enc.encode(data));
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()
  );
}

function inferRegionFromEndpoint(endpoint: string): string {
  const m = endpoint.match(/^s3\.([a-z0-9-]+)\.backblazeb2\.com/i);
  return m ? m[1] : 'us-east-005';
}

async function presignS3Url(
  env: Env,
  method: 'GET' | 'PUT',
  objectKey: string,
  expiresSec = 3600,
  contentType?: string
): Promise<string> {
  const cleanEndpoint = env.S3_ENDPOINT.trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  const cleanBucket = env.S3_BUCKET.trim();
  const region = inferRegionFromEndpoint(cleanEndpoint);

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;

  const cleanKey = objectKey.replace(/^\/+/, '');
  const encodedKey = cleanKey
    .split('/')
    .map((part) => encodeRfc3986(part))
    .join('/');
  const canonicalUri = `/${encodeRfc3986(cleanBucket)}/${encodedKey}`;

  const signedHeadersList = contentType ? 'content-type;host' : 'host';
  const canonicalHeaders = contentType
    ? `content-type:${contentType}\nhost:${cleanEndpoint}\n`
    : `host:${cleanEndpoint}\n`;

  const queryParams: Array<[string, string]> = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${env.S3_ACCESS_KEY_ID.trim()}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expiresSec)],
    ['X-Amz-SignedHeaders', signedHeadersList],
  ];
  queryParams.sort((a, b) => a[0].localeCompare(b[0]));
  const canonicalQuery = queryParams
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join('&');

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeadersList,
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = await hmacSha256(
    enc.encode('AWS4' + env.S3_SECRET_ACCESS_KEY.trim()),
    dateStamp
  );
  const kRegion = await hmacSha256(kDate, region);
  const kService = await hmacSha256(kRegion, 's3');
  const kSigning = await hmacSha256(kService, 'aws4_request');
  const signature = toHex(await hmacSha256(kSigning, stringToSign));

  return `https://${cleanEndpoint}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

async function configureBackblazeCorsNative(env: Env): Promise<string> {
  const keyId = env.S3_ACCESS_KEY_ID.trim();
  const appKey = env.S3_SECRET_ACCESS_KEY.trim();
  const bucketName = env.S3_BUCKET.trim();
  const basicAuth = btoa(`${keyId}:${appKey}`);

  const authRes = await fetch(
    'https://api.backblazeb2.com/b2api/v2/b2_authorize_account',
    {
      method: 'GET',
      headers: { Authorization: `Basic ${basicAuth}` },
    }
  );
  const authBodyText = await authRes.text();
  if (!authRes.ok) {
    throw new Error(
      `Sai S3_ACCESS_KEY_ID hoặc S3_SECRET_ACCESS_KEY trên Cloudflare Worker (Backblaze báo HTTP ${authRes.status}: ${authBodyText}).`
    );
  }
  const authJson = JSON.parse(authBodyText) as {
    accountId: string;
    apiUrl: string;
    authorizationToken: string;
  };

  const listRes = await fetch(`${authJson.apiUrl}/b2api/v2/b2_list_buckets`, {
    method: 'POST',
    headers: {
      Authorization: authJson.authorizationToken,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      accountId: authJson.accountId,
      bucketName,
    }),
  });
  const listData = (await listRes.json()) as {
    buckets?: Array<{ bucketId: string; bucketName: string }>;
    message?: string;
  };
  const bucket = listData.buckets?.find((b) => b.bucketName === bucketName);
  if (!bucket) {
    throw new Error(
      `Không tìm thấy bucket "${bucketName}" (hoặc key chưa được cấp quyền Read/Write trên bucket này).`
    );
  }

  const updRes = await fetch(`${authJson.apiUrl}/b2api/v2/b2_update_bucket`, {
    method: 'POST',
    headers: {
      Authorization: authJson.authorizationToken,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      accountId: authJson.accountId,
      bucketId: bucket.bucketId,
      corsRules: [
        {
          corsRuleName: 'allowWebUploadAndPlayback',
          allowedOrigins: ['*'],
          allowedOperations: ['s3_put', 's3_get', 's3_head'],
          allowedHeaders: ['*'],
          exposeHeaders: ['ETag', 'Content-Length', 'Content-Range'],
          maxAgeSeconds: 3600,
        },
      ],
    }),
  });
  if (!updRes.ok) {
    const errTxt = await updRes.text();
    throw new Error(
      `Backblaze B2 từ chối cập nhật CORS (HTTP ${updRes.status}): ${errTxt}. Hãy tạo Application Key chọn "Allow access to: All" + "Read and Write".`
    );
  }
  return `Đã cấu hình CORS (s3_put, s3_get, s3_head) thành công cho bucket ${bucketName}!`;
}

function normalizeDouyinUrl(rawUrl: string): {
  cleanUrl: string;
  canonicalUrl: string;
  videoId: string | null;
} {
  const urlMatch = rawUrl.match(/https?:\/\/[^\s]+/i);
  const cleanUrl = (urlMatch ? urlMatch[0] : rawUrl).trim();
  const idMatch = cleanUrl.match(/\/video\/(\d+)/);
  const videoId = idMatch ? idMatch[1] : null;
  const canonicalUrl = videoId
    ? `https://www.douyin.com/video/${videoId}`
    : cleanUrl;
  return { cleanUrl, canonicalUrl, videoId };
}

async function callGroqWhisper(
  env: Env,
  audioBlob: Blob,
  fileName: string,
  offsetSec = 0
): Promise<Array<{ startSec: number; endSec: number; chineseText: string }>> {
  const groqKey = env.GROQ_API_KEY?.trim();
  if (!groqKey) {
    const err = new Error(
      'Chưa cấu hình GROQ_API_KEY trên Cloudflare Worker để tách lời thoại tiếng Trung.'
    ) as Error & { code?: string };
    err.code = 'MISSING_GROQ_API_KEY';
    throw err;
  }

  const form = new FormData();
  form.append('file', audioBlob, fileName);
  form.append('model', 'whisper-large-v3-turbo');
  form.append('language', 'zh');
  form.append('response_format', 'verbose_json');
  form.append('timestamp_granularities[]', 'segment');

  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${groqKey}` },
    body: form,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Groq Whisper báo lỗi (HTTP ${res.status}): ${text}`);
  }
  const parsed = JSON.parse(text) as {
    text?: string;
    segments?: Array<{ start: number; end: number; text: string }>;
  };

  const segments = (parsed.segments || [])
    .map((s) => ({
      startSec: Number((Math.max(0, s.start) + offsetSec).toFixed(2)),
      endSec: Number((Math.max(s.start + 0.4, s.end) + offsetSec).toFixed(2)),
      chineseText: (s.text || '').trim(),
    }))
    .filter((s) => s.chineseText.length > 0);

  if (segments.length === 0 && parsed.text?.trim()) {
    segments.push({
      startSec: offsetSec,
      endSec: offsetSec + 5,
      chineseText: parsed.text.trim(),
    });
  }
  return segments;
}

async function callGeminiTranslateBatch(
  env: Env,
  cues: Array<{
    index: number;
    startSec: number;
    endSec: number;
    chineseText: string;
  }>,
  glossary: Array<{ chinese: string; vietnamese: string; category: string }>
): Promise<
  Array<{
    index: number;
    vietnameseText: string;
    speaker: 'male' | 'female' | 'narrator';
    characterName: string;
  }>
> {
  const geminiKey = env.GEMINI_API_KEY?.trim();
  if (!geminiKey) {
    const err = new Error(
      'Chưa cấu hình GEMINI_API_KEY trên Cloudflare Worker để dịch phụ đề sang tiếng Việt.'
    ) as Error & { code?: string };
    err.code = 'MISSING_GEMINI_API_KEY';
    throw err;
  }

  const glossaryText =
    glossary.length > 0
      ? glossary
          .map((g) => `- "${g.chinese}" => "${g.vietnamese}" (${g.category})`)
          .join('\n')
      : 'Không có bảng thuật ngữ riêng.';

  const prompt = `Bạn là biên dịch viên phim Trung Quốc -> tiếng Việt chuyên nghiệp (phim ngắn Douyin tổng tài / cổ trang / phim bộ).
Hãy dịch các câu thoại tiếng Trung sau sang tiếng Việt tự nhiên, súc tích, đúng ngữ cảnh phim.
Quy tắc bảng thuật ngữ bắt buộc:
${glossaryText}

Trả về đúng MỘT mảng JSON (không thêm text ngoài JSON), mỗi phần tử gồm:
- "index": số nguyên khớp input
- "vietnameseText": bản dịch tiếng Việt tự nhiên
- "speaker": "male" hoặc "female" hoặc "narrator"
- "characterName": tên vai ngắn gọn (ví dụ "Nam chính", "Nữ chính", "Dẫn chuyện")

Danh sách câu cần dịch:
${JSON.stringify(cues.map((c) => ({ index: c.index, chineseText: c.chineseText })))}`;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(
      geminiKey
    )}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.2,
        },
      }),
    }
  );
  const bodyText = await res.text();
  if (!res.ok) {
    throw new Error(`Gemini API báo lỗi (HTTP ${res.status}): ${bodyText}`);
  }
  const data = JSON.parse(bodyText) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };
  const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
  const cleaned = rawJson
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const translated = JSON.parse(cleaned) as Array<{
    index: number;
    vietnameseText: string;
    speaker?: string;
    characterName?: string;
  }>;

  return translated.map((item) => ({
    index: Number(item.index),
    vietnameseText: String(item.vietnameseText || '').trim(),
    speaker:
      item.speaker === 'female' || item.speaker === 'narrator'
        ? item.speaker
        : 'male',
    characterName: String(item.characterName || 'Nhân vật').trim(),
  }));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get('Origin');
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin, env) });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path === '/api/health') {
        return json(
          {
            ok: true,
            service: 'ai-movie-translator-api',
            hasUrl: Boolean(env.SUPABASE_URL),
            hasAnon: Boolean(env.SUPABASE_ANON_KEY),
            hasService: Boolean(env.SUPABASE_SERVICE_ROLE_KEY),
            hasS3: Boolean(
              env.S3_ENDPOINT &&
                env.S3_BUCKET &&
                env.S3_ACCESS_KEY_ID &&
                env.S3_SECRET_ACCESS_KEY
            ),
            hasGroq: Boolean(env.GROQ_API_KEY),
            hasGemini: Boolean(env.GEMINI_API_KEY),
            hasGithubDispatch: Boolean(env.GITHUB_PAT),
          },
          200,
          origin,
          env
        );
      }

      if (path === '/api/admin/configure-b2-cors' && request.method === 'POST') {
        const auth = await verifyUserAndProfile(request, env);
        if (auth.role !== 'admin') {
          return json({ error: 'Chỉ Admin mới được cấu hình CORS.' }, 403, origin, env);
        }
        const message = await configureBackblazeCorsNative(env);
        return json({ ok: true, message }, 200, origin, env);
      }

      if (path === '/api/upload/presign' && request.method === 'POST') {
        const auth = await verifyUserAndProfile(request, env);
        const body = (await request.json()) as {
          projectId: string;
          episodeTitle: string;
          fileName: string;
          fileFormat: 'MP4' | 'MOV' | 'MKV';
          fileSizeBytes: number;
          durationSec: number;
          sourceAspect: string;
          exportAspect: string;
          verticalFillMode: string;
          exportQuality: string;
          outputMode: string;
          subtitleStyle: unknown;
          voiceoverConfig: unknown;
        };

        const jobId = crypto.randomUUID();
        const safeFileName = (body.fileName || 'video.mp4').replace(
          /[^a-zA-Z0-9._-]/g,
          '_'
        );
        const storageKey = `uploads/${auth.userId}/${jobId}/${safeFileName}`;
        const mimeType =
          body.fileFormat === 'MOV'
            ? 'video/quicktime'
            : body.fileFormat === 'MKV'
            ? 'video/x-matroska'
            : 'video/mp4';

        const insertRes = await supaRestFetch(
          env,
          'episode_jobs',
          {
            method: 'POST',
            headers: { Prefer: 'return=representation' },
            body: JSON.stringify({
              id: jobId,
              project_id: body.projectId,
              owner_id: auth.userId,
              episode_title: body.episodeTitle,
              file_name: body.fileName,
              file_format: body.fileFormat || 'MP4',
              file_size_bytes: body.fileSizeBytes || 0,
              duration_sec: Math.round(body.durationSec || 0),
              source_aspect: body.sourceAspect || '9:16',
              export_aspect: body.exportAspect || 'original',
              vertical_fill_mode: body.verticalFillMode || 'blur',
              export_quality: body.exportQuality || '1080p',
              output_mode: body.outputMode || 'both',
              status: 'Uploading',
              progress_percent: 5,
              subtitle_style: body.subtitleStyle,
              voiceover_config: body.voiceoverConfig,
              source_type: 'upload',
              input_storage_key: storageKey,
            }),
          },
          auth.userAuthHeader
        );

        if (!insertRes.ok) {
          const errTxt = await insertRes.text();
          throw new Error(`Không tạo được tác vụ trên Supabase: ${errTxt}`);
        }

        const uploadUrl = await presignS3Url(env, 'PUT', storageKey, 3600, mimeType);
        return json({ jobId, uploadUrl, storageKey }, 200, origin, env);
      }

      if (path === '/api/upload/complete' && request.method === 'POST') {
        const auth = await verifyUserAndProfile(request, env);
        const body = (await request.json()) as { jobId: string };
        const updRes = await supaRestFetch(
          env,
          `episode_jobs?id=eq.${encodeURIComponent(body.jobId)}&owner_id=eq.${encodeURIComponent(
            auth.userId
          )}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              status: 'Pending',
              progress_percent: 15,
              updated_at: new Date().toISOString(),
            }),
          },
          auth.userAuthHeader
        );
        if (!updRes.ok) {
          throw new Error('Không cập nhật được trạng thái hoàn tất upload.');
        }
        return json({ ok: true }, 200, origin, env);
      }

      if (path === '/api/jobs/download-url' && request.method === 'POST') {
        const auth = await verifyUserAndProfile(request, env);
        const body = (await request.json()) as {
          jobId: string;
          target?: 'input' | 'output';
        };
        const jobRes = await supaRestFetch(
          env,
          `episode_jobs?id=eq.${encodeURIComponent(
            body.jobId
          )}&select=id,owner_id,input_storage_key,output_storage_key`,
          { method: 'GET' },
          auth.userAuthHeader
        );
        const rows = (await jobRes.json()) as Array<{
          id: string;
          owner_id: string;
          input_storage_key?: string | null;
          output_storage_key?: string | null;
        }>;
        const job = rows[0];
        if (!job) {
          return json({ error: 'Không tìm thấy tập phim.' }, 404, origin, env);
        }
        if (job.owner_id !== auth.userId && auth.role !== 'admin') {
          return json({ error: 'Không có quyền truy cập file này.' }, 403, origin, env);
        }

        const key =
          body.target === 'input'
            ? job.input_storage_key
            : job.output_storage_key || job.input_storage_key;
        if (!key) {
          return json(
            {
              error:
                body.target === 'input'
                  ? 'Tập phim chưa có video gốc trên Backblaze B2.'
                  : 'Video MP4 thành phẩm chưa được xuất. Hãy bấm nút Xuất MP4 trước.',
            },
            404,
            origin,
            env
          );
        }
        const downloadUrl = await presignS3Url(env, 'GET', key, 3600);
        return json({ downloadUrl }, 200, origin, env);
      }

      if (path === '/api/douyin/inspect' && request.method === 'POST') {
        await verifyUserAndProfile(request, env);
        const body = (await request.json()) as { douyinUrl: string };
        const info = normalizeDouyinUrl(body.douyinUrl || '');
        return json(
          {
            ...info,
            note: 'Link hợp lệ. Khi đưa vào hàng đợi và chạy Render Worker, máy chủ đám mây sẽ dùng yt-dlp tải video Douyin, dịch AI và xuất MP4.',
          },
          200,
          origin,
          env
        );
      }

      if (path === '/api/import/douyin' && request.method === 'POST') {
        const auth = await verifyUserAndProfile(request, env);
        const body = (await request.json()) as {
          projectId: string;
          episodeTitle: string;
          douyinUrl: string;
          durationSec?: number;
          exportAspect: string;
          verticalFillMode: string;
          exportQuality: string;
          outputMode: string;
          subtitleStyle: unknown;
          voiceoverConfig: unknown;
        };

        const info = normalizeDouyinUrl(body.douyinUrl || '');
        const jobId = crypto.randomUUID();
        const fileName = `douyin_${info.videoId || Date.now()}.mp4`;

        const insertRes = await supaRestFetch(
          env,
          'episode_jobs',
          {
            method: 'POST',
            headers: { Prefer: 'return=representation' },
            body: JSON.stringify({
              id: jobId,
              project_id: body.projectId,
              owner_id: auth.userId,
              episode_title: body.episodeTitle,
              file_name: fileName,
              file_format: 'MP4',
              file_size_bytes: 0,
              duration_sec: Math.round(body.durationSec || 60),
              source_aspect: '9:16',
              export_aspect: body.exportAspect || '9:16',
              vertical_fill_mode: body.verticalFillMode || 'blur',
              export_quality: body.exportQuality || '1080p',
              output_mode: body.outputMode || 'both',
              status: 'Pending',
              progress_percent: 10,
              subtitle_style: body.subtitleStyle,
              voiceover_config: body.voiceoverConfig,
              source_type: 'douyin_url',
              source_url: info.canonicalUrl,
            }),
          },
          auth.userAuthHeader
        );

        if (!insertRes.ok) {
          const errTxt = await insertRes.text();
          throw new Error(`Không lưu được link Douyin lên Supabase: ${errTxt}`);
        }

        return json(
          {
            jobId,
            canonicalUrl: info.canonicalUrl,
            videoId: info.videoId,
            fileName,
            downloadedToStorage: false,
            note: 'Đã lưu link Douyin vào hàng đợi. Hãy bấm "Xuất MP4" ở danh sách tập phim để Cloud Worker tải video và dịch tự động.',
          },
          200,
          origin,
          env
        );
      }

      if (path === '/api/ai/transcribe' && request.method === 'POST') {
        const auth = await verifyUserAndProfile(request, env);
        const contentType = request.headers.get('Content-Type') || '';

        let jobId = '';
        let offsetSec = 0;
        let audioBlob: Blob;
        let fileName = 'audio.wav';

        if (contentType.includes('multipart/form-data')) {
          const form = await request.formData();
          const fileEntry = form.get('audio');
          jobId = String(form.get('jobId') || '');
          offsetSec = Number(form.get('offsetSec') || 0);
          if (!(fileEntry instanceof Blob)) {
            return json({ error: 'Thiếu file âm thanh để nhận diện.' }, 400, origin, env);
          }
          audioBlob = fileEntry;
          fileName = (fileEntry as File).name || 'chunk.wav';
        } else {
          const body = (await request.json()) as { jobId: string };
          jobId = body.jobId;
          const jobRes = await supaRestFetch(
            env,
            `episode_jobs?id=eq.${encodeURIComponent(
              jobId
            )}&select=id,owner_id,input_storage_key,file_name`,
            { method: 'GET' },
            auth.userAuthHeader
          );
          const rows = (await jobRes.json()) as Array<{
            id: string;
            owner_id: string;
            input_storage_key?: string | null;
            file_name: string;
          }>;
          const job = rows[0];
          if (!job || (job.owner_id !== auth.userId && auth.role !== 'admin')) {
            return json({ error: 'Không tìm thấy hoặc không có quyền truy cập.' }, 404, origin, env);
          }
          if (!job.input_storage_key) {
            return json(
              { error: 'Video chưa có trên Backblaze B2. Hãy bấm "Chọn video để AI tách & dịch" từ máy hoặc chạy Cloud Render.' },
              400,
              origin,
              env
            );
          }
          const getUrl = await presignS3Url(env, 'GET', job.input_storage_key, 900);
          const fileRes = await fetch(getUrl);
          if (!fileRes.ok) {
            throw new Error(`Không tải được video từ Backblaze B2 (HTTP ${fileRes.status}).`);
          }
          audioBlob = await fileRes.blob();
          if (audioBlob.size > 24 * 1024 * 1024) {
            return json(
              { error: 'Video trên B2 lớn hơn 24MB, vui lòng dùng nút "Chọn video để AI tách & dịch" từ máy hoặc bấm Xuất MP4 để Cloud Worker tự tách.' },
              400,
              origin,
              env
            );
          }
          fileName = job.file_name || 'video.mp4';
        }

        if (jobId) {
          await supaRestFetch(
            env,
            `episode_jobs?id=eq.${encodeURIComponent(jobId)}`,
            {
              method: 'PATCH',
              body: JSON.stringify({
                status: 'Transcribing',
                progress_percent: 45,
                updated_at: new Date().toISOString(),
              }),
            },
            auth.userAuthHeader
          );
        }

        const segments = await callGroqWhisper(env, audioBlob, fileName, offsetSec);
        return json({ segments }, 200, origin, env);
      }

      if (path === '/api/ai/translate' && request.method === 'POST') {
        const auth = await verifyUserAndProfile(request, env);
        const body = (await request.json()) as {
          jobId: string;
          projectId: string;
          cues: Array<{ startSec: number; endSec: number; chineseText: string }>;
          glossary?: Array<{ chinese: string; vietnamese: string; category: string }>;
        };

        const jobRes = await supaRestFetch(
          env,
          `episode_jobs?id=eq.${encodeURIComponent(body.jobId)}&select=id,owner_id`,
          { method: 'GET' },
          auth.userAuthHeader
        );
        const jobRows = (await jobRes.json()) as Array<{ id: string; owner_id: string }>;
        const job = jobRows[0];
        if (!job || (job.owner_id !== auth.userId && auth.role !== 'admin')) {
          return json({ error: 'Không có quyền dịch tập phim này.' }, 403, origin, env);
        }

        await supaRestFetch(
          env,
          `episode_jobs?id=eq.${encodeURIComponent(body.jobId)}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              status: 'Translating',
              progress_percent: 70,
              updated_at: new Date().toISOString(),
            }),
          },
          auth.userAuthHeader
        );

        const indexedInput = body.cues.map((c, idx) => ({
          index: idx + 1,
          startSec: Number(c.startSec),
          endSec: Number(c.endSec),
          chineseText: c.chineseText,
        }));

        const translatedMap = new Map<
          number,
          {
            vietnameseText: string;
            speaker: 'male' | 'female' | 'narrator';
            characterName: string;
          }
        >();

        const BATCH_SIZE = 35;
        for (let i = 0; i < indexedInput.length; i += BATCH_SIZE) {
          const batch = indexedInput.slice(i, i + BATCH_SIZE);
          const batchOut = await callGeminiTranslateBatch(
            env,
            batch,
            body.glossary || []
          );
          for (const row of batchOut) {
            translatedMap.set(row.index, row);
          }
        }

        const finalCues = indexedInput.map((item) => {
          const t = translatedMap.get(item.index);
          return {
            id: crypto.randomUUID(),
            index: item.index,
            startSec: item.startSec,
            endSec: item.endSec,
            chineseText: item.chineseText,
            vietnameseText: t?.vietnameseText || item.chineseText,
            speaker: t?.speaker || 'male',
            characterName: t?.characterName || 'Nhân vật',
          };
        });

        await supaRestFetch(
          env,
          `subtitle_cues?job_id=eq.${encodeURIComponent(body.jobId)}`,
          { method: 'DELETE' },
          auth.userAuthHeader
        );

        if (finalCues.length > 0) {
          await supaRestFetch(
            env,
            'subtitle_cues',
            {
              method: 'POST',
              body: JSON.stringify(
                finalCues.map((c) => ({
                  job_id: body.jobId,
                  owner_id: job.owner_id,
                  cue_index: c.index,
                  start_sec: c.startSec,
                  end_sec: c.endSec,
                  chinese_text: c.chineseText,
                  vietnamese_text: c.vietnameseText,
                  speaker: c.speaker,
                  character_name: c.characterName,
                }))
              ),
            },
            auth.userAuthHeader
          );
        }

        await supaRestFetch(
          env,
          `episode_jobs?id=eq.${encodeURIComponent(body.jobId)}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              status: 'Completed',
              progress_percent: 100,
              error_message: null,
              updated_at: new Date().toISOString(),
            }),
          },
          auth.userAuthHeader
        );

        return json({ cues: finalCues, status: 'Completed' }, 200, origin, env);
      }

      if (path === '/api/jobs/render' && request.method === 'POST') {
        const auth = await verifyUserAndProfile(request, env);
        const body = (await request.json()) as { jobId: string };
        const jobRes = await supaRestFetch(
          env,
          `episode_jobs?id=eq.${encodeURIComponent(
            body.jobId
          )}&select=id,owner_id,input_storage_key,source_url`,
          { method: 'GET' },
          auth.userAuthHeader
        );
        const rows = (await jobRes.json()) as Array<{
          id: string;
          owner_id: string;
          input_storage_key?: string | null;
          source_url?: string | null;
        }>;
        const job = rows[0];
        if (!job) {
          return json({ error: 'Không tìm thấy tập phim.' }, 404, origin, env);
        }
        if (job.owner_id !== auth.userId && auth.role !== 'admin') {
          return json({ error: 'Không có quyền xuất MP4 cho tập phim này.' }, 403, origin, env);
        }
        if (!job.input_storage_key && !job.source_url) {
          return json(
            { error: 'Tập phim chưa có file video gốc trên Backblaze B2 hoặc link Douyin.' },
            400,
            origin,
            env
          );
        }

        await supaRestFetch(
          env,
          `episode_jobs?id=eq.${encodeURIComponent(job.id)}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              status: 'Rendering',
              progress_percent: 20,
              error_message: null,
              updated_at: new Date().toISOString(),
            }),
          },
          auth.userAuthHeader
        );

        const pat = env.GITHUB_PAT?.trim();
        const repo = env.GITHUB_REPO?.trim() || 'sondh0105/ai-movie-translator';
        if (pat) {
          const ghRes = await fetch(
            `https://api.github.com/repos/${repo}/actions/workflows/render-worker.yml/dispatches`,
            {
              method: 'POST',
              headers: {
                Accept: 'application/vnd.github+json',
                Authorization: `Bearer ${pat}`,
                'User-Agent': 'Cloudflare-Worker/1.0',
                'X-GitHub-Api-Version': '2022-11-28',
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                ref: 'main',
                inputs: { job_id: job.id },
              }),
            }
          );

          if (!ghRes.ok) {
            const errTxt = await ghRes.text();
            return json(
              {
                ok: true,
                dispatched: false,
                message: `Đã chuyển sang hàng đợi Xuất MP4, nhưng GitHub PAT báo lỗi HTTP ${ghRes.status} (${errTxt}). Bạn vẫn có thể vào GitHub → Actions → AI Movie Render Worker → Run workflow để render ngay.`,
              },
              200,
              origin,
              env
            );
          }

          return json(
            {
              ok: true,
              dispatched: true,
              message:
                'Đã tự động gửi lệnh tới Cloud Render Worker (Edge-TTS + FFmpeg). Vui lòng đợi 1–3 phút, web sẽ tự cập nhật nút Tải MP4 thành phẩm!',
            },
            200,
            origin,
            env
          );
        }

        return json(
          {
            ok: true,
            dispatched: false,
            message:
              'Đã đưa tác vụ vào hàng đợi Xuất MP4. Hãy mở GitHub → tab Actions → AI Movie Render Worker → bấm Run workflow để máy chủ render file MP4.',
          },
          200,
          origin,
          env
        );
      }

      return json({ error: 'Endpoint không tồn tại.' }, 404, origin, env);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Lỗi không xác định trên Worker.';
      const code =
        typeof err === 'object' && err && 'code' in err
          ? (err as { code?: string }).code
          : undefined;
      return json({ error: message, code }, 400, origin, env);
    }
  },
};
