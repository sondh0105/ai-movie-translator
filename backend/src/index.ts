export interface Env {
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  S3_ENDPOINT?: string;
  S3_BUCKET?: string;
  S3_ACCESS_KEY_ID?: string;
  S3_SECRET_ACCESS_KEY?: string;
  ALLOWED_ORIGIN?: string;
  GROQ_API_KEY?: string;
  GEMINI_API_KEY?: string;
}

interface ProfileRow {
  id: string;
  email: string;
  full_name?: string;
  role: 'user' | 'admin';
  status: 'active' | 'restricted';
  storage_used_bytes?: number;
  storage_limit_bytes?: number;
  jobs_this_month?: number;
  max_jobs_per_month?: number;
}

interface RawCueInput {
  startSec: number;
  endSec: number;
  chineseText: string;
}

function cleanStr(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

function stripProtocol(value: string): string {
  return value.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

function getCorsHeaders(env: Env, request: Request): Record<string, string> {
  const configured = cleanStr(env.ALLOWED_ORIGIN);
  const reqOrigin = request.headers.get('Origin') || '*';
  const allowOrigin =
    !configured || configured === '*' ? '*' : configured.includes(reqOrigin) ? reqOrigin : configured;

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
  };
}

function jsonResponse(
  body: unknown,
  status: number,
  env: Env,
  request: Request
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...getCorsHeaders(env, request),
    },
  });
}

function supabaseAdminHeaders(env: Env): Record<string, string> {
  const serviceKey = cleanStr(env.SUPABASE_SERVICE_ROLE_KEY);
  const headers: Record<string, string> = {
    apikey: serviceKey,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': 'Cloudflare-Worker/1.0',
  };
  if (serviceKey && !serviceKey.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${serviceKey}`;
  }
  return headers;
}

function supabaseUserHeaders(env: Env, authHeader: string): Record<string, string> {
  return {
    apikey: cleanStr(env.SUPABASE_ANON_KEY),
    Authorization: authHeader,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
}

async function supaRestFetch(
  env: Env,
  authHeader: string,
  path: string,
  init: RequestInit = {}
): Promise<Response> {
  const supaUrl = stripTrailingSlash(cleanStr(env.SUPABASE_URL));
  const serviceKey = cleanStr(env.SUPABASE_SERVICE_ROLE_KEY);
  const customHeaders = (init.headers as Record<string, string>) || {};

  if (serviceKey) {
    const adminRes = await fetch(`${supaUrl}${path}`, {
      ...init,
      headers: {
        ...supabaseAdminHeaders(env),
        ...customHeaders,
      },
    });
    if (adminRes.ok) {
      return adminRes;
    }
  }

  return fetch(`${supaUrl}${path}`, {
    ...init,
    headers: {
      ...supabaseUserHeaders(env, authHeader),
      ...customHeaders,
    },
  });
}

async function verifyUserAndProfile(
  request: Request,
  env: Env
): Promise<{
  ok: true;
  userId: string;
  email: string;
  authHeader: string;
  profile: ProfileRow;
} | {
  ok: false;
  status: number;
  error: string;
}> {
  const supaUrl = stripTrailingSlash(cleanStr(env.SUPABASE_URL));
  const anonKey = cleanStr(env.SUPABASE_ANON_KEY);
  const serviceKey = cleanStr(env.SUPABASE_SERVICE_ROLE_KEY);

  if (!supaUrl || !anonKey) {
    return {
      ok: false,
      status: 500,
      error: `Worker đang thiếu biến SUPABASE_URL hoặc SUPABASE_ANON_KEY. Hiện có: ${JSON.stringify(Object.keys(env))}`,
    };
  }

  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Thiếu token đăng nhập (Authorization Bearer).' };
  }

  const userRes = await fetch(`${supaUrl}/auth/v1/user`, {
    method: 'GET',
    headers: {
      apikey: anonKey,
      Authorization: authHeader,
    },
  });

  if (!userRes.ok) {
    const errText = await userRes.text();
    return {
      ok: false,
      status: 401,
      error: `Phiên đăng nhập không hợp lệ hoặc đã hết hạn (${userRes.status}): ${errText.slice(0, 120)}`,
    };
  }

  const userData = (await userRes.json()) as { id?: string; email?: string };
  if (!userData.id) {
    return { ok: false, status: 401, error: 'Không đọc được ID tài khoản từ Supabase Auth.' };
  }

  const profilePath = `/rest/v1/profiles?id=eq.${encodeURIComponent(userData.id)}&select=*&limit=1`;
  let rows: ProfileRow[] = [];
  let lastStatus = 0;
  let lastBody = '';

  if (serviceKey) {
    const adminProfRes = await fetch(`${supaUrl}${profilePath}`, {
      method: 'GET',
      headers: supabaseAdminHeaders(env),
    });
    if (adminProfRes.ok) {
      rows = (await adminProfRes.json()) as ProfileRow[];
    } else {
      lastStatus = adminProfRes.status;
      lastBody = await adminProfRes.text();
    }
  }

  if (rows.length === 0) {
    const userProfRes = await fetch(`${supaUrl}${profilePath}`, {
      method: 'GET',
      headers: supabaseUserHeaders(env, authHeader),
    });
    if (userProfRes.ok) {
      rows = (await userProfRes.json()) as ProfileRow[];
    } else {
      lastStatus = userProfRes.status;
      lastBody = await userProfRes.text();
    }
  }

  if (rows.length === 0) {
    return {
      ok: false,
      status: lastStatus || 404,
      error: lastStatus
        ? `Lỗi đọc hồ sơ Supabase (HTTP ${lastStatus}): ${lastBody.slice(0, 180)}`
        : `Tài khoản ${userData.email || userData.id} chưa có hồ sơ trong bảng public.profiles.`,
    };
  }

  return {
    ok: true,
    userId: userData.id,
    email: userData.email || rows[0].email,
    authHeader,
    profile: rows[0],
  };
}

// --- AWS SigV4 helpers for Backblaze B2 S3 API ---
const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256Hex(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return toHex(hash);
}

async function md5Base64(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('MD5', encoder.encode(text));
  const bytes = new Uint8Array(hash);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

async function hmacSha256(key: ArrayBuffer | Uint8Array, message: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(message));
}

async function getSigV4Key(
  secretKey: string,
  dateStamp: string,
  region: string,
  service = 's3'
): Promise<ArrayBuffer> {
  const kDate = await hmacSha256(encoder.encode(`AWS4${secretKey}`), dateStamp);
  const kRegion = await hmacSha256(kDate, region);
  const kService = await hmacSha256(kRegion, service);
  return hmacSha256(kService, 'aws4_request');
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function encodeS3Path(path: string): string {
  return path
    .split('/')
    .map((seg) => encodeRfc3986(seg))
    .join('/');
}

function getS3Config(env: Env) {
  const endpoint = stripProtocol(cleanStr(env.S3_ENDPOINT)).toLowerCase();
  const bucket = cleanStr(env.S3_BUCKET);
  const accessKeyId = cleanStr(env.S3_ACCESS_KEY_ID);
  const secretAccessKey = cleanStr(env.S3_SECRET_ACCESS_KEY);

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error('Worker đang thiếu cấu hình Backblaze B2 (S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY).');
  }

  const parts = endpoint.split('.');
  const region = parts.length >= 2 && parts[0] === 's3' ? parts[1] : 'us-east-1';

  return { endpoint, bucket, accessKeyId, secretAccessKey, region };
}

function getAmzDates() {
  const now = new Date();
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
}

async function createPresignedS3Url(
  env: Env,
  method: 'GET' | 'PUT',
  objectKey: string,
  expiresSec = 3600
): Promise<string> {
  const { endpoint, bucket, accessKeyId, secretAccessKey, region } = getS3Config(env);
  const { amzDate, dateStamp } = getAmzDates();
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const canonicalUri = `/${encodeS3Path(`${bucket}/${objectKey}`)}`;

  const params: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKeyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresSec),
    'X-Amz-SignedHeaders': 'host',
  };

  const canonicalQuery = Object.keys(params)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(params[k])}`)
    .join('&');

  const canonicalHeaders = `host:${endpoint}\n`;
  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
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

  const signingKey = await getSigV4Key(secretAccessKey, dateStamp, region, 's3');
  const signature = toHex(await hmacSha256(signingKey, stringToSign));

  return `https://${endpoint}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

async function configureB2CorsNativeOrS3(
  env: Env
): Promise<{ ok: boolean; status: number; message: string }> {
  const { endpoint, bucket, accessKeyId, secretAccessKey, region } = getS3Config(env);

  const basicAuth = btoa(`${accessKeyId}:${secretAccessKey}`);
  const authRes = await fetch('https://api.backblazeb2.com/b2api/v2/b2_authorize_account', {
    method: 'GET',
    headers: {
      Authorization: `Basic ${basicAuth}`,
    },
  });

  if (!authRes.ok) {
    const errText = await authRes.text();
    return {
      ok: false,
      status: authRes.status,
      message: `Sai S3_ACCESS_KEY_ID hoặc S3_SECRET_ACCESS_KEY trên Cloudflare Worker (Backblaze báo HTTP ${authRes.status}: ${errText.slice(0, 180)}).`,
    };
  }

  const authData = (await authRes.json()) as {
    accountId: string;
    apiUrl: string;
    authorizationToken: string;
    allowed?: {
      bucketId?: string | null;
      bucketName?: string | null;
      capabilities?: string[];
    };
  };

  const capabilities = authData.allowed?.capabilities || [];

  if (capabilities.includes('writeBuckets')) {
    let bucketId = authData.allowed?.bucketId || '';
    if (!bucketId) {
      const listRes = await fetch(`${authData.apiUrl}/b2api/v2/b2_list_buckets`, {
        method: 'POST',
        headers: {
          Authorization: authData.authorizationToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          accountId: authData.accountId,
          bucketName: bucket,
        }),
      });
      if (listRes.ok) {
        const listData = (await listRes.json()) as {
          buckets?: Array<{ bucketId: string; bucketName: string }>;
        };
        const found = (listData.buckets || []).find((b) => b.bucketName === bucket);
        if (found) bucketId = found.bucketId;
      }
    }

    if (bucketId) {
      const allowedOriginEnv = cleanStr(env.ALLOWED_ORIGIN);
      const allowedOrigins =
        !allowedOriginEnv || allowedOriginEnv === '*'
          ? ['https', 'http://localhost:3000']
          : [allowedOriginEnv, 'https', 'http://localhost:3000'];

      const updateRes = await fetch(`${authData.apiUrl}/b2api/v2/b2_update_bucket`, {
        method: 'POST',
        headers: {
          Authorization: authData.authorizationToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          accountId: authData.accountId,
          bucketId,
          corsRules: [
            {
              corsRuleName: 'allowBrowserUploadAndRead',
              allowedOrigins,
              allowedOperations: ['s3_put', 's3_get', 's3_head'],
              allowedHeaders: ['*'],
              exposeHeaders: ['ETag', 'x-amz-request-id'],
              maxAgeSeconds: 3600,
            },
          ],
        }),
      });

      if (updateRes.ok) {
        return {
          ok: true,
          status: 200,
          message: `Đã cấu hình CORS (s3_put, s3_get, s3_head) thành công cho bucket ${bucket}!`,
        };
      }

      const updateErr = await updateRes.text();
      return {
        ok: false,
        status: updateRes.status,
        message: `Backblaze từ chối cập nhật CORS (HTTP ${updateRes.status}): ${updateErr.slice(0, 220)}`,
      };
    }
  }

  const vhost = `${bucket}.${endpoint}`;
  const { amzDate, dateStamp } = getAmzDates();
  const allowedOriginEnv = cleanStr(env.ALLOWED_ORIGIN);
  const originTag =
    !allowedOriginEnv || allowedOriginEnv === '*'
      ? '<AllowedOrigin>*</AllowedOrigin>'
      : `<AllowedOrigin>${allowedOriginEnv}</AllowedOrigin><AllowedOrigin>http://localhost:3000</AllowedOrigin>`;
  const xmlBody = `<CORSConfiguration><CORSRule>${originTag}<AllowedMethod>GET</AllowedMethod><AllowedMethod>PUT</AllowedMethod><AllowedMethod>POST</AllowedMethod><AllowedMethod>HEAD</AllowedMethod><AllowedHeader>*</AllowedHeader><ExposeHeader>ETag</ExposeHeader><ExposeHeader>x-amz-request-id</ExposeHeader><MaxAgeSeconds>3600</MaxAgeSeconds></CORSRule></CORSConfiguration>`;

  const payloadHash = await sha256Hex(xmlBody);
  const contentMd5 = await md5Base64(xmlBody);
  const contentType = 'application/xml';
  const signedHeaders = 'content-md5;content-type;host;x-amz-content-sha256;x-amz-date';
  const canonicalHeaders =
    [
      `content-md5:${contentMd5}`,
      `content-type:${contentType}`,
      `host:${vhost}`,
      `x-amz-content-sha256:${payloadHash}`,
      `x-amz-date:${amzDate}`,
    ].join('\n') + '\n';

  const canonicalRequest = [
    'PUT',
    '/',
    'cors=',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = await getSigV4Key(secretAccessKey, dateStamp, region, 's3');
  const signature = toHex(await hmacSha256(signingKey, stringToSign));
  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const s3Res = await fetch(`https://${vhost}/?cors`, {
    method: 'PUT',
    headers: {
      'Content-Type': contentType,
      'Content-MD5': contentMd5,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      Authorization: authorization,
    },
    body: xmlBody,
  });

  if (s3Res.ok) {
    return {
      ok: true,
      status: 200,
      message: `Đã cấu hình CORS S3 thành công cho bucket ${bucket}!`,
    };
  }

  const s3Err = await s3Res.text();
  return {
    ok: false,
    status: s3Res.status,
    message: `Key Backblaze hợp lệ nhưng chưa có quyền writeBuckets (quyền hiện tại: ${capabilities.join(', ') || 'không rõ'}). Lỗi S3 (HTTP ${s3Res.status}): ${s3Err.slice(0, 180)}`,
  };
}

// --- Douyin URL helpers ---
function extractFirstUrl(rawText: string): string {
  const match = rawText.match(/https?:\/\/[^\s"'<>]+/i);
  return match ? match[0].replace(/[),.!?;:]+$/, '') : rawText.trim();
}

function extractDouyinVideoId(url: string): string | null {
  const m1 = url.match(/\/video\/(\d{8,})/);
  if (m1) return m1[1];
  const m2 = url.match(/[?&](?:modal_id|vid|aweme_id)=(\d{8,})/);
  if (m2) return m2[1];
  return null;
}

async function resolveDouyinUrl(rawInput: string) {
  const cleanUrl = extractFirstUrl(rawInput);
  if (!/^https?:\/\//i.test(cleanUrl)) {
    throw new Error('Link Douyin không hợp lệ. Vui lòng dán link bắt đầu bằng https://');
  }

  let canonicalUrl = cleanUrl;
  let title = '';

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(cleanUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
        Accept: 'text/html,application/xhtml+xml',
      },
    });
    clearTimeout(timer);

    if (res.url && res.url.startsWith('http')) {
      canonicalUrl = res.url.split('?')[0].includes('/video/') ? res.url.split('?')[0] : res.url;
    }
    const html = await res.text();
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (titleMatch && titleMatch[1] && !titleMatch[1].includes('验证码')) {
      title = titleMatch[1].replace(/\s*-\s*抖音\s*$/, '').trim();
    }
  } catch {
    // Douyin có thể chặn IP datacenter của Cloudflare; vẫn giữ URL gốc để Worker yt-dlp xử lý.
  }

  const videoId = extractDouyinVideoId(canonicalUrl) || extractDouyinVideoId(cleanUrl);
  if (videoId && !canonicalUrl.includes('/video/')) {
    canonicalUrl = `https://www.douyin.com/video/${videoId}`;
  }

  return {
    cleanUrl,
    canonicalUrl,
    videoId,
    title: title || undefined,
    note: videoId
      ? `Đã nhận diện video Douyin ID ${videoId}. Tác vụ sẽ được lưu vào hàng đợi Supabase.`
      : 'Đã chuẩn hóa link Douyin. Video thực sẽ được tải bởi Worker yt-dlp ở Giai đoạn 8.',
  };
}

// --- AI Translation batching via Gemini ---
async function translateBatchWithGemini(
  geminiKey: string,
  batch: Array<{ index: number; chineseText: string }>,
  glossary: Array<{ chinese: string; vietnamese: string; category: string }>
): Promise<
  Array<{
    index: number;
    vietnameseText: string;
    speaker: 'male' | 'female' | 'narrator';
    characterName: string;
  }>
> {
  const glossaryText =
    glossary.length > 0
      ? glossary
          .map((g) => `- "${g.chinese}" => "${g.vietnamese}" (${g.category})`)
          .join('\n')
      : '(Chưa có từ điển riêng)';

  const prompt = `Bạn là biên dịch viên chuyên nghiệp dịch phụ đề phim Trung Quốc / phim ngắn Douyin sang tiếng Việt tự nhiên, giàu cảm xúc, đúng ngữ cảnh đối thoại.

Từ điển tên riêng & thuật ngữ bắt buộc giữ đúng:
${glossaryText}

Nhiệm vụ: Dịch từng câu thoại tiếng Trung trong mảng JSON sau sang tiếng Việt, giữ nguyên trường "index", đoán hợp lý người nói ("male", "female", hoặc "narrator") và tên ngắn nhân vật ("Nam chính", "Nữ chính", "Người dẫn chuyện", hoặc tên nhân vật nếu rõ).

Trả về ĐÚNG 1 mảng JSON gồm các phần tử dạng:
[{"index": 1, "vietnameseText": "...", "speaker": "male", "characterName": "Nam chính"}]

Danh sách câu cần dịch:
${JSON.stringify(batch)}`;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.25,
        },
      }),
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API lỗi (${res.status}): ${errText.slice(0, 220)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };

  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();

  const parsed = JSON.parse(cleaned) as Array<{
    index: number;
    vietnameseText?: string;
    speaker?: string;
    characterName?: string;
  }>;

  return parsed.map((item) => {
    const sp =
      item.speaker === 'female' || item.speaker === 'narrator' ? item.speaker : 'male';
    return {
      index: Number(item.index),
      vietnameseText: cleanStr(item.vietnameseText),
      speaker: sp,
      characterName: cleanStr(item.characterName) || (sp === 'female' ? 'Nữ chính' : 'Nam chính'),
    };
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: getCorsHeaders(env, request) });
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    try {
      // 1. Health check
      if (request.method === 'GET' && (pathname === '/' || pathname === '/api/health')) {
        return jsonResponse(
          {
            ok: true,
            service: 'ai-movie-translator-api',
            hasUrl: Boolean(cleanStr(env.SUPABASE_URL)),
            hasAnon: Boolean(cleanStr(env.SUPABASE_ANON_KEY)),
            hasService: Boolean(cleanStr(env.SUPABASE_SERVICE_ROLE_KEY)),
            hasS3: Boolean(
              cleanStr(env.S3_ENDPOINT) &&
                cleanStr(env.S3_BUCKET) &&
                cleanStr(env.S3_ACCESS_KEY_ID) &&
                cleanStr(env.S3_SECRET_ACCESS_KEY)
            ),
            hasGroq: Boolean(cleanStr(env.GROQ_API_KEY)),
            hasGemini: Boolean(cleanStr(env.GEMINI_API_KEY)),
            envKeys: Object.keys(env).sort(),
          },
          200,
          env,
          request
        );
      }

      // 2. Admin: Configure Backblaze B2 CORS
      if (request.method === 'POST' && pathname === '/api/admin/configure-b2-cors') {
        const auth = await verifyUserAndProfile(request, env);
        if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status, env, request);
        if (auth.profile.role !== 'admin') {
          return jsonResponse({ error: 'Chỉ Admin mới có quyền cấu hình CORS Backblaze B2.' }, 403, env, request);
        }

        const result = await configureB2CorsNativeOrS3(env);
        if (!result.ok) {
          return jsonResponse(
            { error: result.message },
            result.status >= 400 ? result.status : 500,
            env,
            request
          );
        }

        return jsonResponse({ ok: true, message: result.message }, 200, env, request);
      }

      // 3. Presign upload URL to Backblaze B2
      if (request.method === 'POST' && pathname === '/api/upload/presign') {
        const auth = await verifyUserAndProfile(request, env);
        if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status, env, request);
        if (auth.profile.status === 'restricted') {
          return jsonResponse({ error: 'Tài khoản của bạn đang bị giới hạn quyền tải lên.' }, 403, env, request);
        }

        const body = (await request.json()) as {
          projectId: string;
          episodeTitle: string;
          fileName: string;
          fileFormat: 'MP4' | 'MOV' | 'MKV';
          fileSizeBytes: number;
          durationSec: number;
          sourceAspect: '9:16' | '16:9';
          exportAspect: '9:16' | '16:9';
          verticalFillMode: 'crop' | 'blur';
          exportQuality: '720p' | '1080p';
          outputMode: 'vietsub' | 'voiceover' | 'both';
          subtitleStyle: Record<string, unknown>;
          voiceoverConfig: Record<string, unknown>;
        };

        const fileSize = Number(body.fileSizeBytes || 0);
        const used = Number(auth.profile.storage_used_bytes || 0);
        const limit = Number(auth.profile.storage_limit_bytes || 5_368_709_120);
        if (fileSize > 0 && used + fileSize > limit) {
          return jsonResponse({ error: 'Dung lượng lưu trữ của tài khoản đã đạt giới hạn.' }, 400, env, request);
        }

        const jobId = crypto.randomUUID();
        const safeFileName = (body.fileName || 'video.mp4').replace(/[^a-zA-Z0-9._-]/g, '_');
        const storageKey = `inputs/${auth.userId}/${jobId}/${safeFileName}`;
        const uploadUrl = await createPresignedS3Url(env, 'PUT', storageKey, 3600);

        const jobPayload: Record<string, unknown> = {
          id: jobId,
          project_id: body.projectId,
          owner_id: auth.userId,
          episode_title: body.episodeTitle || safeFileName,
          file_name: body.fileName || safeFileName,
          file_format: body.fileFormat || 'MP4',
          file_size_bytes: fileSize,
          duration_sec: Math.round(Number(body.durationSec || 0)),
          source_aspect: body.sourceAspect || '9:16',
          export_aspect: body.exportAspect || 'original',
          vertical_fill_mode: body.verticalFillMode || 'blur',
          export_quality: body.exportQuality || '1080p',
          output_mode: body.outputMode || 'both',
          status: 'Uploading',
          progress_percent: 2,
          subtitle_style: body.subtitleStyle || {},
          voiceover_config: body.voiceoverConfig || {},
          source_type: 'upload',
          input_storage_key: storageKey,
        };

        let insertRes = await supaRestFetch(env, auth.authHeader, '/rest/v1/episode_jobs', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(jobPayload),
        });

        if (!insertRes.ok) {
          const err1 = await insertRes.text();
          if (err1.includes('input_storage_key') || err1.includes('source_type')) {
            delete jobPayload.input_storage_key;
            delete jobPayload.source_type;
            insertRes = await supaRestFetch(env, auth.authHeader, '/rest/v1/episode_jobs', {
              method: 'POST',
              headers: { Prefer: 'return=representation' },
              body: JSON.stringify(jobPayload),
            });
          } else {
            return jsonResponse(
              { error: `Không lưu được tác vụ vào Supabase (${insertRes.status}): ${err1.slice(0, 200)}` },
              400,
              env,
              request
            );
          }
        }

        if (!insertRes.ok) {
          const err2 = await insertRes.text();
          return jsonResponse(
            { error: `Không lưu được tác vụ vào Supabase (${insertRes.status}): ${err2.slice(0, 200)}` },
            400,
            env,
            request
          );
        }

        return jsonResponse({ jobId, uploadUrl, storageKey }, 200, env, request);
      }

      // 4. Mark upload complete
      if (request.method === 'POST' && pathname === '/api/upload/complete') {
        const auth = await verifyUserAndProfile(request, env);
        if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status, env, request);

        const body = (await request.json()) as { jobId?: string };
        if (!body.jobId) {
          return jsonResponse({ error: 'Thiếu jobId.' }, 400, env, request);
        }

        const updateRes = await supaRestFetch(
          env,
          auth.authHeader,
          `/rest/v1/episode_jobs?id=eq.${encodeURIComponent(body.jobId)}&owner_id=eq.${encodeURIComponent(auth.userId)}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              status: 'Pending',
              progress_percent: 10,
              updated_at: new Date().toISOString(),
            }),
          }
        );

        if (!updateRes.ok) {
          const errText = await updateRes.text();
          return jsonResponse(
            { error: `Không cập nhật được trạng thái tác vụ (${updateRes.status}): ${errText.slice(0, 180)}` },
            400,
            env,
            request
          );
        }

        return jsonResponse({ ok: true, jobId: body.jobId }, 200, env, request);
      }

      // 5. Protected download URL
      if (request.method === 'POST' && pathname === '/api/jobs/download-url') {
        const auth = await verifyUserAndProfile(request, env);
        if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status, env, request);

        const body = (await request.json()) as { jobId?: string; target?: 'input' | 'output' };
        if (!body.jobId) {
          return jsonResponse({ error: 'Thiếu jobId.' }, 400, env, request);
        }

        const jobRes = await supaRestFetch(
          env,
          auth.authHeader,
          `/rest/v1/episode_jobs?id=eq.${encodeURIComponent(body.jobId)}&select=*&limit=1`,
          { method: 'GET' }
        );

        if (!jobRes.ok) {
          return jsonResponse({ error: 'Không tìm thấy thông tin tác vụ trên Supabase.' }, 404, env, request);
        }

        const jobs = (await jobRes.json()) as Array<Record<string, unknown>>;
        if (jobs.length === 0) {
          return jsonResponse({ error: 'Không tìm thấy tác vụ.' }, 404, env, request);
        }

        const job = jobs[0];
        if (job.owner_id !== auth.userId && auth.profile.role !== 'admin') {
          return jsonResponse({ error: 'Bạn không có quyền tải video này.' }, 403, env, request);
        }

        const target = body.target === 'input' ? 'input' : 'output';
        const storageKey =
          target === 'input'
            ? cleanStr(job.input_storage_key)
            : cleanStr(job.output_storage_key);

        if (!storageKey) {
          return jsonResponse(
            {
              error:
                target === 'input'
                  ? 'Tác vụ này chưa có file video gốc trên kho Backblaze B2.'
                  : 'Video đầu ra chưa được render xong.',
            },
            404,
            env,
            request
          );
        }

        const downloadUrl = await createPresignedS3Url(env, 'GET', storageKey, 3600);
        return jsonResponse({ downloadUrl }, 200, env, request);
      }

      // 6. Inspect Douyin link
      if (request.method === 'POST' && pathname === '/api/douyin/inspect') {
        const auth = await verifyUserAndProfile(request, env);
        if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status, env, request);

        const body = (await request.json()) as { douyinUrl?: string };
        if (!body.douyinUrl) {
          return jsonResponse({ error: 'Vui lòng nhập link Douyin.' }, 400, env, request);
        }

        const info = await resolveDouyinUrl(body.douyinUrl);
        return jsonResponse(info, 200, env, request);
      }

      // 7. Import Douyin link & queue job in Supabase
      if (request.method === 'POST' && pathname === '/api/import/douyin') {
        const auth = await verifyUserAndProfile(request, env);
        if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status, env, request);
        if (auth.profile.status === 'restricted') {
          return jsonResponse({ error: 'Tài khoản của bạn đang bị giới hạn.' }, 403, env, request);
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

        if (!body.projectId || !body.douyinUrl) {
          return jsonResponse({ error: 'Thiếu dự án hoặc link Douyin.' }, 400, env, request);
        }

        const info = await resolveDouyinUrl(body.douyinUrl);
        const jobId = crypto.randomUUID();
        const fileName = info.videoId ? `douyin_${info.videoId}.mp4` : 'douyin_video.mp4';

        const jobPayload: Record<string, unknown> = {
          id: jobId,
          project_id: body.projectId,
          owner_id: auth.userId,
          episode_title: body.episodeTitle || info.title || `Douyin ${info.videoId || 'Video'}`,
          file_name: fileName,
          file_format: 'MP4',
          file_size_bytes: 0,
          duration_sec: Math.round(Number(body.durationSec || 60)),
          source_aspect: '9:16',
          export_aspect: body.exportAspect || 'original',
          vertical_fill_mode: body.verticalFillMode || 'blur',
          export_quality: body.exportQuality || '1080p',
          output_mode: body.outputMode || 'both',
          status: 'Pending',
          progress_percent: 5,
          subtitle_style: body.subtitleStyle || {},
          voiceover_config: body.voiceoverConfig || {},
          source_type: 'douyin_url',
          source_url: info.canonicalUrl,
        };

        const insertRes = await supaRestFetch(env, auth.authHeader, '/rest/v1/episode_jobs', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(jobPayload),
        });

        if (!insertRes.ok) {
          const errText = await insertRes.text();
          return jsonResponse(
            { error: `Không lưu được link Douyin vào Supabase (${insertRes.status}): ${errText.slice(0, 220)}` },
            400,
            env,
            request
          );
        }

        return jsonResponse(
          {
            jobId,
            canonicalUrl: info.canonicalUrl,
            videoId: info.videoId,
            fileName,
            downloadedToStorage: false,
            note: 'Đã lưu link Douyin vào hàng đợi Supabase.',
          },
          200,
          env,
          request
        );
      }

      // 8. AI Stage 5: Transcribe Chinese audio via Groq Whisper (whisper-large-v3-turbo)
      if (request.method === 'POST' && pathname === '/api/ai/transcribe') {
        const auth = await verifyUserAndProfile(request, env);
        if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status, env, request);

        const groqKey = cleanStr(env.GROQ_API_KEY);
        if (!groqKey) {
          return jsonResponse(
            {
              error: 'Worker chưa có biến GROQ_API_KEY trên Cloudflare. Hãy thêm GROQ_API_KEY miễn phí từ console.groq.com.',
              code: 'MISSING_AI_KEY',
            },
            503,
            env,
            request
          );
        }

        const contentType = request.headers.get('Content-Type') || '';
        const groqForm = new FormData();
        groqForm.append('model', 'whisper-large-v3-turbo');
        groqForm.append('language', 'zh');
        groqForm.append('response_format', 'verbose_json');
        groqForm.append('timestamp_granularities[]', 'segment');

        let jobId = '';
        let offsetSec = 0;

        if (contentType.includes('multipart/form-data')) {
          const inForm = await request.formData();
          const audioField = inForm.get('audio');
          jobId = cleanStr(inForm.get('jobId'));
          offsetSec = Number(inForm.get('offsetSec') || 0) || 0;

          if (!audioField || typeof audioField === 'string') {
            return jsonResponse({ error: 'Thiếu dữ liệu âm thanh (audio).' }, 400, env, request);
          }
          groqForm.append('file', audioField, audioField.name || 'audio.wav');
        } else {
          const body = (await request.json()) as { jobId?: string };
          jobId = cleanStr(body.jobId);
          if (!jobId) {
            return jsonResponse({ error: 'Thiếu jobId.' }, 400, env, request);
          }

          const jobRes = await supaRestFetch(
            env,
            auth.authHeader,
            `/rest/v1/episode_jobs?id=eq.${encodeURIComponent(jobId)}&select=*&limit=1`,
            { method: 'GET' }
          );
          const jobs = jobRes.ok ? ((await jobRes.json()) as Array<Record<string, unknown>>) : [];
          if (jobs.length === 0) {
            return jsonResponse({ error: 'Không tìm thấy tác vụ trên Supabase.' }, 404, env, request);
          }
          const job = jobs[0];
          const storageKey = cleanStr(job.input_storage_key);
          if (!storageKey) {
            return jsonResponse({ error: 'Tác vụ này chưa có file video trên Backblaze B2.' }, 400, env, request);
          }
          const presignedGet = await createPresignedS3Url(env, 'GET', storageKey, 600);
          groqForm.append('url', presignedGet);
        }

        const groqRes = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${groqKey}`,
          },
          body: groqForm,
        });

        if (!groqRes.ok) {
          const errText = await groqRes.text();
          return jsonResponse(
            { error: `Groq Whisper lỗi (${groqRes.status}): ${errText.slice(0, 220)}` },
            groqRes.status >= 400 ? groqRes.status : 500,
            env,
            request
          );
        }

        const groqData = (await groqRes.json()) as {
          text?: string;
          segments?: Array<{ start?: number; end?: number; text?: string }>;
        };

        const rawSegments = Array.isArray(groqData.segments) ? groqData.segments : [];
        const segments = rawSegments
          .map((s) => ({
            startSec: Number(((s.start || 0) + offsetSec).toFixed(2)),
            endSec: Number(((s.end || (s.start || 0) + 2) + offsetSec).toFixed(2)),
            chineseText: cleanStr(s.text),
          }))
          .filter((s) => s.chineseText.length > 0);

        if (jobId) {
          await supaRestFetch(
            env,
            auth.authHeader,
            `/rest/v1/episode_jobs?id=eq.${encodeURIComponent(jobId)}`,
            {
              method: 'PATCH',
              body: JSON.stringify({
                status: 'Translating',
                progress_percent: 55,
                updated_at: new Date().toISOString(),
              }),
            }
          );
        }

        return jsonResponse({ segments }, 200, env, request);
      }

      // 9. AI Stage 6: Translate Chinese cues -> Vietnamese via Gemini + save subtitle_cues
      if (request.method === 'POST' && pathname === '/api/ai/translate') {
        const auth = await verifyUserAndProfile(request, env);
        if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status, env, request);

        const geminiKey = cleanStr(env.GEMINI_API_KEY);
        if (!geminiKey) {
          return jsonResponse(
            {
              error: 'Worker chưa có biến GEMINI_API_KEY trên Cloudflare. Hãy thêm GEMINI_API_KEY miễn phí từ aistudio.google.com/apikey.',
              code: 'MISSING_AI_KEY',
            },
            503,
            env,
            request
          );
        }

        const body = (await request.json()) as {
          jobId?: string;
          projectId?: string;
          cues?: RawCueInput[];
          glossary?: Array<{ chinese: string; vietnamese: string; category: string }>;
        };

        const inputCues = Array.isArray(body.cues) ? body.cues : [];
        if (inputCues.length === 0) {
          return jsonResponse({ error: 'Không có câu thoại nào để dịch.' }, 400, env, request);
        }

        let glossary = Array.isArray(body.glossary) ? body.glossary : [];
        if (glossary.length === 0 && body.projectId) {
          const glossRes = await supaRestFetch(
            env,
            auth.authHeader,
            `/rest/v1/glossary_terms?project_id=eq.${encodeURIComponent(body.projectId)}&select=chinese_term,vietnamese_term,category`,
            { method: 'GET' }
          );
          if (glossRes.ok) {
            const rows = (await glossRes.json()) as Array<{
              chinese_term: string;
              vietnamese_term: string;
              category: string;
            }>;
            glossary = rows.map((r) => ({
              chinese: r.chinese_term,
              vietnamese: r.vietnamese_term,
              category: r.category,
            }));
          }
        }

        const indexed = inputCues.map((c, i) => ({
          index: i + 1,
          startSec: Number(c.startSec || 0),
          endSec: Math.max(Number(c.startSec || 0) + 0.5, Number(c.endSec || 0)),
          chineseText: cleanStr(c.chineseText),
        }));

        const translatedMap = new Map<
          number,
          { vietnameseText: string; speaker: 'male' | 'female' | 'narrator'; characterName: string }
        >();

        const BATCH_SIZE = 35;
        for (let i = 0; i < indexed.length; i += BATCH_SIZE) {
          const slice = indexed.slice(i, i + BATCH_SIZE).map((c) => ({
            index: c.index,
            chineseText: c.chineseText,
          }));
          const batchResult = await translateBatchWithGemini(geminiKey, slice, glossary);
          for (const item of batchResult) {
            translatedMap.set(item.index, {
              vietnameseText: item.vietnameseText,
              speaker: item.speaker,
              characterName: item.characterName,
            });
          }
        }

        const finalCues = indexed.map((c) => {
          const tr = translatedMap.get(c.index);
          return {
            id: crypto.randomUUID(),
            index: c.index,
            startSec: c.startSec,
            endSec: c.endSec,
            chineseText: c.chineseText,
            vietnameseText: tr?.vietnameseText || c.chineseText,
            speaker: tr?.speaker || ('male' as const),
            characterName: tr?.characterName || 'Nhân vật',
          };
        });

        const jobId = cleanStr(body.jobId);
        if (jobId) {
          await supaRestFetch(
            env,
            auth.authHeader,
            `/rest/v1/subtitle_cues?job_id=eq.${encodeURIComponent(jobId)}`,
            { method: 'DELETE' }
          );

          await supaRestFetch(env, auth.authHeader, '/rest/v1/subtitle_cues', {
            method: 'POST',
            body: JSON.stringify(
              finalCues.map((c) => ({
                id: c.id,
                job_id: jobId,
                owner_id: auth.userId,
                cue_index: c.index,
                start_sec: c.startSec,
                end_sec: c.endSec,
                chinese_text: c.chineseText,
                vietnamese_text: c.vietnameseText,
                speaker: c.speaker,
                character_name: c.characterName,
              }))
            ),
          });

          await supaRestFetch(
            env,
            auth.authHeader,
            `/rest/v1/episode_jobs?id=eq.${encodeURIComponent(jobId)}`,
            {
              method: 'PATCH',
              body: JSON.stringify({
                status: 'Completed',
                progress_percent: 100,
                updated_at: new Date().toISOString(),
              }),
            }
          );
        }

        return jsonResponse({ cues: finalCues, status: 'Completed' }, 200, env, request);
      }

      return jsonResponse({ error: `Không tìm thấy đường dẫn ${pathname}` }, 404, env, request);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi không xác định trên Worker.';
      return jsonResponse({ error: msg }, 500, env, request);
    }
  },
};
