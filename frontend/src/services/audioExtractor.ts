export interface ExtractedAudioChunk {
  blob: Blob;
  fileName: string;
  offsetSec: number;
  durationSec: number;
}

const TARGET_SAMPLE_RATE = 16_000;
const CHUNK_DURATION_SEC = 420; // 7 phút (~13.4 MB WAV mono 16kHz, luôn nhỏ hơn giới hạn 25MB của Groq)

function writeAsciiString(view: DataView, offset: number, text: string) {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function encodeMonoWav(samples: Float32Array, sampleRate: number): Blob {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  writeAsciiString(view, 0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeAsciiString(view, 8, 'WAVE');
  writeAsciiString(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAsciiString(view, 36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(
      offset,
      clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff,
      true
    );
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export async function extractAudioChunksFromFile(
  file: File,
  onStatus?: (message: string) => void
): Promise<ExtractedAudioChunk[]> {
  try {
    onStatus?.('Đang đọc và giải mã âm thanh từ video trên trình duyệt...');
    const arrayBuffer = await file.arrayBuffer();

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;

    if (!AudioCtx) {
      throw new Error('Trình duyệt không hỗ trợ Web Audio API.');
    }

    const decodeCtx = new AudioCtx();
    let decoded: AudioBuffer;
    try {
      decoded = await decodeCtx.decodeAudioData(arrayBuffer);
    } finally {
      await decodeCtx.close().catch(() => undefined);
    }

    if (decoded.duration <= 0 || decoded.numberOfChannels === 0) {
      throw new Error('Video không có luồng âm thanh.');
    }

    onStatus?.('Đang nén âm thanh về chuẩn 16kHz cho AI nhận diện tiếng Trung...');
    const targetLength = Math.max(
      1,
      Math.ceil(decoded.duration * TARGET_SAMPLE_RATE)
    );
    const offlineCtx = new OfflineAudioContext(
      1,
      targetLength,
      TARGET_SAMPLE_RATE
    );
    const source = offlineCtx.createBufferSource();
    source.buffer = decoded;
    source.connect(offlineCtx.destination);
    source.start(0);

    const rendered = await offlineCtx.startRendering();
    const monoSamples = rendered.getChannelData(0);
    const samplesPerChunk = CHUNK_DURATION_SEC * TARGET_SAMPLE_RATE;

    const chunks: ExtractedAudioChunk[] = [];
    let partIndex = 1;
    for (let start = 0; start < monoSamples.length; start += samplesPerChunk) {
      const end = Math.min(monoSamples.length, start + samplesPerChunk);
      const slice = monoSamples.subarray(start, end);
      const wavBlob = encodeMonoWav(slice, TARGET_SAMPLE_RATE);
      chunks.push({
        blob: wavBlob,
        fileName: `audio_part_${partIndex}.wav`,
        offsetSec: Number((start / TARGET_SAMPLE_RATE).toFixed(2)),
        durationSec: Number(((end - start) / TARGET_SAMPLE_RATE).toFixed(2)),
      });
      partIndex += 1;
    }

    return chunks;
  } catch (err) {
    // Fallback cho file nhỏ <= 24MB nếu codec trình duyệt không decode trực tiếp được
    if (file.size <= 24 * 1024 * 1024) {
      return [
        {
          blob: file,
          fileName: file.name,
          offsetSec: 0,
          durationSec: 0,
        },
      ];
    }
    throw new Error(
      err instanceof Error
        ? `Không tách được âm thanh từ file lớn (${err.message}). Hãy thử file MP4 chuẩn H.264/AAC hoặc cắt nhỏ dưới 24MB.`
        : 'Không tách được âm thanh từ video này trên trình duyệt.'
    );
  }
}
