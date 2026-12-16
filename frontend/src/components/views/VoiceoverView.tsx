import React, { useState } from 'react';
import { Film, Info, Mic, Play, Sliders, Volume2 } from 'lucide-react';
import { VIETNAMESE_VOICES } from '../../data/demoData';
import { isBackendConfigured, requestRenderJob } from '../../services/backendApi';
import {
  EpisodeJob,
  SpeakerRole,
  SubtitleCue,
  VoiceoverMixConfig,
} from '../../types/translator';

interface VoiceoverViewProps {
  jobs: EpisodeJob[];
  selectedJobId: string;
  onSelectJob: (jobId: string) => void;
  onUpdateCues: (jobId: string, cues: SubtitleCue[]) => void;
  onUpdateVoiceConfig: (jobId: string, config: VoiceoverMixConfig) => void;
  onJobStatusChanged?: (jobId: string, status: EpisodeJob['status']) => void;
}

const ROLE_LABELS: Record<SpeakerRole, string> = {
  male: 'Nhân vật Nam',
  female: 'Nhân vật Nữ',
  narrator: 'Người dẫn chuyện',
};

export const VoiceoverView: React.FC<VoiceoverViewProps> = ({
  jobs,
  selectedJobId,
  onSelectJob,
  onUpdateCues,
  onUpdateVoiceConfig,
  onJobStatusChanged,
}) => {
  const job = jobs.find((j) => j.id === selectedJobId) ?? jobs[0];
  const [speechNote, setSpeechNote] = useState<string | null>(null);
  const [renderBusy, setRenderBusy] = useState(false);

  if (!job) {
    return (
      <div className="p-10 text-center bg-[#0D1224] border border-slate-800 rounded-xl text-sm text-slate-400">
        Chưa có tập phim nào để cấu hình thuyết minh.
      </div>
    );
  }

  const config = job.voiceoverConfig;

  const handleAssignSpeaker = (cueId: string, speaker: SpeakerRole) => {
    const next = job.cues.map((c) => (c.id === cueId ? { ...c, speaker } : c));
    onUpdateCues(job.id, next);
  };

  const handleCharacterName = (cueId: string, characterName: string) => {
    const next = job.cues.map((c) =>
      c.id === cueId ? { ...c, characterName } : c
    );
    onUpdateCues(job.id, next);
  };

  const previewSpeak = (cue: SubtitleCue) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setSpeechNote('Trình duyệt hiện tại không hỗ trợ đọc thử Web Speech API.');
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(cue.vietnameseText);
    utterance.lang = 'vi-VN';
    utterance.rate = config.speechRate;
    utterance.volume = config.voiceVolume / 100;
    utterance.pitch = cue.speaker === 'female' ? 1.15 : cue.speaker === 'male' ? 0.9 : 1.0;

    const voices = window.speechSynthesis.getVoices();
    const viVoice = voices.find((v) => v.lang.toLowerCase().includes('vi'));
    if (viVoice) {
      utterance.voice = viVoice;
      setSpeechNote(
        `Đang phát thử câu #${cue.index} (${ROLE_LABELS[cue.speaker]}) bằng giọng trình duyệt: ${viVoice.name}. Trên server sẽ dùng giọng Edge-TTS chất lượng cao.`
      );
    } else {
      setSpeechNote(
        `Đã gọi trình đọc thử cho câu #${cue.index} (${ROLE_LABELS[cue.speaker]}). Lưu ý: Máy quán net có thể chưa cài sẵn gói giọng Việt Windows; khi xuất thật ở Giai đoạn 8 sẽ dùng Edge-TTS (${config.maleVoiceId} / ${config.femaleVoiceId}) trên server.`
      );
    }
    window.speechSynthesis.speak(utterance);
  };

  const handleTriggerCloudVoiceover = async () => {
    setRenderBusy(true);
    setSpeechNote(null);
    try {
      const res = await requestRenderJob(job.id);
      onJobStatusChanged?.(job.id, 'Rendering');
      setSpeechNote(res.message);
    } catch (err) {
      setSpeechNote(
        err instanceof Error
          ? err.message
          : 'Không thể gửi lệnh lồng tiếng Edge-TTS tới Cloud Worker.'
      );
    } finally {
      setRenderBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-50">
            Quản lý thuyết minh tiếng Việt
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Phân vai người nói, chọn giọng Edge-TTS Nam/Nữ/Dẫn chuyện và cân bằng âm thanh nền.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={job.id}
            onChange={(e) => onSelectJob(e.target.value)}
            className="px-3 py-2 text-xs bg-[#0D1224] border border-slate-800 rounded-lg text-slate-100 max-w-xs"
          >
            {jobs.map((item) => (
              <option key={item.id} value={item.id}>
                {item.episodeTitle}
              </option>
            ))}
          </select>

          {isBackendConfigured && (
            <button
              type="button"
              disabled={renderBusy}
              onClick={handleTriggerCloudVoiceover}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-violet-600 hover:bg-violet-500 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              <Film className="h-3.5 w-3.5" />
              <span>
                {renderBusy
                  ? 'Đang gửi lệnh lồng tiếng...'
                  : 'Xuất MP4 Thuyết minh (Edge-TTS)'}
              </span>
            </button>
          )}
        </div>
      </div>

      <div className="flex items-start gap-3 p-4 rounded-xl bg-violet-950/25 border border-violet-700/40 text-xs text-violet-200">
        <Info className="h-4 w-4 text-violet-400 shrink-0 mt-0.5" />
        <div>
          <strong>Lưu ý kỹ thuật về phân biệt người nói:</strong> Whisper chỉ nhận diện lời thoại tiếng Trung chứ không tự biết chắc giới tính nhân vật. Vì vậy hệ thống tách riêng bước chỉnh sửa vai nói (Nam / Nữ / Dẫn chuyện) tại đây để bạn kiểm soát chính xác giọng đọc trước khi trộn âm thanh.
        </div>
      </div>

      {speechNote && (
        <div className="p-3.5 rounded-xl bg-blue-950/35 border border-blue-700/50 text-xs text-blue-200">
          {speechNote}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 bg-[#0D1224] border border-slate-800/80 rounded-xl p-5 space-y-5">
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-blue-400" />
            <h2 className="font-display text-base font-semibold text-slate-100">
              Cấu hình giọng đọc & Trộn âm thanh
            </h2>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Giọng Nhân vật Nam
              </label>
              <select
                value={config.maleVoiceId}
                onChange={(e) =>
                  onUpdateVoiceConfig(job.id, { ...config, maleVoiceId: e.target.value })
                }
                className="w-full px-3 py-2 text-xs bg-[#070913] border border-slate-800 rounded-lg text-slate-100"
              >
                {VIETNAMESE_VOICES.filter((v) => v.role === 'male').map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.accent})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Giọng Nhân vật Nữ
              </label>
              <select
                value={config.femaleVoiceId}
                onChange={(e) =>
                  onUpdateVoiceConfig(job.id, { ...config, femaleVoiceId: e.target.value })
                }
                className="w-full px-3 py-2 text-xs bg-[#070913] border border-slate-800 rounded-lg text-slate-100"
              >
                {VIETNAMESE_VOICES.filter((v) => v.role === 'female').map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.accent})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Giọng Người dẫn chuyện
              </label>
              <select
                value={config.narratorVoiceId}
                onChange={(e) =>
                  onUpdateVoiceConfig(job.id, {
                    ...config,
                    narratorVoiceId: e.target.value,
                  })
                }
                className="w-full px-3 py-2 text-xs bg-[#070913] border border-slate-800 rounded-lg text-slate-100"
              >
                {VIETNAMESE_VOICES.filter((v) => v.role === 'narrator').map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.accent})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-800/80 space-y-4">
            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-slate-300">Tốc độ đọc thuyết minh</span>
                <span className="font-mono text-blue-300">{config.speechRate.toFixed(2)}x</span>
              </div>
              <input
                type="range"
                min={0.8}
                max={1.4}
                step={0.05}
                value={config.speechRate}
                onChange={(e) =>
                  onUpdateVoiceConfig(job.id, {
                    ...config,
                    speechRate: Number(e.target.value),
                  })
                }
                className="w-full accent-blue-500"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-slate-300">Âm lượng giọng tiếng Việt</span>
                <span className="font-mono text-blue-300">{config.voiceVolume}%</span>
              </div>
              <input
                type="range"
                min={20}
                max={100}
                value={config.voiceVolume}
                onChange={(e) =>
                  onUpdateVoiceConfig(job.id, {
                    ...config,
                    voiceVolume: Number(e.target.value),
                  })
                }
                className="w-full accent-blue-500"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-slate-300">Âm lượng tiếng thoại gốc khi lồng tiếng</span>
                <span className="font-mono text-violet-300">
                  {config.originalDialogueVolume}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={config.originalDialogueVolume}
                onChange={(e) =>
                  onUpdateVoiceConfig(job.id, {
                    ...config,
                    originalDialogueVolume: Number(e.target.value),
                  })
                }
                className="w-full accent-violet-500"
              />
            </div>

            <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer pt-1">
              <span>Giữ nhạc nền & hiệu ứng âm thanh gốc</span>
              <input
                type="checkbox"
                checked={config.keepBackgroundMusic}
                onChange={(e) =>
                  onUpdateVoiceConfig(job.id, {
                    ...config,
                    keepBackgroundMusic: e.target.checked,
                  })
                }
                className="rounded border-slate-700 bg-[#070913] text-blue-600"
              />
            </label>

            <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
              <span>Tự động căn khớp thời gian đọc theo câu thoại</span>
              <input
                type="checkbox"
                checked={config.autoTimeAlign}
                onChange={(e) =>
                  onUpdateVoiceConfig(job.id, {
                    ...config,
                    autoTimeAlign: e.target.checked,
                  })
                }
                className="rounded border-slate-700 bg-[#070913] text-blue-600"
              />
            </label>
          </div>
        </div>

        <div className="lg:col-span-7 bg-[#0D1224] border border-slate-800/80 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-800/80 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Mic className="h-4 w-4 text-violet-400" />
              <h2 className="font-display text-base font-semibold text-slate-100">
                Phân vai người nói từng câu ({job.cues.length} câu)
              </h2>
            </div>
            <span className="text-xs text-slate-400 inline-flex items-center gap-1">
              <Volume2 className="h-3.5 w-3.5" />
              Nghe thử trực tiếp
            </span>
          </div>

          <div className="divide-y divide-slate-800/70 max-h-[580px] overflow-y-auto">
            {job.cues.map((cue, idx) => (
              <div key={cue.id} className="p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-mono text-xs text-slate-400">
                    #{idx + 1} · {cue.startSec.toFixed(1)}s – {cue.endSec.toFixed(1)}s
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={cue.characterName}
                      onChange={(e) => handleCharacterName(cue.id, e.target.value)}
                      placeholder="Tên nhân vật"
                      className="w-32 px-2.5 py-1 text-xs bg-[#070913] border border-slate-800 rounded-md text-slate-200"
                    />

                    <div className="flex items-center gap-1 p-0.5 bg-[#070913] border border-slate-800 rounded-md">
                      {(['male', 'female', 'narrator'] as const).map((role) => (
                        <button
                          key={role}
                          type="button"
                          onClick={() => handleAssignSpeaker(cue.id, role)}
                          className={`px-2 py-1 text-xs rounded transition-colors ${
                            cue.speaker === role
                              ? 'bg-violet-600 text-white'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {role === 'male'
                            ? 'Nam'
                            : role === 'female'
                            ? 'Nữ'
                            : 'Dẫn'}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => previewSpeak(cue)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-300 bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/30 rounded-md"
                    >
                      <Play className="h-3 w-3" />
                      <span>Nghe thử</span>
                    </button>
                  </div>
                </div>

                <p className="text-sm text-slate-100 leading-relaxed">
                  {cue.vietnameseText}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
