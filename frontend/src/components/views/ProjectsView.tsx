import React, { useState } from 'react';
import { BookOpen, Film, Plus, Search } from 'lucide-react';
import { EpisodeJob, FilmFormat, Project } from '../../types/translator';

interface ProjectsViewProps {
  projects: Project[];
  jobs: EpisodeJob[];
  onOpenProject: (projectId: string) => void;
  onCreateProject: (title: string, originalTitle: string, format: FilmFormat, description: string) => void;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  jobs,
  onOpenProject,
  onCreateProject,
}) => {
  const [formatFilter, setFormatFilter] = useState<'all' | FilmFormat>('all');
  const [query, setQuery] = useState('');
  const [showCreate, setShowCreate] = useState(false);

  const [title, setTitle] = useState('');
  const [originalTitle, setOriginalTitle] = useState('');
  const [format, setFormat] = useState<FilmFormat>('9:16');
  const [description, setDescription] = useState('');

  const filtered = projects.filter((p) => {
    const matchFormat = formatFilter === 'all' || p.format === formatFilter;
    const matchQuery =
      p.title.toLowerCase().includes(query.toLowerCase()) ||
      p.originalTitle.toLowerCase().includes(query.toLowerCase());
    return matchFormat && matchQuery;
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onCreateProject(title.trim(), originalTitle.trim(), format, description.trim());
    setTitle('');
    setOriginalTitle('');
    setDescription('');
    setShowCreate(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-50">
            Danh sách dự án phim
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Quản lý tập phim và từ điển tên riêng riêng biệt cho từng bộ phim Trung Quốc.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          <span>Tạo dự án phim</span>
        </button>
      </div>

      {showCreate && (
        <form
          onSubmit={handleSubmit}
          className="p-5 bg-[#0D1224] border border-slate-800 rounded-xl space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-slate-100">
            Thêm bộ phim mới
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Tên tiếng Việt (ví dụ: Bạch Nguyệt Phạn Tinh)"
              className="px-3 py-2 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              required
            />
            <input
              type="text"
              value={originalTitle}
              onChange={(e) => setOriginalTitle(e.target.value)}
              placeholder="Tên tiếng Trung (tùy chọn)"
              className="px-3 py-2 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
            />
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as FilmFormat)}
              className="px-3 py-2 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100"
            >
              <option value="9:16">Phim ngắn Douyin (9:16)</option>
              <option value="16:9">Phim bộ Trung Quốc (16:9)</option>
            </select>
          </div>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Ghi chú thể loại, bối cảnh hoặc giọng dịch mong muốn..."
            className="w-full px-3 py-2 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-4 py-2 text-xs font-medium text-slate-300 bg-slate-800 rounded-lg"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg"
            >
              Lưu dự án
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#0D1224] border border-slate-800 rounded-lg w-fit">
          {(
            [
              { id: 'all', label: 'Tất cả' },
              { id: '9:16', label: 'Phim ngắn 9:16' },
              { id: '16:9', label: 'Phim bộ 16:9' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFormatFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                formatFilter === tab.id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm tên phim tiếng Việt hoặc tiếng Trung..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-[#0D1224] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="p-10 text-center bg-[#0D1224] border border-slate-800 rounded-xl">
          <Film className="h-8 w-8 text-slate-500 mx-auto mb-2" />
          <div className="text-sm font-medium text-slate-200">
            Không có dự án phù hợp
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Thử đổi bộ lọc hoặc tạo một dự án phim mới.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filtered.map((project) => {
            const episodeCount = jobs.filter((j) => j.projectId === project.id).length;
            return (
              <button
                key={project.id}
                type="button"
                onClick={() => onOpenProject(project.id)}
                className="group text-left bg-[#0D1224] border border-slate-800/80 hover:border-blue-500/50 rounded-xl overflow-hidden transition-colors flex flex-col"
              >
                <div className="relative h-44 w-full bg-slate-900 overflow-hidden">
                  <img
                    src={project.coverImageUrl}
                    alt={project.title}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0D1224] via-black/30 to-transparent" />
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-semibold text-slate-50 group-hover:text-blue-300 transition-colors">
                      {project.title}
                    </h3>
                    <div className="text-xs text-slate-400 mt-1">
                      {project.originalTitle || 'Chưa nhập tên gốc'} · {project.format}
                    </div>
                    <p className="text-xs text-slate-400 mt-2.5 line-clamp-2 leading-relaxed">
                      {project.description}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400 font-mono">
                    <span>{episodeCount} tập phim</span>
                    <span className="inline-flex items-center gap-1 text-violet-300">
                      <BookOpen className="h-3.5 w-3.5" />
                      {project.glossary.length} thuật ngữ
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
