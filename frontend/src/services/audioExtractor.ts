export const MAX_PART_DURATION_SEC = 180; // Giới hạn tối đa 3 phút (180 giây) cho mỗi phần dịch

export interface ExtractedAudioChunk {
  partIndex: number;
  blob: Blob;
  fileName: string;
  startSec: number;
  endSec: number;
  offsetSec: number;
  durationSec: number;
}

const TARGET_SAMPLE_RATE = 16_000;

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
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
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
  onStatus?: (message: string) => void,
  range?: { startSec?: number; endSec?: number }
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

    onStatus?.('Đang cắt âm thanh theo chuẩn 3 phút/phần (16kHz)...');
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

    const rangeStartSec = Math.max(0, range?.startSec ?? 0);
    const rangeEndSec = Math.min(
      decoded.duration,
      range?.endSec && range.endSec > rangeStartSec
        ? range.endSec
        : decoded.duration
    );

    const startSample = Math.min(
      monoSamples.length,
      Math.floor(rangeStartSec * TARGET_SAMPLE_RATE)
    );
    const endSample = Math.min(
      monoSamples.length,
      Math.ceil(rangeEndSec * TARGET_SAMPLE_RATE)
    );

    const samplesPerChunk = MAX_PART_DURATION_SEC * TARGET_SAMPLE_RATE;
    const chunks: ExtractedAudioChunk[] = [];
    let partIndex = 1;

    for (let start = startSample; start < endSample; start += samplesPerChunk) {
      const end = Math.min(endSample, start + samplesPerChunk);
      if (end <= start) break;
      const slice = monoSamples.subarray(start, end);
      const wavBlob = encodeMonoWav(slice, TARGET_SAMPLE_RATE);
      const partStartSec = Number((start / TARGET_SAMPLE_RATE).toFixed(2));
      const partEndSec = Number((end / TARGET_SAMPLE_RATE).toFixed(2));
      chunks.push({
        partIndex,
        blob: wavBlob,
        fileName: `audio_part_${partIndex}.wav`,
        startSec: partStartSec,
        endSec: partEndSec,
        offsetSec: 0,
        durationSec: Number((partEndSec - partStartSec).toFixed(2)),
      });
      partIndex += 1;
    }

    return chunks;
  } catch (err) {
    if (file.size <= 24 * 1024 * 1024) {
      return [
        {
          partIndex: 1,
          blob: file,
          fileName: file.name,
          startSec: 0,
          endSec: 0,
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
