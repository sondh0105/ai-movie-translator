import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  FileVideo,
  Info,
  Play,
  UploadCloud,
} from 'lucide-react';
import {
  DEFAULT_VOICEOVER_CONFIG,
  formatBytes,
  formatDuration,
  JOB_PIPELINE_STEPS,
  JOB_STATUS_LABELS,
  SUBTITLE_PRESETS,
} from '../../data/demoData';
import { isSupabaseConfigured } from '../../lib/supabase';
import {
  isBackendConfigured,
  markUploadComplete,
  requestPresignedUpload,
  uploadFileDirectToStorage,
} from '../../services/backendApi';
import { dbCreateProject } from '../../services/supabaseDb';
import {
  EpisodeJob,
  ExportAspect,
  FilmFormat,
  OutputMode,
  Project,
} from '../../types/translator';

interface NewTranslationViewProps {
  projects: Project[];
  ownerId: string;
  onCreateJob: (job: EpisodeJob, newProjectTitle?: string, newFormat?: FilmFormat) => void;
  onProjectCreated?: (project: Project) => void;
  onOpenSubtitleEditor: (jobId: string) => void;
}

export const NewTranslationView: React.FC<NewTranslationViewProps> = ({
  projects,
  ownerId,
  onCreateJob,
  onProjectCreated,
  onOpenSubtitleEditor,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [videoObjectUrl, setVideoObjectUrl] = useState<string | null>(null);
  const [detectedDuration, setDetectedDuration] = useState<number>(0);
  const [detectedWidth, setDetectedWidth] = useState<number>(0);
  const [detectedHeight, setDetectedHeight] = useState<number>(0);
  const [detectedAspect, setDetectedAspect] = useState<FilmFormat>('9:16');

  const [projectMode, setProjectMode] = useState<'existing' | 'new'>(
    projects.length > 0 ? 'existing' : 'new'
  );
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    projects[0]?.id ?? ''
  );
  const [newProjectTitle, setNewProjectTitle] = useState('');
  const [episodeTitle, setEpisodeTitle] = useState('');
  const [outputMode, setOutputMode] = useState<OutputMode>('both');
  const [exportAspect, setExportAspect] = useState<ExportAspect>('original');
  const [verticalFillMode, setVerticalFillMode] = useState<'crop' | 'blur'>('blur');
  const [exportQuality, setExportQuality] = useState<'720p' | '1080p'>('1080p');
  const [rightsConfirmed, setRightsConfirmed] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [isSimulating, setIsSimulating] = useState(false);
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [simStepIndex, setSimStepIndex] = useState<number>(0);
  const [createdJobId, setCreatedJobId] = useState<string | null>(null);

  const handleFileChange = (file: File | undefined) => {
    setError(null);
    if (!file) return;

    const ext = file.name.split('.').pop()?.toUpperCase();
    if (!ext || !['MP4', 'MOV', 'MKV'].includes(ext)) {
      setError('Chỉ hỗ trợ định dạng video MP4, MOV hoặc MKV.');
      return;
    }

    if (file.size > 524_288_000) {
      setError('Dung lượng video tối đa là 500 MB mỗi lần tải lên.');
      return;
    }

    if (videoObjectUrl) {
      URL.revokeObjectURL(videoObjectUrl);
    }

    const url = URL.createObjectURL(file);
    setSelectedFile(file);
    setVideoObjectUrl(url);

    if (!episodeTitle.trim()) {
      setEpisodeTitle(file.name.replace(/\.[^/.]+$/, ''));
    }

    const probeVideo = document.createElement('video');
    probeVideo.preload = 'metadata';
    probeVideo.src = url;
    probeVideo.onloadedmetadata = () => {
      const w = probeVideo.videoWidth || 1080;
      const h = probeVideo.videoHeight || 1920;
      setDetectedDuration(Math.round(probeVideo.duration || 60));
      setDetectedWidth(w);
      setDetectedHeight(h);
      setDetectedAspect(h >= w ? '9:16' : '16:9');
    };
  };

  const handleStartPipeline = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!episodeTitle.trim()) {
      setError('Vui lòng nhập tên tập phim.');
      return;
    }
    if (projectMode === 'new' && !newProjectTitle.trim()) {
      setError('Vui lòng nhập tên bộ phim mới.');
      return;
    }
    if (projectMode === 'existing' && !selectedProjectId) {
      setError('Vui lòng chọn hoặc tạo một bộ phim trước.');
      return;
    }
    if (!rightsConfirmed) {
      setError('Bạn cần xác nhận có quyền sử dụng, dịch và phân phối video này.');
      return;
    }

    const extRaw = selectedFile?.name.split('.').pop()?.toUpperCase();
    const fileFormat: 'MP4' | 'MOV' | 'MKV' =
      extRaw === 'MOV' || extRaw === 'MKV' ? extRaw : 'MP4';

    const targetProject = projects.find((p) => p.id === selectedProjectId);
    const chosenFormat: FilmFormat =
      projectMode === 'new'
        ? detectedAspect
        : targetProject?.format ?? detectedAspect;

    const chosenStyle =
      chosenFormat === '9:16' ? SUBTITLE_PRESETS[2].style : SUBTITLE_PRESETS[0].style;

    // Real upload flow via Cloudflare Worker + Backblaze B2 when configured
    if (isBackendConfigured && isSupabaseConfigured) {
      if (!selectedFile) {
        setError('Vui lòng chọn file video MP4, MOV hoặc MKV từ máy tính để tải lên.');
        return;
      }

      try {
        setIsSimulating(true);
        setUploadPercent(0);
        setSimStepIndex(1);

        let realProjectId = selectedProjectId;
        if (projectMode === 'new') {
          const createdProj = await dbCreateProject(
            ownerId,
            newProjectTitle.trim(),
            '',
            chosenFormat,
            'Dự án tạo từ trình tải video.'
          );
          if (!createdProj) {
            throw new Error('Không tạo được dự án phim mới trên Supabase.');
          }
          realProjectId = createdProj.id;
          onProjectCreated?.(createdProj);
        }

        const { jobId, uploadUrl } = await requestPresignedUpload({
          projectId: realProjectId,
          episodeTitle: episodeTitle.trim(),
          fileName: selectedFile.name,
          fileFormat,
          fileSizeBytes: selectedFile.size,
          durationSec: detectedDuration || 60,
          sourceAspect: chosenFormat,
          exportAspect,
          verticalFillMode,
          exportQuality,
          outputMode,
          subtitleStyle: chosenStyle,
          voiceoverConfig: DEFAULT_VOICEOVER_CONFIG,
        });

        await uploadFileDirectToStorage(uploadUrl, selectedFile, (pct) => {
          setUploadPercent(pct);
        });

        await markUploadComplete(jobId);

        const realJob: EpisodeJob = {
          id: jobId,
          projectId: realProjectId,
          ownerId,
          episodeTitle: episodeTitle.trim(),
          fileName: selectedFile.name,
          fileFormat,
          fileSizeBytes: selectedFile.size,
          durationSec: detectedDuration || 60,
          sourceAspect: chosenFormat,
          exportAspect,
          verticalFillMode,
          exportQuality,
          outputMode,
          status: 'Pending',
          progressPercent: 10,
          createdAt: 'Vừa xong',
          updatedAt: 'Vừa xong',
          previewImageUrl:
            chosenFormat === '16:9'
              ? '/src/assets/images/wuxia_series_poster_1797249165173.jpg'
              : '/src/assets/images/drama_vertical_preview_1797249166059.jpg',
          localVideoUrl: videoObjectUrl ?? undefined,
          subtitleStyle: chosenStyle,
          voiceoverConfig: DEFAULT_VOICEOVER_CONFIG,
          cues: [],
        };

        onCreateJob(realJob);
        setCreatedJobId(jobId);
        setSimStepIndex(0);
        setIsSimulating(false);
      } catch (err) {
        setIsSimulating(false);
        setUploadPercent(null);
        setError(err instanceof Error ? err.message : 'Lỗi khi tải video lên.');
      }
      return;
    }

    // Demo fallback flow
    const newJobId = `job-${Date.now()}`;
    const newJob: EpisodeJob = {
      id: newJobId,
      projectId: projectMode === 'existing' ? selectedProjectId : `proj-${Date.now()}`,
      ownerId,
      episodeTitle: episodeTitle.trim(),
      fileName: selectedFile?.name ?? `${episodeTitle.trim().toLowerCase().replace(/\s+/g, '_')}.mp4`,
      fileFormat,
      fileSizeBytes: selectedFile?.size ?? 42_500_000,
      durationSec: detectedDuration || 95,
      sourceAspect: chosenFormat,
      exportAspect,
      verticalFillMode,
      exportQuality,
      outputMode,
      status: 'Pending',
      progressPercent: 8,
      createdAt: 'Vừa xong',
      updatedAt: 'Vừa xong',
      previewImageUrl:
        chosenFormat === '16:9'
          ? '/src/assets/images/wuxia_series_poster_1797249165173.jpg'
          : '/src/assets/images/drama_vertical_preview_1797249166059.jpg',
      localVideoUrl: videoObjectUrl ?? undefined,
      subtitleStyle: chosenStyle,
      voiceoverConfig: DEFAULT_VOICEOVER_CONFIG,
      cues: [
        {
          id: `cue-${Date.now()}-1`,
          index: 1,
          startSec: 0.5,
          endSec: 4.5,
          chineseText: '今天无论如何，我都要把话说清楚。',
          vietnameseText: 'Hôm nay dù thế nào đi nữa, tôi cũng phải nói cho rõ ràng.',
          speaker: 'male',
          characterName: 'Nam chính',
        },
        {
          id: `cue-${Date.now()}-2`,
          index: 2,
          startSec: 4.9,
          endSec: 9.2,
          chineseText: '你以为事情真的像你说的那么简单吗？',
          vietnameseText: 'Anh nghĩ mọi chuyện thật sự đơn giản như lời anh nói sao?',
          speaker: 'female',
          characterName: 'Nữ chính',
        },
        {
          id: `cue-${Date.now()}-3`,
          index: 3,
          startSec: 9.6,
          endSec: 14.0,
          chineseText: '给我一点时间，我会证明给你看。',
          vietnameseText: 'Cho anh thêm chút thời gian, anh sẽ chứng minh cho em thấy.',
          speaker: 'male',
          characterName: 'Nam chính',
        },
      ],
    };

    onCreateJob(
      newJob,
      projectMode === 'new' ? newProjectTitle.trim() : undefined,
      chosenFormat
    );

    setIsSimulating(true);
    setSimStepIndex(0);
    setCreatedJobId(newJobId);

    let step = 0;
    const timer = window.setInterval(() => {
      step += 1;
      if (step >= JOB_PIPELINE_STEPS.length - 1) {
        setSimStepIndex(JOB_PIPELINE_STEPS.length - 1);
        setIsSimulating(false);
        window.clearInterval(timer);
      } else {
        setSimStepIndex(step);
      }
    }, 650);
  };

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-slate-50">
          Dịch video mới
        </h1>
        <p className="text-sm text-slate-400 mt-1">
          Tải video tiếng Trung từ máy tính để đọc thông số thực tế và tạo tác vụ Vietsub / Thuyết minh tiếng Việt.
        </p>
      </div>

      <div className="flex items-start gap-3 p-4 rounded-xl bg-blue-950/30 border border-blue-800/50 text-xs text-blue-200">
        <Info className="h-4 w-4 text-blue-400 shrink-0 mt-0.5" />
        <div>
          {isBackendConfigured ? (
            <span>
              <strong>Đã kết nối Backend Upload thật:</strong> Video sẽ được tải trực tiếp lên kho lưu trữ Backblaze B2 riêng tư qua link ký bảo mật từ Cloudflare Worker và đưa vào hàng đợi xử lý.
            </span>
          ) : (
            <span>
              <strong>Chế độ Demo giao diện:</strong> Trình duyệt đọc dung lượng, thời lượng, tỷ lệ khung hình thật của file bạn chọn. Để tải file lên kho lưu trữ Backblaze B2 thật, hãy hoàn tất Bước 4.2 gắn biến <code>VITE_API_BASE_URL</code>.
            </span>
          )}
        </div>
      </div>

      <form onSubmit={handleStartPipeline} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 space-y-5">
          <div className="p-5 bg-[#0D1224] border border-slate-800/80 rounded-xl space-y-4">
            <h2 className="font-display text-base font-semibold text-slate-100">
              1. Chọn tệp video nguồn (MP4, MOV, MKV — tối đa 500 MB)
            </h2>

            <input
              ref={fileInputRef}
              type="file"
              accept="video/mp4,video/quicktime,video/x-matroska,.mp4,.mov,.mkv"
              className="hidden"
              onChange={(e) => handleFileChange(e.target.files?.[0])}
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handleFileChange(e.dataTransfer.files?.[0]);
              }}
              className="w-full p-6 border border-dashed border-slate-700 hover:border-blue-500/70 bg-[#070913] rounded-xl flex flex-col items-center justify-center gap-2 text-center transition-colors"
            >
              <UploadCloud className="h-8 w-8 text-blue-400" />
              <div className="text-sm font-medium text-slate-200">
                {selectedFile ? selectedFile.name : 'Nhấn để chọn video hoặc kéo thả vào đây'}
              </div>
              <div className="text-xs text-slate-500">
                Hỗ trợ phim ngắn Douyin 9:16 và phim bộ 16:9 · Định dạng MP4, MOV, MKV
              </div>
            </button>

            {selectedFile && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300 pt-1 font-mono">
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  <FileVideo className="h-3.5 w-3.5" />
                  Đã đọc metadata thực
                </span>
                <span>Dung lượng: {formatBytes(selectedFile.size)}</span>
                <span>Thời lượng: {formatDuration(detectedDuration)}</span>
                <span>
                  Kích thước: {detectedWidth}×{detectedHeight} ({detectedAspect})
                </span>
              </div>
            )}

            {uploadPercent !== null && (
              <div className="space-y-1.5 pt-1">
                <div className="flex justify-between text-xs font-mono">
                  <span className="text-blue-300">Đang tải lên Backblaze B2...</span>
                  <span className="text-slate-200">{uploadPercent}%</span>
                </div>
                <div className="h-2 w-full bg-[#070913] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-blue-600 to-violet-500 transition-all"
                    style={{ width: `${uploadPercent}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="p-5 bg-[#0D1224] border border-slate-800/80 rounded-xl space-y-4">
            <h2 className="font-display text-base font-semibold text-slate-100">
              2. Thông tin phim & Ngôn ngữ
            </h2>

            <div className="flex gap-2 p-1 bg-[#070913] border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setProjectMode('existing')}
                className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors ${
                  projectMode === 'existing'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Thêm vào phim có sẵn
              </button>
              <button
                type="button"
                onClick={() => setProjectMode('new')}
                className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors ${
                  projectMode === 'new'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Tạo bộ phim mới
              </button>
            </div>

            {projectMode === 'existing' ? (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Chọn bộ phim
                </label>
                <select
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                >
                  {projects.length === 0 && (
                    <option value="">Chưa có phim — hãy chọn &ldquo;Tạo bộ phim mới&rdquo;</option>
                  )}
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} ({p.format})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Tên bộ phim mới
                </label>
                <input
                  type="text"
                  value={newProjectTitle}
                  onChange={(e) => setNewProjectTitle(e.target.value)}
                  placeholder="Ví dụ: Hoa Rơi Đêm Trường An"
                  className="w-full px-3 py-2.5 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Tên tập phim
              </label>
              <input
                type="text"
                value={episodeTitle}
                onChange={(e) => setEpisodeTitle(e.target.value)}
                placeholder="Ví dụ: Tập 01 — Lời hẹn dưới mưa"
                className="w-full px-3 py-2.5 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Ngôn ngữ gốc
                </label>
                <input
                  type="text"
                  readOnly
                  value="Tiếng Trung (Phổ thông)"
                  className="w-full px-3 py-2.5 text-sm bg-[#070913]/60 border border-slate-800 rounded-lg text-slate-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Ngôn ngữ đầu ra
                </label>
                <input
                  type="text"
                  readOnly
                  value="Tiếng Việt"
                  className="w-full px-3 py-2.5 text-sm bg-[#070913]/60 border border-slate-800 rounded-lg text-slate-400"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 space-y-5">
          <div className="p-5 bg-[#0D1224] border border-slate-800/80 rounded-xl space-y-4">
            <h2 className="font-display text-base font-semibold text-slate-100">
              3. Chế độ xử lý & Khung hình xuất
            </h2>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-2">
                Chế độ đầu ra
              </label>
              <div className="space-y-2">
                {(
                  [
                    { id: 'vietsub', title: 'Chỉ xuất Vietsub', desc: 'Tạo file SRT/ASS và gắn phụ đề vào MP4' },
                    { id: 'voiceover', title: 'Chỉ thuyết minh tiếng Việt', desc: 'Đọc giọng Nam/Nữ, tự giảm tiếng thoại gốc' },
                    { id: 'both', title: 'Cả Vietsub và Thuyết minh', desc: 'Đầy đủ phụ đề + lồng tiếng tiếng Việt' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setOutputMode(mode.id)}
                    className={`w-full text-left p-3 rounded-lg border transition-colors ${
                      outputMode === mode.id
                        ? 'bg-blue-600/15 border-blue-500/60 text-slate-100'
                        : 'bg-[#070913] border-slate-800 text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    <div className="text-xs font-semibold">{mode.title}</div>
                    <div className="text-xs text-slate-400 mt-0.5">{mode.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Tỷ lệ khung hình xuất
                </label>
                <select
                  value={exportAspect}
                  onChange={(e) => setExportAspect(e.target.value as ExportAspect)}
                  className="w-full px-3 py-2 text-xs bg-[#070913] border border-slate-800 rounded-lg text-slate-100"
                >
                  <option value="original">Giữ nguyên tỷ lệ gốc</option>
                  <option value="9:16">9:16 (TikTok / Shorts)</option>
                  <option value="16:9">16:9 (Phim bộ ngang)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Chất lượng MP4
                </label>
                <select
                  value={exportQuality}
                  onChange={(e) => setExportQuality(e.target.value as '720p' | '1080p')}
                  className="w-full px-3 py-2 text-xs bg-[#070913] border border-slate-800 rounded-lg text-slate-100"
                >
                  <option value="720p">720p HD (Tiết kiệm Worker)</option>
                  <option value="1080p">1080p Full HD</option>
                </select>
              </div>
            </div>

            {(exportAspect === '9:16' || detectedAspect === '9:16') && (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Xử lý khung hình dọc 9:16 (Không làm méo hình)
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setVerticalFillMode('blur')}
                    className={`py-2 px-3 text-xs rounded-lg border transition-colors ${
                      verticalFillMode === 'blur'
                        ? 'bg-violet-600/20 border-violet-500 text-violet-200'
                        : 'bg-[#070913] border-slate-800 text-slate-400'
                    }`}
                  >
                    Thêm nền mờ 2 đầu
                  </button>
                  <button
                    type="button"
                    onClick={() => setVerticalFillMode('crop')}
                    className={`py-2 px-3 text-xs rounded-lg border transition-colors ${
                      verticalFillMode === 'crop'
                        ? 'bg-violet-600/20 border-violet-500 text-violet-200'
                        : 'bg-[#070913] border-slate-800 text-slate-400'
                    }`}
                  >
                    Crop trung tâm
                  </button>
                </div>
              </div>
            )}

            <label className="flex items-start gap-2.5 pt-2 cursor-pointer">
              <input
                type="checkbox"
                checked={rightsConfirmed}
                onChange={(e) => setRightsConfirmed(e.target.checked)}
                className="mt-0.5 rounded border-slate-700 bg-[#070913] text-blue-600 focus:ring-blue-500"
              />
              <span className="text-xs text-slate-300 leading-relaxed">
                Tôi xác nhận mình có quyền hợp pháp để sử dụng, dịch thuật và phân phối video này.
              </span>
            </label>

            {error && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={isSimulating}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors"
            >
              <Play className="h-4 w-4" />
              <span>
                {isSimulating
                  ? isBackendConfigured
                    ? 'Đang tải video lên kho lưu trữ...'
                    : 'Đang chạy mô phỏng hàng đợi...'
                  : isBackendConfigured
                  ? 'Tải lên & Đưa vào hàng đợi'
                  : 'Bắt đầu dịch phim (Demo)'}
              </span>
            </button>
          </div>

          {(isSimulating || createdJobId) && (
            <div className="p-5 bg-[#0D1224] border border-slate-800/80 rounded-xl space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">
                  {isBackendConfigured
                    ? 'Trạng thái hàng đợi trên Supabase'
                    : 'Tiến độ hàng đợi tác vụ (Demo)'}
                </span>
                <span className="font-mono text-xs text-blue-400">
                  {isBackendConfigured
                    ? uploadPercent === 100
                      ? 'Đã vào hàng đợi (Pending)'
                      : `${uploadPercent ?? 0}%`
                    : `${Math.round(((simStepIndex + 1) / JOB_PIPELINE_STEPS.length) * 100)}%`}
                </span>
              </div>

              {!isBackendConfigured && (
                <div className="space-y-1.5">
                  {JOB_PIPELINE_STEPS.map((step, idx) => {
                    const done = idx <= simStepIndex;
                    return (
                      <div
                        key={step}
                        className={`flex items-center justify-between text-xs py-1 ${
                          done ? 'text-slate-100' : 'text-slate-500'
                        }`}
                      >
                        <span>{JOB_STATUS_LABELS[step]}</span>
                        <span className="font-mono">{done ? 'Xong' : 'Chờ'}</span>
                      </div>
                    );
                  })}
                </div>
              )}

              {!isSimulating && createdJobId && (
                <button
                  type="button"
                  onClick={() => onOpenSubtitleEditor(createdJobId)}
                  className="w-full mt-2 inline-flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium text-emerald-200 bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 rounded-lg transition-colors"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Mở tập vừa tạo trong Trình chỉnh sửa phụ đề</span>
                </button>
              )}
            </div>
          )}
        </div>
      </form>
    </div>
  );
};
