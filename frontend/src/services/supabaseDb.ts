import {
  DEFAULT_VOICEOVER_CONFIG,
  SUBTITLE_PRESETS,
} from '../data/demoData';
import { supabase } from '../lib/supabase';
import {
  DemoUser,
  EpisodeJob,
  ExportAspect,
  FilmFormat,
  GlossaryTerm,
  JobStatus,
  OutputMode,
  Project,
  SourceType,
  SpeakerRole,
  SubtitleCue,
  SubtitleStyleConfig,
  UserRole,
  VoiceoverMixConfig,
} from '../types/translator';

interface DbProfileRow {
  id: string;
  full_name: string;
  email: string;
  role: UserRole;
  status: 'active' | 'restricted';
  storage_used_bytes: number;
  storage_limit_bytes: number;
  max_jobs_per_month: number;
  created_at: string;
}

interface DbProjectRow {
  id: string;
  owner_id: string;
  title: string;
  original_title: string;
  format: FilmFormat;
  description: string;
  created_at: string;
  glossary_terms?: DbGlossaryRow[];
}

interface DbGlossaryRow {
  id: string;
  project_id: string;
  owner_id: string;
  chinese_term: string;
  vietnamese_term: string;
  category: GlossaryTerm['category'];
}

interface DbCueRow {
  id: string;
  job_id: string;
  owner_id: string;
  cue_index: number;
  start_sec: number;
  end_sec: number;
  chinese_text: string;
  vietnamese_text: string;
  speaker: SpeakerRole;
  character_name: string;
}

interface DbJobRow {
  id: string;
  project_id: string;
  owner_id: string;
  episode_title: string;
  file_name: string;
  file_format: 'MP4' | 'MOV' | 'MKV';
  file_size_bytes: number;
  duration_sec: number;
  source_aspect: FilmFormat;
  export_aspect: ExportAspect;
  vertical_fill_mode: 'crop' | 'blur';
  export_quality: '720p' | '1080p';
  output_mode: OutputMode;
  status: JobStatus;
  progress_percent: number;
  error_message: string | null;
  subtitle_style: Partial<SubtitleStyleConfig> | null;
  voiceover_config: Partial<VoiceoverMixConfig> | null;
  source_type?: SourceType | null;
  source_url?: string | null;
  input_storage_key?: string | null;
  output_storage_key?: string | null;
  created_at: string;
  updated_at: string;
  subtitle_cues?: DbCueRow[];
}

export function mapDbProfileToUser(row: DbProfileRow, jobsCount = 0): DemoUser {
  return {
    id: row.id,
    name: row.full_name || row.email.split('@')[0],
    email: row.email,
    role: row.role,
    storageUsedBytes: Number(row.storage_used_bytes || 0),
    storageLimitBytes: Number(row.storage_limit_bytes || 5_368_709_120),
    jobsThisMonth: jobsCount,
    maxJobsPerMonth: Number(row.max_jobs_per_month || 40),
    createdAt: row.created_at.slice(0, 10),
    status: row.status,
  };
}

export async function fetchUserWorkspace(userId: string): Promise<{
  profile: DemoUser | null;
  allUsers: DemoUser[];
  projects: Project[];
  jobs: EpisodeJob[];
}> {
  if (!supabase) {
    return { profile: null, allUsers: [], projects: [], jobs: [] };
  }

  const { data: profileRow, error: profileErr } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single();

  if (profileErr || !profileRow) {
    return { profile: null, allUsers: [], projects: [], jobs: [] };
  }

  const typedProfile = profileRow as DbProfileRow;

  const [projectsRes, jobsRes, allProfilesRes] = await Promise.all([
    supabase
      .from('projects')
      .select('*, glossary_terms(*)')
      .order('created_at', { ascending: false }),
    supabase
      .from('episode_jobs')
      .select('*, subtitle_cues(*)')
      .order('created_at', { ascending: false }),
    typedProfile.role === 'admin'
      ? supabase.from('profiles').select('*').order('created_at', { ascending: false })
      : Promise.resolve({ data: [typedProfile], error: null }),
  ]);

  const rawJobs = (jobsRes.data as DbJobRow[] | null) ?? [];
  const rawProjects = (projectsRes.data as DbProjectRow[] | null) ?? [];
  const rawProfiles = (allProfilesRes.data as DbProfileRow[] | null) ?? [typedProfile];

  const projects: Project[] = rawProjects.map((p) => ({
    id: p.id,
    ownerId: p.owner_id,
    title: p.title,
    originalTitle: p.original_title || '',
    category:
      p.format === '16:9'
        ? 'Phim bộ Trung Quốc (16:9)'
        : 'Phim ngắn Douyin (9:16)',
    format: p.format,
    coverImageUrl:
      p.format === '16:9'
        ? '/src/assets/images/wuxia_series_poster_1797249165173.jpg'
        : '/src/assets/images/drama_vertical_preview_1797249166059.jpg',
    description: p.description || '',
    createdAt: p.created_at.slice(0, 10),
    glossary: (p.glossary_terms ?? []).map((g) => ({
      id: g.id,
      chinese: g.chinese_term,
      vietnamese: g.vietnamese_term,
      category: g.category,
    })),
  }));

  const jobs: EpisodeJob[] = rawJobs.map((j) => {
    const defaultStyle =
      j.source_aspect === '9:16'
        ? SUBTITLE_PRESETS[2].style
        : SUBTITLE_PRESETS[0].style;
    const voiceOverrides = j.voiceover_config?.voiceScriptOverrides ?? {};
    const cues: SubtitleCue[] = (j.subtitle_cues ?? [])
      .sort((a, b) => a.cue_index - b.cue_index)
      .map((c) => {
        const override =
          voiceOverrides[c.id] ?? voiceOverrides[String(c.cue_index)];
        return {
          id: c.id,
          index: c.cue_index,
          startSec: Number(c.start_sec),
          endSec: Number(c.end_sec),
          chineseText: c.chinese_text,
          vietnameseText: c.vietnamese_text,
          ...(override !== undefined ? { voiceText: override } : {}),
          speaker: c.speaker,
          characterName: c.character_name,
        };
      });

    return {
      id: j.id,
      projectId: j.project_id,
      ownerId: j.owner_id,
      episodeTitle: j.episode_title,
      fileName: j.file_name,
      fileFormat: j.file_format,
      fileSizeBytes: Number(j.file_size_bytes),
      durationSec: Number(j.duration_sec),
      sourceAspect: j.source_aspect,
      exportAspect: j.export_aspect,
      verticalFillMode: j.vertical_fill_mode,
      exportQuality: j.export_quality,
      outputMode: j.output_mode,
      status: j.status,
      progressPercent: j.progress_percent,
      errorMessage: j.error_message ?? undefined,
      createdAt: j.created_at.slice(0, 16).replace('T', ' '),
      updatedAt: j.updated_at.slice(0, 16).replace('T', ' '),
      previewImageUrl:
        j.source_aspect === '16:9'
          ? '/src/assets/images/wuxia_series_poster_1797249165173.jpg'
          : '/src/assets/images/drama_vertical_preview_1797249166059.jpg',
      sourceType: j.source_type ?? 'upload',
      sourceUrl: j.source_url ?? undefined,
      inputStorageKey: j.input_storage_key ?? undefined,
      outputStorageKey: j.output_storage_key ?? undefined,
      clipStartSec: j.voiceover_config?.clipStartSec,
      clipEndSec: j.voiceover_config?.clipEndSec,
      partIndex: j.voiceover_config?.partIndex,
      totalParts: j.voiceover_config?.totalParts,
      subtitleStyle: { ...defaultStyle, ...(j.subtitle_style ?? {}) },
      voiceoverConfig: {
        ...DEFAULT_VOICEOVER_CONFIG,
        ...(j.voiceover_config ?? {}),
      },
      cues,
    };
  });

  const allUsers = rawProfiles.map((r) =>
    mapDbProfileToUser(
      r,
      jobs.filter((j) => j.ownerId === r.id).length
    )
  );
  const profile =
    allUsers.find((u) => u.id === typedProfile.id) ??
    mapDbProfileToUser(typedProfile, jobs.length);

  return { profile, allUsers, projects, jobs };
}

export async function dbCreateProjectDetailed(
  ownerId: string,
  title: string,
  originalTitle: string,
  format: FilmFormat,
  description: string
): Promise<{ project: Project | null; errorMessage?: string }> {
  if (!supabase) {
    return { project: null, errorMessage: 'Chưa cấu hình kết nối Supabase.' };
  }

  const { data: authData } = await supabase.auth.getUser();
  const realOwnerId = authData.user?.id || ownerId;

  const { data, error } = await supabase
    .from('projects')
    .insert({
      owner_id: realOwnerId,
      title,
      original_title: originalTitle,
      format,
      description,
    })
    .select()
    .single();

  if (error || !data) {
    const rawMsg = error?.message || 'Không rõ lỗi';
    if (
      rawMsg.includes('profiles') ||
      rawMsg.includes('foreign key') ||
      error?.code === '23503'
    ) {
      return {
        project: null,
        errorMessage:
          'Tài khoản của bạn chưa có hồ sơ trong bảng profiles trên Supabase. Hãy chạy câu lệnh SQL tạo profiles & cấp quyền Admin trong Supabase SQL Editor rồi bấm F5.',
      };
    }
    return {
      project: null,
      errorMessage: `Lỗi Supabase (${error?.code || 'DB'}): ${rawMsg}`,
    };
  }

  const p = data as DbProjectRow;
  return {
    project: {
      id: p.id,
      ownerId: p.owner_id,
      title: p.title,
      originalTitle: p.original_title || '',
      category:
        p.format === '16:9'
          ? 'Phim bộ Trung Quốc (16:9)'
          : 'Phim ngắn Douyin (9:16)',
      format: p.format,
      coverImageUrl:
        p.format === '16:9'
          ? '/src/assets/images/wuxia_series_poster_1797249165173.jpg'
          : '/src/assets/images/ceo_short_drama_1797249166252.jpg',
      description: p.description || '',
      createdAt: p.created_at.slice(0, 10),
      glossary: [],
    },
  };
}

export async function dbCreateProject(
  ownerId: string,
  title: string,
  originalTitle: string,
  format: FilmFormat,
  description: string
): Promise<Project | null> {
  const res = await dbCreateProjectDetailed(
    ownerId,
    title,
    originalTitle,
    format,
    description
  );
  return res.project;
}

export async function dbAddGlossaryTerm(
  projectId: string,
  ownerId: string,
  term: Omit<GlossaryTerm, 'id'>
): Promise<GlossaryTerm | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('glossary_terms')
    .insert({
      project_id: projectId,
      owner_id: ownerId,
      chinese_term: term.chinese,
      vietnamese_term: term.vietnamese,
      category: term.category,
    })
    .select()
    .single();
  if (error || !data) return null;
  const g = data as DbGlossaryRow;
  return {
    id: g.id,
    chinese: g.chinese_term,
    vietnamese: g.vietnamese_term,
    category: g.category,
  };
}

export async function dbDeleteGlossaryTerm(termId: string): Promise<void> {
  if (!supabase) return;
  await supabase.from('glossary_terms').delete().eq('id', termId);
}

export async function dbCreateJobWithCues(job: EpisodeJob): Promise<string | null> {
  if (!supabase) return null;
  const mergedVoiceoverConfig: VoiceoverMixConfig = {
    ...job.voiceoverConfig,
    ...(job.clipStartSec !== undefined ? { clipStartSec: job.clipStartSec } : {}),
    ...(job.clipEndSec !== undefined ? { clipEndSec: job.clipEndSec } : {}),
    ...(job.partIndex !== undefined ? { partIndex: job.partIndex } : {}),
    ...(job.totalParts !== undefined ? { totalParts: job.totalParts } : {}),
  };

  const insertRow: Record<string, unknown> = {
    project_id: job.projectId,
    owner_id: job.ownerId,
    episode_title: job.episodeTitle,
    file_name: job.fileName,
    file_format: job.fileFormat,
    file_size_bytes: job.fileSizeBytes,
    duration_sec: job.durationSec,
    source_aspect: job.sourceAspect,
    export_aspect: job.exportAspect,
    vertical_fill_mode: job.verticalFillMode,
    export_quality: job.exportQuality,
    output_mode: job.outputMode,
    status: job.status,
    progress_percent: job.progressPercent,
    subtitle_style: job.subtitleStyle,
    voiceover_config: mergedVoiceoverConfig,
  };

  if (job.inputStorageKey) {
    insertRow.input_storage_key = job.inputStorageKey;
  }

  if (job.sourceType === 'douyin_url' && job.sourceUrl) {
    insertRow.source_type = 'douyin_url';
    insertRow.source_url = job.sourceUrl;
  }

  let { data, error } = await supabase
    .from('episode_jobs')
    .insert(insertRow)
    .select('id')
    .single();

  if (error && insertRow.source_url) {
    delete insertRow.source_type;
    delete insertRow.source_url;
    const retry = await supabase
      .from('episode_jobs')
      .insert(insertRow)
      .select('id')
      .single();
    data = retry.data;
    error = retry.error;
  }

  if (error || !data) return null;
  const createdId = data.id as string;

  if (job.cues.length > 0) {
    await supabase.from('subtitle_cues').insert(
      job.cues.map((c, idx) => ({
        job_id: createdId,
        owner_id: job.ownerId,
        cue_index: idx + 1,
        start_sec: c.startSec,
        end_sec: c.endSec,
        chinese_text: c.chineseText,
        vietnamese_text: c.vietnameseText,
        speaker: c.speaker,
        character_name: c.characterName,
      }))
    );
  }
  return createdId;
}

export async function dbUpdateJobCues(
  jobId: string,
  ownerId: string,
  cues: SubtitleCue[]
): Promise<void> {
  if (!supabase) return;
  await supabase.from('subtitle_cues').delete().eq('job_id', jobId);
  if (cues.length > 0) {
    await supabase.from('subtitle_cues').insert(
      cues.map((c, idx) => ({
        job_id: jobId,
        owner_id: ownerId,
        cue_index: idx + 1,
        start_sec: c.startSec,
        end_sec: c.endSec,
        chinese_text: c.chineseText,
        vietnamese_text: c.vietnameseText,
        speaker: c.speaker,
        character_name: c.characterName,
      }))
    );
  }
}

export async function dbUpdateJobFields(
  jobId: string,
  patch: Record<string, unknown>
): Promise<void> {
  if (!supabase) return;
  await supabase
    .from('episode_jobs')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', jobId);
}

export async function dbUpdateProfileName(
  userId: string,
  fullName: string
): Promise<void> {
  if (!supabase) return;
  await supabase.from('profiles').update({ full_name: fullName }).eq('id', userId);
}

export async function dbAdminUpdateUser(
  userId: string,
  patch: { role?: UserRole; status?: 'active' | 'restricted' }
): Promise<void> {
  if (!supabase) return;
  await supabase.from('profiles').update(patch).eq('id', userId);
}
