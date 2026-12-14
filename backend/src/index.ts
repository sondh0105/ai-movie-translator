export interface Env {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  S3_ENDPOINT: string;
  S3_BUCKET: string;
  S3_ACCESS_KEY_ID: string;
  S3_SECRET_ACCESS_KEY: string;
  S3_REGION?: string;
  ALLOWED_ORIGIN?: string;
}

interface ProfileRow {
  id: string;
  email: string;
  role: 'user' | 'admin';
  status: 'active' | 'restricted';
  storage_used_bytes: number;
  storage_limit_bytes: number;
  max_jobs_per_month: number;
}

const MAX_VIDEO_BYTES = 524_288_000; // 500 MB mỗi file

function corsHeaders(env: Env, origin: string | null): Record<string, string> {
  const allowed = env.ALLOWED_ORIGIN?.trim() || '*';
  const allowOrigin = allowed === '*' ? '*' : origin === allowed ? origin : allowed;
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
  };
}

function jsonResponse(
  body: unknown,
  status: number,
  env: Env,
  origin: string | null
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(env, origin),
    },
  });
}

function supabaseAdminHeaders(env: Env): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
  };
  if (!env.SUPABASE_SERVICE_ROLE_KEY.startsWith('sb_secret_')) {
    headers['Authorization'] = `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`;
  }
  return headers;
}

async function verifyUserAndProfile(
  request: Request,
  env: Env
): Promise<{ userId: string; profile: ProfileRow } | null> {
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return null;

  const userRes = await fetch(`${env.SUPABASE_URL.replace(/\/+$/, '')}/auth/v1/user`, {
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: authHeader,
    },
  });
  if (!userRes.ok) return null;

  const userData = (await userRes.json()) as { id?: string };
  if (!userData.id) return null;

  const profRes = await fetch(
    `${env.SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/profiles?id=eq.${encodeURIComponent(
      userData.id
    )}&select=*`,
    { headers: supabaseAdminHeaders(env) }
  );
  if (!profRes.ok) return null;

  const rows = (await profRes.json()) as ProfileRow[];
  if (!rows.length) return null;

  return { userId: userData.id, profile: rows[0] };
}

function awsEncode(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) =>
    `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256Hex(message: string): Promise<string> {
  const data = new TextEncoder().encode(message);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return toHex(hash);
}

async function hmacSha256(key: ArrayBuffer | Uint8Array, message: string): Promise<ArrayBuffer> {
  const rawKey = key instanceof Uint8Array ? key : new Uint8Array(key);
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    rawKey,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(message));
}

function detectS3Region(env: Env): string {
  if (env.S3_REGION?.trim()) return env.S3_REGION.trim();
  const host = env.S3_ENDPOINT.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const match = host.match(/^s3\.([a-z0-9-]+)\.backblazeb2\.com$/i);
  return match ? match[1] : 'auto';
}

async function createPresignedS3Url(params: {
  method: 'GET' | 'PUT';
  env: Env;
  objectKey: string;
  expiresSeconds: number;
}): Promise<string> {
  const { method, env, objectKey, expiresSeconds } = params;
  const host = env.S3_ENDPOINT.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const region = detectS3Region(env);
  const bucket = env.S3_BUCKET.trim();

  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateStamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(
    now.getUTCDate()
  )}`;
  const amzDate = `${dateStamp}T${pad(now.getUTCHours())}${pad(
    now.getUTCMinutes()
  )}${pad(now.getUTCSeconds())}Z`;

  const encodedPath = [bucket, ...objectKey.split('/')]
    .filter(Boolean)
    .map(awsEncode)
    .join('/');
  const canonicalUri = `/${encodedPath}`;

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const queryParams: [string, string][] = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${env.S3_ACCESS_KEY_ID}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expiresSeconds)],
    ['X-Amz-SignedHeaders', 'host'],
  ];

  const canonicalQueryString = queryParams
    .map(([k, v]) => `${awsEncode(k)}=${awsEncode(v)}`)
    .join('&');

  const canonicalHeaders = `host:${host}\n`;
  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = await hmacSha256(
    new TextEncoder().encode(`AWS4${env.S3_SECRET_ACCESS_KEY}`),
    dateStamp
  );
  const kRegion = await hmacSha256(kDate, region);
  const kService = await hmacSha256(kRegion, 's3');
  const kSigning = await hmacSha256(kService, 'aws4_request');
  const signature = toHex(await hmacSha256(kSigning, stringToSign));

  return `https://${host}${canonicalUri}?${canonicalQueryString}&X-Amz-Signature=${signature}`;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get('Origin');
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(env, origin) });
    }

    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/api/health') {
      return jsonResponse({ ok: true, service: 'ai-movie-translator-api' }, 200, env, origin);
    }

    const auth = await verifyUserAndProfile(request, env);
    if (!auth) {
      return jsonResponse({ error: 'Bạn cần đăng nhập hợp lệ.' }, 401, env, origin);
    }

    const supaBase = env.SUPABASE_URL.replace(/\/+$/, '');

    // 1. Admin tự động cấu hình CORS s3_put cho Backblaze B2 (không cần cài CLI)
    if (request.method === 'POST' && url.pathname === '/api/admin/configure-b2-cors') {
      if (auth.profile.role !== 'admin') {
        return jsonResponse({ error: 'Chỉ Admin mới có quyền này.' }, 403, env, origin);
      }

      const basicAuth = btoa(`${env.S3_ACCESS_KEY_ID}:${env.S3_SECRET_ACCESS_KEY}`);
      const b2AuthRes = await fetch(
        'https://api.backblazeb2.com/b2api/v2/b2_authorize_account',
        { headers: { Authorization: `Basic ${basicAuth}` } }
      );
      const b2Auth = (await b2AuthRes.json()) as {
        accountId?: string;
        apiUrl?: string;
        authorizationToken?: string;
        message?: string;
      };
      if (!b2AuthRes.ok || !b2Auth.apiUrl || !b2Auth.authorizationToken) {
        return jsonResponse(
          { error: `Lỗi xác thực Backblaze B2: ${b2Auth.message || b2AuthRes.status}` },
          400,
          env,
          origin
        );
      }

      const listRes = await fetch(`${b2Auth.apiUrl}/b2api/v2/b2_list_buckets`, {
        method: 'POST',
        headers: {
          Authorization: b2Auth.authorizationToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          accountId: b2Auth.accountId,
          bucketName: env.S3_BUCKET.trim(),
        }),
      });
      const listData = (await listRes.json()) as {
        buckets?: Array<{ bucketId: string; bucketName: string }>;
      };
      const bucket = listData.buckets?.find((b) => b.bucketName === env.S3_BUCKET.trim());
      if (!bucket) {
        return jsonResponse(
          { error: `Không tìm thấy bucket "${env.S3_BUCKET}" trên Backblaze.` },
          404,
          env,
          origin
        );
      }

      const updateRes = await fetch(`${b2Auth.apiUrl}/b2api/v2/b2_update_bucket`, {
        method: 'POST',
        headers: {
          Authorization: b2Auth.authorizationToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          accountId: b2Auth.accountId,
          bucketId: bucket.bucketId,
          corsRules: [
            {
              corsRuleName: 'allowBrowserS3Uploads',
              allowedOrigins: [env.ALLOWED_ORIGIN?.trim() || '*'],
              allowedOperations: ['s3_put', 's3_get', 's3_head'],
              allowedHeaders: ['*'],
              exposeHeaders: ['ETag'],
              maxAgeSeconds: 3600,
            },
          ],
        }),
      });

      if (!updateRes.ok) {
        const errText = await updateRes.text();
        return jsonResponse({ error: `Lỗi cập nhật CORS B2: ${errText}` }, 400, env, origin);
      }

      return jsonResponse(
        {
          ok: true,
          message:
            'Đã cấu hình CORS s3_put/s3_get cho Backblaze B2 thành công! Bạn có thể upload video từ trình duyệt ngay.',
        },
        200,
        env,
        origin
      );
    }

    // 2. Tạo Presigned PUT URL để Upload video trực tiếp lên Backblaze B2
    if (request.method === 'POST' && url.pathname === '/api/upload/presign') {
      if (auth.profile.status !== 'active') {
        return jsonResponse({ error: 'Tài khoản đang bị tạm khóa.' }, 403, env, origin);
      }

      const body = (await request.json()) as {
        projectId: string;
        episodeTitle: string;
        fileName: string;
        fileFormat: 'MP4' | 'MOV' | 'MKV';
        fileSizeBytes: number;
        durationSec: number;
        sourceAspect: '9:16' | '16:9';
        exportAspect: 'original' | '9:16' | '16:9';
        verticalFillMode: 'crop' | 'blur';
        exportQuality: '720p' | '1080p';
        outputMode: 'vietsub' | 'voiceover' | 'both';
        subtitleStyle: Record<string, unknown>;
        voiceoverConfig: Record<string, unknown>;
      };

      if (!['MP4', 'MOV', 'MKV'].includes(body.fileFormat)) {
        return jsonResponse({ error: 'Chỉ hỗ trợ định dạng MP4, MOV, MKV.' }, 400, env, origin);
      }

      if (!body.fileSizeBytes || body.fileSizeBytes <= 0 || body.fileSizeBytes > MAX_VIDEO_BYTES) {
        return jsonResponse(
          { error: 'Dung lượng tệp phải từ 1 byte đến tối đa 500 MB.' },
          400,
          env,
          origin
        );
      }

      const nextStorage = Number(auth.profile.storage_used_bytes) + Number(body.fileSizeBytes);
      if (nextStorage > Number(auth.profile.storage_limit_bytes)) {
        return jsonResponse(
          { error: 'Tài khoản đã hết hạn mức dung lượng lưu trữ.' },
          400,
          env,
          origin
        );
      }

      const safeFile = body.fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80);
      const storageKey = `videos/${auth.userId}/${Date.now()}_${safeFile}`;

      const insertRes = await fetch(`${supaBase}/rest/v1/episode_jobs`, {
        method: 'POST',
        headers: {
          ...supabaseAdminHeaders(env),
          Prefer: 'return=representation',
        },
        body: JSON.stringify({
          project_id: body.projectId,
          owner_id: auth.userId,
          episode_title: body.episodeTitle,
          file_name: body.fileName,
          file_format: body.fileFormat,
          file_size_bytes: body.fileSizeBytes,
          duration_sec: body.durationSec,
          source_aspect: body.sourceAspect,
          export_aspect: body.exportAspect,
          vertical_fill_mode: body.verticalFillMode,
          export_quality: body.exportQuality,
          output_mode: body.outputMode,
          status: 'Uploading',
          progress_percent: 5,
          input_storage_key: storageKey,
          subtitle_style: body.subtitleStyle,
          voiceover_config: body.voiceoverConfig,
        }),
      });

      const inserted = (await insertRes.json()) as Array<{ id: string }>;
      if (!insertRes.ok || !inserted.length) {
        return jsonResponse({ error: 'Không tạo được bản ghi tác vụ trên Supabase.' }, 500, env, origin);
      }

      const uploadUrl = await createPresignedS3Url({
        method: 'PUT',
        env,
        objectKey: storageKey,
        expiresSeconds: 900,
      });

      return jsonResponse({ jobId: inserted[0].id, uploadUrl, storageKey }, 200, env, origin);
    }

    // 3. Xác nhận đã Upload xong -> chuyển sang Pending trong hàng đợi
    if (request.method === 'POST' && url.pathname === '/api/upload/complete') {
      const { jobId } = (await request.json()) as { jobId: string };
      const jobRes = await fetch(
        `${supaBase}/rest/v1/episode_jobs?id=eq.${encodeURIComponent(jobId)}&select=*`,
        { headers: supabaseAdminHeaders(env) }
      );
      const jobs = (await jobRes.json()) as Array<{
        id: string;
        owner_id: string;
        file_size_bytes: number;
      }>;
      const job = jobs[0];
      if (!job || job.owner_id !== auth.userId) {
        return jsonResponse({ error: 'Không tìm thấy tác vụ hợp lệ.' }, 404, env, origin);
      }

      await fetch(`${supaBase}/rest/v1/episode_jobs?id=eq.${encodeURIComponent(jobId)}`, {
        method: 'PATCH',
        headers: supabaseAdminHeaders(env),
        body: JSON.stringify({
          status: 'Pending',
          progress_percent: 10,
          updated_at: new Date().toISOString(),
        }),
      });

      await fetch(`${supaBase}/rest/v1/profiles?id=eq.${encodeURIComponent(auth.userId)}`, {
        method: 'PATCH',
        headers: supabaseAdminHeaders(env),
        body: JSON.stringify({
          storage_used_bytes:
            Number(auth.profile.storage_used_bytes) + Number(job.file_size_bytes),
        }),
      });

      return jsonResponse({ ok: true }, 200, env, origin);
    }

    // 4. Tạo link tải video có chữ ký tạm thời (chỉ chủ sở hữu hoặc Admin)
    if (request.method === 'POST' && url.pathname === '/api/jobs/download-url') {
      const { jobId, target } = (await request.json()) as {
        jobId: string;
        target?: 'input' | 'output';
      };
      const jobRes = await fetch(
        `${supaBase}/rest/v1/episode_jobs?id=eq.${encodeURIComponent(jobId)}&select=*`,
        { headers: supabaseAdminHeaders(env) }
      );
      const jobs = (await jobRes.json()) as Array<{
        owner_id: string;
        input_storage_key: string | null;
        output_storage_key: string | null;
      }>;
      const job = jobs[0];
      if (!job || (job.owner_id !== auth.userId && auth.profile.role !== 'admin')) {
        return jsonResponse({ error: 'Bạn không có quyền truy cập video này.' }, 403, env, origin);
      }

      const key =
        target === 'input'
          ? job.input_storage_key
          : job.output_storage_key || job.input_storage_key;
      if (!key) {
        return jsonResponse({ error: 'Chưa có tệp video trong kho lưu trữ.' }, 404, env, origin);
      }

      const downloadUrl = await createPresignedS3Url({
        method: 'GET',
        env,
        objectKey: key,
        expiresSeconds: 3600,
      });

      return jsonResponse({ downloadUrl }, 200, env, origin);
    }

    return jsonResponse({ error: 'Không tìm thấy API.' }, 404, env, origin);
  },
};
