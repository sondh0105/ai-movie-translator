// AI Movie Translator - backend (Cloudflare Worker)
// Endpoints:
//   GET  /api/config      -> khả năng của server (có Gemini không, có cần mật khẩu không)
//   POST /api/transcribe  -> audio WAV (body thô) => các đoạn thoại có mốc thời gian
//   POST /api/translate   -> mảng đoạn thoại => bản dịch tiếng Việt (có từ điển tên riêng)
//   POST /api/tts         -> văn bản => âm thanh PCM 16-bit 24kHz (cần GEMINI_API_KEY)

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

const fail = (message, status = 400) => json({ error: message }, status);

function checkAuth(request, env) {
  if (!env.APP_PASSWORD) return true;
  return request.headers.get("x-app-password") === env.APP_PASSWORD;
}

function bytesToBase64(bytes) {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

async function withRetry(fn, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 600 * (i + 1) ** 2));
    }
  }
  throw last;
}

// ---------------------------------------------------------------- Phiên âm
async function handleTranscribe(request, env) {
  const buf = new Uint8Array(await request.arrayBuffer());
  if (buf.length < 1000) return fail("Âm thanh trống hoặc quá ngắn");
  if (buf.length > 12 * 1024 * 1024) return fail("Đoạn âm thanh quá lớn (tối đa 12MB)", 413);

  const url = new URL(request.url);
  const lang = url.searchParams.get("lang") || "zh";
  const offset = parseFloat(url.searchParams.get("offset") || "0") || 0;
  const audio = bytesToBase64(buf);

  const res = await withRetry(() =>
    env.AI.run(env.WORKERS_AI_WHISPER || "@cf/openai/whisper-large-v3-turbo", {
      audio,
      task: "transcribe",
      language: lang,
      vad_filter: true,
      condition_on_previous_text: false,
    })
  );

  let segments = (res.segments || [])
    .map((s) => ({ start: s.start + offset, end: s.end + offset, text: String(s.text || "").trim() }))
    .filter((s) => s.text && s.end > s.start);

  // Một số bản Whisper không trả segments: dựng từ VTT
  if (!segments.length && res.vtt) segments = parseVtt(res.vtt, offset);
  if (!segments.length && res.text) {
    segments = [{ start: offset, end: offset + 3, text: String(res.text).trim() }];
  }
  return json({ segments });
}

function parseVtt(vtt, offset) {
  const out = [];
  const blocks = vtt.split(/\n\s*\n/);
  const t = (s) => {
    const p = s.trim().split(":").map(parseFloat);
    return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
  };
  for (const b of blocks) {
    const m = b.match(/([\d:.]+)\s+-->\s+([\d:.]+)\s*\n([\s\S]+)/);
    if (m) out.push({ start: t(m[1]) + offset, end: t(m[2]) + offset, text: m[3].replace(/\n/g, " ").trim() });
  }
  return out;
}

// ---------------------------------------------------------------- Dịch
const STYLE_GUIDE = {
  modern:
    "Phim hiện đại. Dùng xưng hô tự nhiên của người Việt hiện nay (tôi/anh/chị/em/cậu/tớ/mày/tao) theo quan hệ và ngữ cảnh.",
  ancient:
    "Phim cổ trang/kiếm hiệp/tiên hiệp. Dùng văn phong cổ trang: ta/ngươi/huynh/muội/sư phụ/bệ hạ/thần/tiểu nhân... phù hợp thân phận. Giữ từ Hán Việt cho chức danh, môn phái, chiêu thức.",
  short:
    "Video ngắn/phim ngắn đời thường. Câu ngắn gọn, tự nhiên, dễ đọc nhanh, đúng ngôn ngữ mạng và đời sống.",
  comedy: "Phim hài. Giữ được tính hài hước, dùng cách nói đời thường, có thể việt hóa chơi chữ nếu cần.",
};

function buildTranslatePrompt({ items, glossary, style, context, tts }) {
  const rules = [
    "Bạn là biên dịch viên phụ đề phim chuyên nghiệp, dịch tiếng Trung sang tiếng Việt.",
    STYLE_GUIDE[style] || STYLE_GUIDE.modern,
    "Quy tắc:",
    "- Dịch sát nghĩa nhưng tự nhiên, như người Việt nói, KHÔNG dịch word-by-word.",
    "- Mỗi dòng đầu vào tương ứng đúng MỘT dòng đầu ra, giữ nguyên số thứ tự, không gộp, không bỏ, không thêm.",
    "- Câu ngắn gọn để người xem kịp đọc (tối đa khoảng 17 ký tự/giây).",
    "- Tên người, địa danh: dùng đúng từ điển bên dưới; nếu chưa có thì phiên âm Hán Việt nhất quán.",
    "- Sửa lỗi nhận dạng giọng nói rõ ràng (đồng âm sai chữ) dựa trên ngữ cảnh.",
    "- Không giải thích, không chú thích, chỉ xuất bản dịch.",
  ];
  if (tts) rules.push("- Văn bản sẽ được đọc thành tiếng: viết câu trôi chảy, hạn chế ký hiệu, viết số bằng chữ khi cần.");
  const gl = glossary && glossary.trim() ? `Từ điển (Trung = Việt):\n${glossary.trim()}\n` : "";
  const cx = context && context.trim() ? `Bối cảnh phim: ${context.trim()}\n` : "";
  const body = items.map((it) => `[${it.i}] ${it.text}`).join("\n");
  return {
    system: rules.join("\n"),
    user: `${cx}${gl}\nĐịnh dạng đầu ra: mỗi dòng "[số] bản dịch".\n\n${body}`,
  };
}

function parseNumbered(text, expectedIds) {
  const map = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/^\s*\[(\d+)\]\s*(.*)$/);
    if (m) map.set(Number(m[1]), m[2].trim());
  }
  return expectedIds.map((id) => map.get(id) ?? "");
}

async function llmWorkersAI(env, system, user) {
  const r = await withRetry(() =>
    env.AI.run(env.WORKERS_AI_LLM || "@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature: 0.3,
      max_tokens: 4096,
    })
  );
  return typeof r.response === "string" ? r.response : JSON.stringify(r.response ?? "");
}

async function llmGemini(env, system, user) {
  if (!env.GEMINI_API_KEY) throw new Error("Chưa cấu hình GEMINI_API_KEY");
  const model = env.GEMINI_MODEL || "gemini-2.5-flash";
  const r = await withRetry(async () => {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: { temperature: 0.3 },
        }),
      }
    );
    if (!resp.ok) throw new Error(`Gemini ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
    return resp.json();
  });
  return r.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
}

async function handleTranslate(request, env) {
  const body = await request.json();
  const items = (body.items || []).slice(0, 60);
  if (!items.length) return fail("Không có nội dung để dịch");

  const provider = body.provider || env.TRANSLATE_PROVIDER || "workers-ai";
  const { system, user } = buildTranslatePrompt({
    items,
    glossary: body.glossary,
    style: body.style,
    context: body.context,
    tts: !!body.forTts,
  });
  const ids = items.map((i) => i.i);
  const call = provider === "gemini" ? llmGemini : llmWorkersAI;

  let out = parseNumbered(await call(env, system, user), ids);

  // Dòng nào bị thiếu thì dịch lại riêng, tối đa 1 lần
  const missing = items.filter((_, k) => !out[k]);
  if (missing.length) {
    const p2 = buildTranslatePrompt({ items: missing, glossary: body.glossary, style: body.style, context: body.context });
    const again = parseNumbered(await call(env, p2.system, p2.user), missing.map((m) => m.i));
    missing.forEach((m, k) => {
      out[ids.indexOf(m.i)] = again[k] || "";
    });
  }
  return json({ translations: out, provider });
}

// ---------------------------------------------------------------- TTS
const VOICES = ["Kore", "Puck", "Charon", "Zephyr", "Aoede", "Fenrir", "Leda", "Orus"];

async function handleTts(request, env) {
  if (!env.GEMINI_API_KEY) return fail("Server chưa có GEMINI_API_KEY nên không tạo được giọng AI. Dùng giọng trình duyệt.", 501);
  const { text, voice, style } = await request.json();
  const clean = String(text || "").trim().slice(0, 500);
  if (!clean) return fail("Thiếu văn bản");
  const voiceName = VOICES.includes(voice) ? voice : "Kore";
  const prompt = style ? `${style}: ${clean}` : clean;
  const model = env.GEMINI_TTS_MODEL || "gemini-2.5-flash-preview-tts";

  const r = await withRetry(async () => {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
          },
        }),
      }
    );
    if (!resp.ok) throw new Error(`Gemini TTS ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
    return resp.json();
  });
  const b64 = r.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData?.data;
  if (!b64) return fail("Không nhận được âm thanh từ Gemini", 502);
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return new Response(bin, {
    headers: { "content-type": "audio/L16;rate=24000", "cache-control": "no-store" },
  });
}

// ---------------------------------------------------------------- Router
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    if (url.pathname === "/api/config") {
      return json({
        needsPassword: !!env.APP_PASSWORD,
        gemini: !!env.GEMINI_API_KEY,
        defaultProvider: env.TRANSLATE_PROVIDER || "workers-ai",
        voices: VOICES,
      });
    }
    if (!checkAuth(request, env)) return fail("Sai mật khẩu", 401);
    if (request.method !== "POST") return fail("Method not allowed", 405);

    try {
      switch (url.pathname) {
        case "/api/transcribe":
          return await handleTranscribe(request, env);
        case "/api/translate":
          return await handleTranslate(request, env);
        case "/api/tts":
          return await handleTts(request, env);
        default:
          return fail("Không tìm thấy", 404);
      }
    } catch (e) {
      return fail(String(e.message || e), 500);
    }
  },
};
