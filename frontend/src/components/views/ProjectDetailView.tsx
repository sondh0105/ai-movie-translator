import React, { useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Mic,
  Plus,
  Subtitles,
  Trash2,
} from 'lucide-react';
import {
  formatBytes,
  formatDuration,
  JOB_STATUS_LABELS,
} from '../../data/demoData';
import { EpisodeJob, GlossaryTerm, NavPage, Project } from '../../types/translator';

interface ProjectDetailViewProps {
  project: Project;
  episodes: EpisodeJob[];
  onBack: () => void;
  onAddGlossaryTerm: (projectId: string, term: GlossaryTerm) => void;
  onRemoveGlossaryTerm: (projectId: string, termId: string) => void;
  onOpenSubtitleEditor: (jobId: string) => void;
  onOpenVoiceover: (jobId: string) => void;
  onNavigate: (page: NavPage) => void;
}

export const ProjectDetailView: React.FC<ProjectDetailViewProps> = ({
  project,
  episodes,
  onBack,
  onAddGlossaryTerm,
  onRemoveGlossaryTerm,
  onOpenSubtitleEditor,
  onOpenVoiceover,
  onNavigate,
}) => {
  const [chinese, setChinese] = useState('');
  const [vietnamese, setVietnamese] = useState('');
  const [category, setCategory] = useState<GlossaryTerm['category']>('Nhân vật');

  const handleAddTerm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chinese.trim() || !vietnamese.trim()) return;
    onAddGlossaryTerm(project.id, {
      id: `g-${Date.now()}`,
      chinese: chinese.trim(),
      vietnamese: vietnamese.trim(),
      category,
    });
    setChinese('');
    setVietnamese('');
  };

  return (
    <div className="space-y-6">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 text-xs font-medium text-slate-400 hover:text-slate-100 transition-colors"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>Quay lại danh sách dự án</span>
      </button>

      <div className="p-5 bg-[#0D1224] border border-slate-800/80 rounded-xl flex flex-col md:flex-row gap-5">
        <div className="h-36 w-full md:w-56 shrink-0 rounded-lg overflow-hidden bg-slate-900 border border-slate-800">
          <img
            src={project.coverImageUrl}
            alt={project.title}
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
        </div>
        <div className="flex-1 flex flex-col justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-semibold text-slate-50">
              {project.title}
            </h1>
            <div className="text-xs text-slate-400 mt-1">
              {project.originalTitle} · {project.category} · Ngày tạo {project.createdAt}
            </div>
            <p className="text-sm text-slate-300 mt-3 max-w-2xl leading-relaxed">
              {project.description}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onNavigate('translate-new')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Thêm tập mới</span>
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-[#0D1224] border border-slate-800/80 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-800/80">
            <h2 className="font-display text-base font-semibold text-slate-100">
              Danh sách tập phim ({episodes.length})
            </h2>
          </div>

          {episodes.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              Chưa có tập nào trong dự án này. Nhấn &ldquo;Thêm tập mới&rdquo; để bắt đầu.
            </div>
          ) : (
            <div className="divide-y divide-slate-800/60">
              {episodes.map((ep) => (
                <div
                  key={ep.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-800/20"
                >
                  <div>
                    <div className="text-sm font-medium text-slate-100">
                      {ep.episodeTitle}
                    </div>
                    <div className="text-xs text-slate-400 mt-1 font-mono">
                      {ep.sourceType === 'douyin_url' ? 'Link Douyin' : ep.fileFormat} ·{' '}
                      {formatDuration(ep.durationSec)}
                      {ep.fileSizeBytes > 0 ? ` · ${formatBytes(ep.fileSizeBytes)}` : ''} ·{' '}
                      {JOB_STATUS_LABELS[ep.status]}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenSubtitleEditor(ep.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors"
                    >
                      <Subtitles className="h-3.5 w-3.5" />
                      <span>Phụ đề</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenVoiceover(ep.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-violet-200 bg-violet-600/20 hover:bg-violet-600/30 border border-violet-500/30 rounded-lg transition-colors"
                    >
                      <Mic className="h-3.5 w-3.5" />
                      <span>Thuyết minh</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-[#0D1224] border border-slate-800/80 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-violet-400" />
            <h2 className="font-display text-base font-semibold text-slate-100">
              Từ điển tên riêng & Thuật ngữ phim
            </h2>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            AI sẽ bám sát bảng quy ước này để giữ đồng nhất tên nhân vật, danh xưng và địa danh xuyên suốt tất cả các tập.
          </p>

          <form onSubmit={handleAddTerm} className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={chinese}
                onChange={(e) => setChinese(e.target.value)}
                placeholder="Từ tiếng Trung (萧炎)"
                className="px-3 py-2 text-xs bg-[#070913] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              />
              <input
                type="text"
                value={vietnamese}
                onChange={(e) => setVietnamese(e.target.value)}
                placeholder="Dịch chuẩn (Tiêu Viêm)"
                className="px-3 py-2 text-xs bg-[#070913] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>
            <div className="flex gap-2">
              <select
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as GlossaryTerm['category'])
                }
                className="flex-1 px-3 py-2 text-xs bg-[#070913] border border-slate-800 rounded-lg text-slate-200"
              >
                <option value="Nhân vật">Nhân vật</option>
                <option value="Danh xưng">Danh xưng</option>
                <option value="Thuật ngữ">Thuật ngữ</option>
                <option value="Địa danh">Địa danh</option>
              </select>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap"
              >
                Thêm từ điển
              </button>
            </div>
          </form>

          <div className="divide-y divide-slate-800/70 max-h-72 overflow-y-auto">
            {project.glossary.map((term) => (
              <div
                key={term.id}
                className="py-2.5 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-medium text-slate-100">{term.chinese}</span>
                  <span className="mx-1.5 text-slate-500">→</span>
                  <span className="text-blue-300 font-medium">{term.vietnamese}</span>
                  <span className="ml-2 text-slate-500">· {term.category}</span>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveGlossaryTerm(project.id, term.id)}
                  aria-label="Xóa thuật ngữ"
                  className="p-1 text-slate-500 hover:text-rose-400 rounded"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
