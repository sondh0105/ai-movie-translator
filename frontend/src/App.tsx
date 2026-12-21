import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Menu, UserCircle2 } from 'lucide-react';
import { AuthModal } from './components/AuthModal';
import { Sidebar } from './components/Sidebar';
import { AccountView } from './components/views/AccountView';
import { AdminView } from './components/views/AdminView';
import { DashboardView } from './components/views/DashboardView';
import { HistoryView } from './components/views/HistoryView';
import { NewTranslationView } from './components/views/NewTranslationView';
import { ProjectDetailView } from './components/views/ProjectDetailView';
import { ProjectsView } from './components/views/ProjectsView';
import { SubtitleEditorView } from './components/views/SubtitleEditorView';
import { VoiceoverView } from './components/views/VoiceoverView';
import {
  INITIAL_DEMO_USERS,
  INITIAL_JOBS,
  INITIAL_PROJECTS,
} from './data/demoData';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import {
  dbAddGlossaryTerm,
  dbAdminUpdateUser,
  dbCreateJobWithCues,
  dbCreateProject,
  dbDeleteGlossaryTerm,
  dbUpdateJobCues,
  dbUpdateJobFields,
  dbUpdateProfileName,
  fetchUserWorkspace,
} from './services/supabaseDb';
import {
  DemoUser,
  EpisodeJob,
  ExportAspect,
  FilmFormat,
  GlossaryTerm,
  NavPage,
  Project,
  SubtitleCue,
  SubtitleStyleConfig,
  UserRole,
  VoiceoverMixConfig,
} from './types/translator';

const STORAGE_KEY = 'ai_movie_translator_demo_v1';

const PAGE_TITLES: Record<NavPage, string> = {
  dashboard: 'Dashboard',
  'translate-new': 'Dịch phim',
  projects: 'Danh sách dự án',
  'project-detail': 'Chi tiết dự án',
  'subtitle-editor': 'Trình chỉnh sửa phụ đề',
  voiceover: 'Quản lý thuyết minh',
  history: 'Lịch sử xử lý',
  account: 'Quản lý tài khoản',
  admin: 'Trang quản trị Admin',
};

const GUEST_USER: DemoUser = {
  id: 'guest',
  name: 'Chưa đăng nhập',
  email: 'Vui lòng đăng nhập tài khoản',
  role: 'user',
  storageUsedBytes: 0,
  storageLimitBytes: 5_368_709_120,
  jobsThisMonth: 0,
  maxJobsPerMonth: 40,
  createdAt: '',
  status: 'active',
};

export default function App() {
  const [activePage, setActivePage] = useState<NavPage>('translate-new');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [supabaseUserId, setSupabaseUserId] = useState<string | null>(null);
  const [syncingDb, setSyncingDb] = useState(false);
  const cueSaveTimersRef = useRef<Record<string, number>>({});
  const dirtyCueJobsRef = useRef<Set<string>>(new Set());

  const [users, setUsers] = useState<DemoUser[]>(() => {
    if (isSupabaseConfigured) return [GUEST_USER];
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed.users)) return parsed.users;
      }
    } catch {
      // ignore parse errors
    }
    return INITIAL_DEMO_USERS;
  });

  const [currentUserId, setCurrentUserId] = useState<string>(() => {
    if (isSupabaseConfigured) return GUEST_USER.id;
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.currentUserId) return parsed.currentUserId;
      }
    } catch {
      // ignore parse errors
    }
    return INITIAL_DEMO_USERS[0].id;
  });

  const [projects, setProjects] = useState<Project[]>(() => {
    if (isSupabaseConfigured) return [];
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed.projects)) return parsed.projects;
      }
    } catch {
      // ignore parse errors
    }
    return INITIAL_PROJECTS;
  });

  const [jobs, setJobs] = useState<EpisodeJob[]>(() => {
    if (isSupabaseConfigured) return [];
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed.jobs)) return parsed.jobs;
      }
    } catch {
      // ignore parse errors
    }
    return INITIAL_JOBS;
  });

  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    INITIAL_PROJECTS[0].id
  );
  const [selectedJobId, setSelectedJobId] = useState<string>(INITIAL_JOBS[0].id);

  const loadSupabaseData = useCallback(
    async (uid: string, fallbackEmail?: string, fallbackName?: string) => {
      setSyncingDb(true);
      const data = await fetchUserWorkspace(uid);
      if (data.profile) {
        setUsers(data.allUsers);
        setCurrentUserId(data.profile.id);
        setProjects(data.projects);
        setJobs((prevJobs) =>
          data.jobs.map((nextJob) => {
            const existing = prevJobs.find((j) => j.id === nextJob.id);
            const mergedCues =
              existing && dirtyCueJobsRef.current.has(nextJob.id)
                ? existing.cues
                : nextJob.cues;
            return {
              ...nextJob,
              cues: mergedCues,
              ...(existing?.localVideoUrl
                ? { localVideoUrl: existing.localVideoUrl }
                : {}),
            };
          })
        );
        if (data.projects.length > 0) {
          setSelectedProjectId((prev) =>
            data.projects.some((p) => p.id === prev) ? prev : data.projects[0].id
          );
        }
        if (data.jobs.length > 0) {
          const firstTranslated = data.jobs.find((j) => j.cues.length > 0);
          setSelectedJobId((prev) =>
            data.jobs.some((j) => j.id === prev)
              ? prev
              : (firstTranslated ?? data.jobs[0]).id
          );
        }
      } else if (fallbackEmail) {
        const sessionUser: DemoUser = {
          ...GUEST_USER,
          id: uid,
          name: fallbackName || fallbackEmail.split('@')[0],
          email: fallbackEmail,
        };
        setUsers([sessionUser]);
        setCurrentUserId(uid);
      }
      setSyncingDb(false);
    },
    []
  );

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) return;

    void supabase.auth.getSession().then(({ data }) => {
      if (data.session?.user) {
        const u = data.session.user;
        setSupabaseUserId(u.id);
        void loadSupabaseData(
          u.id,
          u.email ?? undefined,
          (u.user_metadata?.full_name as string | undefined) ?? undefined
        );
      } else {
        setAuthModalOpen(true);
      }
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) {
        const u = session.user;
        setSupabaseUserId(u.id);
        void loadSupabaseData(
          u.id,
          u.email ?? undefined,
          (u.user_metadata?.full_name as string | undefined) ?? undefined
        );
      } else {
        setSupabaseUserId(null);
        setUsers([GUEST_USER]);
        setCurrentUserId(GUEST_USER.id);
        setProjects([]);
        setJobs([]);
        setAuthModalOpen(true);
      }
    });

    return () => {
      listener.subscription.unsubscribe();
    };
  }, [loadSupabaseData]);

  useEffect(() => {
    if (!isSupabaseConfigured || !supabaseUserId) return;
    const hasActiveJob = jobs.some((j) =>
      ['Uploading', 'Transcribing', 'Translating', 'Generating Voice', 'Rendering'].includes(
        j.status
      )
    );
    if (!hasActiveJob) return;
    const timer = window.setInterval(() => {
      void loadSupabaseData(supabaseUserId);
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [jobs, supabaseUserId, loadSupabaseData]);

  useEffect(() => {
    if (isSupabaseConfigured) return;
    try {
      const cleanJobs = jobs.map(({ localVideoUrl: _omit, ...rest }) => rest);
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          users,
          currentUserId,
          projects,
          jobs: cleanJobs,
        })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [users, currentUserId, projects, jobs]);

  const currentUser =
    users.find((u) => u.id === currentUserId) ?? users[0];

  const handleOpenProject = (projectId: string) => {
    setSelectedProjectId(projectId);
    setActivePage('project-detail');
  };

  const handleOpenSubtitleEditor = (jobId: string) => {
    setSelectedJobId(jobId);
    setActivePage('subtitle-editor');
  };

  const handleOpenVoiceover = (jobId: string) => {
    setSelectedJobId(jobId);
    setActivePage('voiceover');
  };

  const handleCreateJob = async (
    newJob: EpisodeJob,
    newProjectTitle?: string,
    newFormat?: FilmFormat
  ) => {
    let targetProjectId = newJob.projectId;

    if (newProjectTitle) {
      const fmt = newFormat ?? '9:16';
      if (isSupabaseConfigured && supabaseUserId) {
        const createdProj = await dbCreateProject(
          supabaseUserId,
          newProjectTitle,
          '',
          fmt,
          'Dự án mới tạo từ trình tải video.'
        );
        if (createdProj) {
          targetProjectId = createdProj.id;
          setProjects((prev) => [createdProj, ...prev]);
        }
      } else {
        const newProj: Project = {
          id: newJob.projectId,
          ownerId: currentUser.id,
          title: newProjectTitle,
          originalTitle: '',
          category:
            fmt === '16:9'
              ? 'Phim bộ Trung Quốc (16:9)'
              : 'Phim ngắn Douyin (9:16)',
          format: fmt,
          coverImageUrl: newJob.previewImageUrl,
          description: 'Dự án mới tạo từ trình tải video.',
          createdAt: new Date().toISOString().slice(0, 10),
          glossary: [],
        };
        setProjects((prev) => [newProj, ...prev]);
      }
    }

    const jobWithRealProj: EpisodeJob = { ...newJob, projectId: targetProjectId };

    if (isSupabaseConfigured && supabaseUserId) {
      const alreadyPersisted = !jobWithRealProj.id.startsWith('job-');
      if (alreadyPersisted) {
        setJobs((prev) =>
          prev.some((j) => j.id === jobWithRealProj.id)
            ? prev.map((j) => (j.id === jobWithRealProj.id ? jobWithRealProj : j))
            : [jobWithRealProj, ...prev]
        );
        return;
      }
      const createdJobId = await dbCreateJobWithCues({
        ...jobWithRealProj,
        ownerId: supabaseUserId,
      });
      if (createdJobId) {
        setJobs((prev) => [{ ...jobWithRealProj, id: createdJobId }, ...prev]);
      }
      return;
    }

    setJobs((prev) => [jobWithRealProj, ...prev]);
    if (jobWithRealProj.cues.length > 0 && jobWithRealProj.status !== 'Completed') {
      window.setTimeout(() => {
        setJobs((prev) =>
          prev.map((j) =>
            j.id === jobWithRealProj.id && j.cues.length > 0
              ? { ...j, status: 'Completed', progressPercent: 100 }
              : j
          )
        );
      }, 4000);
    }
  };

  const handleCreateProject = async (
    title: string,
    originalTitle: string,
    format: FilmFormat,
    description: string
  ) => {
    if (isSupabaseConfigured && supabaseUserId) {
      const created = await dbCreateProject(
        supabaseUserId,
        title,
        originalTitle,
        format,
        description || 'Dự án dịch phim Trung Quốc sang tiếng Việt.'
      );
      if (created) {
        setProjects((prev) => [created, ...prev]);
      }
      return;
    }

    const newProj: Project = {
      id: `proj-${Date.now()}`,
      ownerId: currentUser.id,
      title,
      originalTitle,
      category:
        format === '16:9'
          ? 'Phim bộ Trung Quốc (16:9)'
          : 'Phim ngắn Douyin (9:16)',
      format,
      coverImageUrl:
        format === '16:9'
          ? '/src/assets/images/wuxia_series_poster_1797249165173.jpg'
          : '/src/assets/images/ceo_short_drama_1797249166252.jpg',
      description: description || 'Dự án dịch phim Trung Quốc sang tiếng Việt.',
      createdAt: new Date().toISOString().slice(0, 10),
      glossary: [],
    };
    setProjects((prev) => [newProj, ...prev]);
  };

  const handleAddGlossaryTerm = async (projectId: string, term: GlossaryTerm) => {
    if (isSupabaseConfigured && supabaseUserId) {
      const saved = await dbAddGlossaryTerm(projectId, supabaseUserId, term);
      if (saved) {
        setProjects((prev) =>
          prev.map((p) =>
            p.id === projectId ? { ...p, glossary: [saved, ...p.glossary] } : p
          )
        );
      }
      return;
    }

    setProjects((prev) =>
      prev.map((p) =>
        p.id === projectId ? { ...p, glossary: [term, ...p.glossary] } : p
      )
    );
  };

  const handleRemoveGlossaryTerm = async (projectId: string, termId: string) => {
    setProjects((prev) =>
      prev.map((p) =>
        p.id === projectId
          ? { ...p, glossary: p.glossary.filter((g) => g.id !== termId) }
          : p
      )
    );
    if (isSupabaseConfigured) {
      await dbDeleteGlossaryTerm(termId);
    }
  };

  const handleUpdateCues = (jobId: string, cues: SubtitleCue[]) => {
    const targetOwnerId =
      jobs.find((j) => j.id === jobId)?.ownerId || supabaseUserId;
    setJobs((prev) => prev.map((j) => (j.id === jobId ? { ...j, cues } : j)));
    if (isSupabaseConfigured && targetOwnerId && !jobId.startsWith('job-')) {
      dirtyCueJobsRef.current.add(jobId);
      const prevTimer = cueSaveTimersRef.current[jobId];
      if (prevTimer) {
        window.clearTimeout(prevTimer);
      }
      cueSaveTimersRef.current[jobId] = window.setTimeout(() => {
        void dbUpdateJobCues(jobId, targetOwnerId, cues).finally(() => {
          dirtyCueJobsRef.current.delete(jobId);
        });
      }, 650);
    }
  };

  const handleApplyAiCues = (jobId: string, cues: SubtitleCue[]) => {
    setJobs((prev) =>
      prev.map((j) =>
        j.id === jobId
          ? {
              ...j,
              cues,
              status: 'Completed',
              progressPercent: 100,
              updatedAt: 'Vừa xong',
            }
          : j
      )
    );
  };

  const handleJobStatusChanged = (jobId: string, status: EpisodeJob['status']) => {
    setJobs((prev) =>
      prev.map((j) =>
        j.id === jobId ? { ...j, status, updatedAt: 'Vừa xong' } : j
      )
    );
  };

  const handleUpdateStyle = (jobId: string, subtitleStyle: SubtitleStyleConfig) => {
    setJobs((prev) =>
      prev.map((j) => (j.id === jobId ? { ...j, subtitleStyle } : j))
    );
    if (isSupabaseConfigured && !jobId.startsWith('job-')) {
      void dbUpdateJobFields(jobId, { subtitle_style: subtitleStyle });
    }
  };

  const handleUpdateExportSettings = (
    jobId: string,
    exportAspect: ExportAspect,
    verticalFillMode: 'crop' | 'blur'
  ) => {
    setJobs((prev) =>
      prev.map((j) =>
        j.id === jobId ? { ...j, exportAspect, verticalFillMode } : j
      )
    );
    if (isSupabaseConfigured && !jobId.startsWith('job-')) {
      void dbUpdateJobFields(jobId, {
        export_aspect: exportAspect,
        vertical_fill_mode: verticalFillMode,
      });
    }
  };

  const handleUpdateVoiceConfig = (
    jobId: string,
    voiceoverConfig: VoiceoverMixConfig
  ) => {
    setJobs((prev) =>
      prev.map((j) => (j.id === jobId ? { ...j, voiceoverConfig } : j))
    );
    if (isSupabaseConfigured && !jobId.startsWith('job-')) {
      void dbUpdateJobFields(jobId, { voiceover_config: voiceoverConfig });
    }
  };

  const handleRetryJob = (jobId: string) => {
    setJobs((prev) =>
      prev.map((j) =>
        j.id === jobId
          ? {
              ...j,
              status: isSupabaseConfigured ? 'Pending' : 'Completed',
              progressPercent: isSupabaseConfigured ? 0 : 100,
              errorMessage: undefined,
              updatedAt: 'Vừa chạy lại',
            }
          : j
      )
    );
    if (isSupabaseConfigured && !jobId.startsWith('job-')) {
      void dbUpdateJobFields(jobId, {
        status: 'Pending',
        progress_percent: 0,
        error_message: null,
      });
    }
  };

  const handleRegisterUser = (name: string, email: string) => {
    const newUser: DemoUser = {
      id: `user-${Date.now()}`,
      name,
      email,
      role: 'user',
      storageUsedBytes: 0,
      storageLimitBytes: 5_000_000_000,
      jobsThisMonth: 0,
      maxJobsPerMonth: 40,
      createdAt: new Date().toISOString().slice(0, 10),
      status: 'active',
    };
    setUsers((prev) => [...prev, newUser]);
    setCurrentUserId(newUser.id);
  };

  const handleUpdateProfile = (name: string) => {
    setUsers((prev) =>
      prev.map((u) => (u.id === currentUser.id ? { ...u, name } : u))
    );
    if (isSupabaseConfigured && supabaseUserId) {
      void dbUpdateProfileName(supabaseUserId, name);
    }
  };

  const handleChangeUserRole = (userId: string, role: UserRole) => {
    setUsers((prev) =>
      prev.map((u) => (u.id === userId ? { ...u, role } : u))
    );
    if (isSupabaseConfigured) {
      void dbAdminUpdateUser(userId, { role });
    }
  };

  const handleToggleUserStatus = (userId: string) => {
    const target = users.find((u) => u.id === userId);
    const nextStatus = target?.status === 'active' ? 'restricted' : 'active';
    setUsers((prev) =>
      prev.map((u) => (u.id === userId ? { ...u, status: nextStatus } : u))
    );
    if (isSupabaseConfigured) {
      void dbAdminUpdateUser(userId, { status: nextStatus });
    }
  };

  const handleLogout = async () => {
    if (isSupabaseConfigured && supabase) {
      await supabase.auth.signOut();
    }
    setAuthModalOpen(true);
  };

  const handleResetDemoData = () => {
    localStorage.removeItem(STORAGE_KEY);
    setUsers(INITIAL_DEMO_USERS);
    setCurrentUserId(INITIAL_DEMO_USERS[0].id);
    setProjects(INITIAL_PROJECTS);
    setJobs(INITIAL_JOBS);
    setSelectedProjectId(INITIAL_PROJECTS[0].id);
    setSelectedJobId(INITIAL_JOBS[0].id);
  };

  const selectedProject =
    projects.find((p) => p.id === selectedProjectId) ?? projects[0];

  return (
    <div className="min-h-screen bg-[#070913] text-slate-100 flex">
      <Sidebar
        activePage={activePage}
        onNavigate={(page) => {
          if (page === 'admin' && currentUser.role !== 'admin') {
            setActivePage('translate-new');
            return;
          }
          setActivePage(page);
        }}
        currentUser={currentUser}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        onOpenAuth={() => setAuthModalOpen(true)}
        onLogout={handleLogout}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 lg:px-8 bg-[#070913]/90 backdrop-blur-md border-b border-slate-800/80 flex items-center justify-between gap-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Mở menu"
              className="lg:hidden p-2 -ml-2 text-slate-400 hover:text-slate-100 rounded-lg"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="flex items-center gap-2 text-sm text-slate-400 truncate">
              <span className="hidden sm:inline text-slate-500">Không gian làm việc</span>
              <span className="hidden sm:inline text-slate-600">/</span>
              <span className="font-medium text-slate-100 truncate">
                {PAGE_TITLES[activePage]}
              </span>
            </div>
          </div>

          <div className="hidden md:flex items-center gap-6 text-xs text-slate-400 whitespace-nowrap shrink-0">
            <span>
              {syncingDb
                ? 'Đang tải dữ liệu Supabase...'
                : isSupabaseConfigured
                ? 'Đã kết nối Supabase Auth & DB'
                : 'Bản Demo Giao Diện (Chưa gắn Supabase)'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setAuthModalOpen(true)}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#0D1224] hover:bg-slate-800 border border-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <UserCircle2 className="h-4 w-4 text-blue-400" />
            <span>
              {isSupabaseConfigured && !supabaseUserId
                ? 'Đăng nhập'
                : currentUser.role === 'admin'
                ? 'Admin'
                : currentUser.name}
            </span>
          </button>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1400px] w-full mx-auto">
          {activePage === 'dashboard' && (
            <DashboardView
              currentUser={currentUser}
              projects={projects}
              jobs={jobs}
              onNavigate={setActivePage}
              onOpenProject={handleOpenProject}
              onOpenSubtitleEditor={handleOpenSubtitleEditor}
            />
          )}

          {activePage === 'translate-new' && (
            <NewTranslationView
              projects={projects}
              jobs={jobs}
              ownerId={supabaseUserId ?? currentUser.id}
              onCreateJob={handleCreateJob}
              onProjectCreated={(proj) =>
                setProjects((prev) =>
                  prev.some((p) => p.id === proj.id) ? prev : [proj, ...prev]
                )
              }
              onUpdateCues={handleUpdateCues}
              onApplyAiCues={handleApplyAiCues}
              onUpdateVoiceConfig={handleUpdateVoiceConfig}
              onUpdateStyle={handleUpdateStyle}
              onUpdateExportSettings={handleUpdateExportSettings}
              onJobStatusChanged={handleJobStatusChanged}
              onOpenSubtitleEditor={handleOpenSubtitleEditor}
            />
          )}

          {activePage === 'projects' && (
            <ProjectsView
              projects={projects}
              jobs={jobs}
              onOpenProject={handleOpenProject}
              onCreateProject={handleCreateProject}
            />
          )}

          {activePage === 'project-detail' && selectedProject && (
            <ProjectDetailView
              project={selectedProject}
              episodes={jobs.filter((j) => j.projectId === selectedProject.id)}
              onBack={() => setActivePage('projects')}
              onAddGlossaryTerm={handleAddGlossaryTerm}
              onRemoveGlossaryTerm={handleRemoveGlossaryTerm}
              onOpenSubtitleEditor={handleOpenSubtitleEditor}
              onOpenVoiceover={handleOpenVoiceover}
              onNavigate={setActivePage}
            />
          )}

          {activePage === 'subtitle-editor' && (
            <SubtitleEditorView
              jobs={jobs}
              projects={projects}
              selectedJobId={selectedJobId}
              onSelectJob={setSelectedJobId}
              onUpdateCues={handleUpdateCues}
              onApplyAiCues={handleApplyAiCues}
              onJobStatusChanged={handleJobStatusChanged}
              onUpdateStyle={handleUpdateStyle}
              onUpdateExportSettings={handleUpdateExportSettings}
            />
          )}

          {activePage === 'voiceover' && (
            <VoiceoverView
              jobs={jobs}
              selectedJobId={selectedJobId}
              onSelectJob={setSelectedJobId}
              onUpdateCues={handleUpdateCues}
              onUpdateVoiceConfig={handleUpdateVoiceConfig}
              onJobStatusChanged={handleJobStatusChanged}
            />
          )}

          {activePage === 'history' && (
            <HistoryView
              currentUser={currentUser}
              jobs={jobs}
              projects={projects}
              onOpenSubtitleEditor={handleOpenSubtitleEditor}
              onRetryJob={handleRetryJob}
              onRefreshJobs={
                supabaseUserId
                  ? () => void loadSupabaseData(supabaseUserId)
                  : undefined
              }
              onJobStatusChanged={handleJobStatusChanged}
            />
          )}

          {activePage === 'account' && (
            <AccountView
              currentUser={currentUser}
              onUpdateProfile={handleUpdateProfile}
              onOpenAuth={() => setAuthModalOpen(true)}
              onResetDemoData={handleResetDemoData}
            />
          )}

          {activePage === 'admin' && currentUser.role === 'admin' && (
            <AdminView
              users={users}
              jobs={jobs}
              onChangeUserRole={handleChangeUserRole}
              onToggleUserStatus={handleToggleUserStatus}
            />
          )}
        </main>
      </div>

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        users={users}
        onLoginUser={(user) => {
          setCurrentUserId(user.id);
          if (user.role !== 'admin' && activePage === 'admin') {
            setActivePage('translate-new');
          }
        }}
        onRegisterUser={handleRegisterUser}
        onSupabaseSignedIn={(uid) => {
          setSupabaseUserId(uid);
          void loadSupabaseData(uid);
        }}
      />
    </div>
  );
}
