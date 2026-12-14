export interface Env {
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  SUPABASE_SERVICE_ROLE_?: string;
  S3_ENDPOINT?: string;
  S3_BUCKET?: string;
  S3_ACCESS_KEY_ID?: string;
  S3_SECRET_ACCESS_KEY?: string;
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

const MAX_VIDEO_BYTES = 524_288_000;

const DOUYIN_URL_REGEX =
  /https?:\/\/(?:v\.douyin\.com\/[A-Za-z0-9_-]+\/?|(?:www\.|m\.)?(?:douyin\.com|iesdouyin\.com)\/[^\s"'<>]+)\/?/i;

function cleanStr(val: unknown): string {
  return typeof val === 'string' ? val.trim() : '';
}

function getSupabaseUrl(env: Env): string {
  return cleanStr(env.SUPABASE_URL).replace(/\/+$/, '');
}

function getServiceRoleKey(env: Env): string {
  return cleanStr(env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_ROLE_);
}

function corsHeaders(env: Env, origin: string | null): Record<string, string> {
  const allowed = cleanStr(env.ALLOWED_ORIGIN) || '*';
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
  const serviceKey = getServiceRoleKey(env);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: serviceKey,
  };
  if (serviceKey && !serviceKey.startsWith('sb_secret_')) {
    headers['Authorization'] = `Bearer ${serviceKey}`;
  }
  return headers;
}

async function verifyUserAndProfile(
  request: Request,
  env: Env
): Promise<{ userId: string; profile: ProfileRow | null } | null> {
  const supaBase = getSupabaseUrl(env);
  const anonKey = cleanStr(env.SUPABASE_ANON_KEY);
  if (!supaBase || !anonKey) {
    throw new Error(
      `Worker đang thiếu biến môi trường Supabase. Các biến hiện có trên Worker: [${Object.keys(
        env as Record<string, unknown>
      ).join(', ')}]`
    );
  }

  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return null;

  const userRes = await fetch(`${supaBase}/auth/v1/user`, {
    headers: {
      apikey: anonKey,
      Authorization: authHeader,
    },
  });
  if (!userRes.ok) return null;

  const userData = (await userRes.json()) as { id?: string };
  if (!userData.id) return null;

  const serviceKey = getServiceRoleKey(env);
  if (!serviceKey) {
    return { userId: userData.id, profile: null };
  }

  const profRes = await fetch(
    `${supaBase}/rest/v1/profiles?id=eq.${encodeURIComponent(userData.id)}&select=*`,
    { headers: supabaseAdminHeaders(env) }
  );
  if (!profRes.ok) {
    return { userId: userData.id, profile: null };
  }

  const rows = (await profRes.json()) as ProfileRow[];
  return { userId: userData.id, profile: rows[0] ?? null };
}

function extractVideoIdFromUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const pathMatch = u.pathname.match(/\/(?:video|note)\/(\d{10,25})/);
    if (pathMatch?.[1]) return pathMatch[1];
    const modalId = u.searchParams.get('modal_id');
    if (modalId && /^\d{10,25}$/.test(modalId)) return modalId;
    const vid = u.searchParams.get('vid');
    if (vid && /^\d{10,25}$/.test(vid)) return vid;
    return null;
  } catch {
    return null;
  }
}

async function resolveDouyinMetadata(rawInput: string): Promise<{
  cleanUrl: string;
  canonicalUrl: string;
  videoId: string | null;
  title?: string;
  note: string;
}> {
  const match = cleanStr(rawInput).match(DOUYIN_URL_REGEX);
  if (!match?.[0]) {
    throw new Error('Link Douyin không hợp lệ. Hãy dán link v.douyin.com hoặc douyin.com.');
  }

  const cleanUrl = match[0].replace(/[),.;!?]+$/, '');
  let canonicalUrl = cleanUrl;
  let videoId = extractVideoIdFromUrl(cleanUrl);
  let title: string | undefined;

  if (!videoId && /^https?:\/\/v\.douyin\.com\//i.test(cleanUrl)) {
    try {
      const redirectRes = await fetch(cleanUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
        },
      });
      const location = redirectRes.headers.get('Location');
      if (location) {
        const resolvedId = extractVideoIdFromUrl(location);
        if (resolvedId) {
          videoId = resolvedId;
          canonicalUrl = `https://www.douyin.com/video/${resolvedId}`;
        } else if (location.startsWith('http')) {
          canonicalUrl = location.split('?')[0];
        }
      }
    } catch {
      // ignore redirect failure
    }
  } else if (videoId) {
    canonicalUrl = `https://www.douyin.com/video/${videoId}`;
  }

  if (videoId) {
    try {
      const shareRes = await fetch(`https://www.iesdouyin.com/share/video/${videoId}/`, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
          Accept: 'text/html',
        },
      });
      if (shareRes.ok) {
        const html = await shareRes.text();
        const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
        const rawTitle = titleMatch?.[1]?.replace(/\s*-\s*抖音\s*$/, '').trim();
        if (rawTitle && !rawTitle.includes('抖音') && rawTitle.length >= 2) {
          title = rawTitle.slice(0, 80);
        }
      }
    } catch {
      // ignore scrape block
    }
  }

  const note = videoId
    ? `Đã chuẩn hóa link Douyin (ID: ${videoId}). Video sẽ được Worker tải ở Giai đoạn 5.`
    : 'Đã ghi nhận link Douyin. Video sẽ được Worker tải về xử lý ở Giai đoạn 5.';

  return { cleanUrl, canonicalUrl, videoId, title, note };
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
  const custom = cleanStr(env.S3_REGION);
  if (custom) return custom;
  const host = cleanStr(env.S3_ENDPOINT)
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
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
  const host = cleanStr(env.S3_ENDPOINT)
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
  const region = detectS3Region(env);
  const bucket = cleanStr(env.S3_BUCKET);
  const accessKeyId = cleanStr(env.S3_ACCESS_KEY_ID);
  const secretAccessKey = cleanStr(env.S3_SECRET_ACCESS_KEY);

  if (!host || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error('Worker đang thiếu cấu hình Backblaze B2 (S3_ENDPOINT / S3_BUCKET / Key).');
  }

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
    ['X-Amz-Credential', `${accessKeyId}/${credentialScope}`],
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
    new TextEncoder().encode(`AWS4${secretAccessKey}`),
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

    try {
      const url = new URL(request.url);

      if (request.method === 'GET' && url.pathname === '/api/health') {
        return jsonResponse(
          {
            ok: true,
            service: 'ai-movie-translator-api',
            hasUrl: Boolean(getSupabaseUrl(env)),
            hasAnon: Boolean(cleanStr(env.SUPABASE_ANON_KEY)),
            hasService: Boolean(getServiceRoleKey(env)),
            hasS3: Boolean(
              cleanStr(env.S3_ENDPOINT) &&
                cleanStr(env.S3_BUCKET) &&
                cleanStr(env.S3_ACCESS_KEY_ID) &&
                cleanStr(env.S3_SECRET_ACCESS_KEY)
            ),
            envKeys: Object.keys(env as Record<string, unknown>),
          },
          200,
          env,
          origin
        );
      }

      const auth = await verifyUserAndProfile(request, env);
      if (!auth) {
        return jsonResponse({ error: 'Bạn cần đăng nhập hợp lệ.' }, 401, env, origin);
      }

      const supaBase = getSupabaseUrl(env);

      // 0A. Kiểm tra và phân giải link Douyin
      if (request.method === 'POST' && url.pathname === '/api/douyin/inspect') {
        const { douyinUrl } = (await request.json()) as { douyinUrl?: string };
        if (!douyinUrl) {
          return jsonResponse({ error: 'Thiếu đường dẫn Douyin.' }, 400, env, origin);
        }
        const info = await resolveDouyinMetadata(douyinUrl);
        return jsonResponse(info, 200, env, origin);
      }

      // 0B. Tạo tác vụ hàng đợi từ link Douyin
      if (request.method === 'POST' && url.pathname === '/api/import/douyin') {
        if (!auth.profile) {
          return jsonResponse(
            {
              error:
                'Không đọc được hồ sơ profiles từ Worker. Hãy kiểm tra biến SUPABASE_SERVICE_ROLE_KEY.',
            },
            400,
            env,
            origin
          );
        }
        if (auth.profile.status !== 'active') {
          return jsonResponse({ error: 'Tài khoản đang bị tạm khóa.' }, 403, env, origin);
        }

        const body = (await request.json()) as {
          projectId: string;
          episodeTitle: string;
          douyinUrl: string;
          durationSec?: number;
          exportAspect: 'original' | '9:16' | '16:9';
          verticalFillMode: 'crop' | 'blur';
          exportQuality: '720p' | '1080p';
          outputMode: 'vietsub' | 'voiceover' | 'both';
          subtitleStyle: Record<string, unknown>;
          voiceoverConfig: Record<string, unknown>;
        };

        const info = await resolveDouyinMetadata(body.douyinUrl);
        const fileName = info.videoId ? `douyin_${info.videoId}.mp4` : 'douyin_video.mp4';

        const jobPayload: Record<string, unknown> = {
          project_id: body.projectId,
          owner_id: auth.userId,
          episode_title: body.episodeTitle,
          file_name: fileName,
          file_format: 'MP4',
          file_size_bytes: 0,
          duration_sec: body.durationSec || 60,
          source_aspect: '9:16',
          export_aspect: body.exportAspect,
          vertical_fill_mode: body.verticalFillMode,
          export_quality: body.exportQuality,
          output_mode: body.outputMode,
          status: 'Pending',
          progress_percent: 10,
          source_type: 'douyin_url',
          source_url: info.canonicalUrl,
          subtitle_style: body.subtitleStyle,
          voiceover_config: body.voiceoverConfig,
        };

        let insertRes = await fetch(`${supaBase}/rest/v1/episode_jobs`, {
          method: 'POST',
          headers: {
            ...supabaseAdminHeaders(env),
            Prefer: 'return=representation',
          },
          body: JSON.stringify(jobPayload),
        });

        if (!insertRes.ok) {
          delete jobPayload.source_type;
          delete jobPayload.source_url;
          insertRes = await fetch(`${supaBase}/rest/v1/episode_jobs`, {
            method: 'POST',
            headers: {
              ...supabaseAdminHeaders(env),
              Prefer: 'return=representation',
            },
            body: JSON.stringify(jobPayload),
          });
        }

        const inserted = (await insertRes.json()) as Array<{ id: string }>;
        if (!insertRes.ok || !inserted.length) {
          return jsonResponse(
            { error: 'Không tạo được bản ghi tác vụ Douyin trên Supabase.' },
            500,
            env,
            origin
          );
        }

        return jsonResponse(
          {
            jobId: inserted[0].id,
            canonicalUrl: info.canonicalUrl,
            videoId: info.videoId,
            fileName,
            downloadedToStorage: false,
            note: info.note,
          },
          200,
          env,
          origin
        );
      }

      if (!auth.profile) {
        return jsonResponse(
          {
            error:
              'Không tìm thấy hồ sơ người dùng (hãy kiểm tra biến SUPABASE_SERVICE_ROLE_KEY trên Worker).',
          },
          401,
          env,
          origin
        );
      }

      // 1. Admin tự động cấu hình CORS s3_put cho Backblaze B2
      if (request.method === 'POST' && url.pathname === '/api/admin/configure-b2-cors') {
        if (auth.profile.role !== 'admin') {
          return jsonResponse({ error: 'Chỉ Admin mới có quyền này.' }, 403, env, origin);
        }

        const keyId = cleanStr(env.S3_ACCESS_KEY_ID);
        const appKey = cleanStr(env.S3_SECRET_ACCESS_KEY);
        const bucketName = cleanStr(env.S3_BUCKET);
        if (!keyId || !appKey || !bucketName) {
          return jsonResponse(
            { error: 'Worker thiếu biến Backblaze B2 (S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY / S3_BUCKET).' },
            400,
            env,
            origin
          );
        }

        const basicAuth = btoa(`${keyId}:${appKey}`);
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
            bucketName,
          }),
        });
        const listData = (await listRes.json()) as {
          buckets?: Array<{ bucketId: string; bucketName: string }>;
        };
        const bucket = listData.buckets?.find((b) => b.bucketName === bucketName);
        if (!bucket) {
          return jsonResponse(
            { error: `Không tìm thấy bucket "${bucketName}" trên Backblaze.` },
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
                allowedOrigins: [cleanStr(env.ALLOWED_ORIGIN) || '*'],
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

        const safeFile = cleanStr(body.fileName || 'video.mp4')
          .replace(/[^a-zA-Z0-9._-]/g, '_')
          .slice(-80);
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
          return jsonResponse(
            { error: 'Không tạo được bản ghi tác vụ trên Supabase.' },
            500,
            env,
            origin
          );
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

      // 4. Tạo link tải video có chữ ký tạm thời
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
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi máy chủ Cloudflare Worker.';
      return jsonResponse({ error: msg }, 500, env, origin);
    }
  },
};
