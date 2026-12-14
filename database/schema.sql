-- 1. Bảng hồ sơ người dùng (liên kết trực tiếp với Supabase Auth)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text not null,
  role text not null default 'user' check (role in ('user', 'admin')),
  status text not null default 'active' check (status in ('active', 'restricted')),
  storage_used_bytes bigint not null default 0,
  storage_limit_bytes bigint not null default 5368709120,
  max_jobs_per_month int not null default 40,
  created_at timestamptz not null default now()
);

-- 2. Hàm kiểm tra quyền Admin an toàn cho RLS
create or replace function public.is_admin()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

-- 3. Tự động tạo hồ sơ khi người dùng mới đăng ký tài khoản
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, email, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
    new.email,
    'user'
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 4. Chặn người dùng thường tự nâng quyền lên Admin hoặc tự tăng hạn mức
create or replace function public.protect_profile_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    new.role := old.role;
    new.status := old.status;
    new.storage_limit_bytes := old.storage_limit_bytes;
    new.max_jobs_per_month := old.max_jobs_per_month;
  end if;
  return new;
end;
$$;

drop trigger if exists before_profile_update on public.profiles;
create trigger before_profile_update
  before update on public.profiles
  for each row execute procedure public.protect_profile_fields();

-- 5. Bảng dự án phim
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  original_title text not null default '',
  format text not null check (format in ('9:16', '16:9')),
  description text not null default '',
  created_at timestamptz not null default now()
);

-- 6. Bảng từ điển tên nhân vật & thuật ngữ riêng theo từng phim
create table if not exists public.glossary_terms (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  chinese_term text not null,
  vietnamese_term text not null,
  category text not null default 'Nhân vật',
  created_at timestamptz not null default now()
);

-- 7. Bảng hàng đợi xử lý video (Job Queue 8 trạng thái + thời hạn xóa file tạm)
create table if not exists public.episode_jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  episode_title text not null,
  file_name text not null,
  file_format text not null check (file_format in ('MP4', 'MOV', 'MKV')),
  file_size_bytes bigint not null default 0,
  duration_sec int not null default 0,
  source_aspect text not null check (source_aspect in ('9:16', '16:9')),
  export_aspect text not null default 'original' check (export_aspect in ('original', '9:16', '16:9')),
  vertical_fill_mode text not null default 'blur' check (vertical_fill_mode in ('crop', 'blur')),
  export_quality text not null default '1080p' check (export_quality in ('720p', '1080p')),
  output_mode text not null default 'both' check (output_mode in ('vietsub', 'voiceover', 'both')),
  status text not null default 'Pending' check (
    status in ('Pending', 'Uploading', 'Transcribing', 'Translating', 'Generating Voice', 'Rendering', 'Completed', 'Failed')
  ),
  progress_percent int not null default 0,
  input_storage_key text,
  output_storage_key text,
  error_message text,
  subtitle_style jsonb not null default '{}'::jsonb,
  voiceover_config jsonb not null default '{}'::jsonb,
  expires_at timestamptz not null default (now() + interval '72 hours'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 8. Bảng từng dòng phụ đề & phân vai thuyết minh
create table if not exists public.subtitle_cues (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.episode_jobs(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  cue_index int not null,
  start_sec numeric(10, 3) not null,
  end_sec numeric(10, 3) not null,
  chinese_text text not null default '',
  vietnamese_text text not null default '',
  speaker text not null default 'male' check (speaker in ('male', 'female', 'narrator')),
  character_name text not null default 'Nhân vật'
);

-- 9. Bật Row Level Security (RLS) cho tất cả các bảng
alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.glossary_terms enable row level security;
alter table public.episode_jobs enable row level security;
alter table public.subtitle_cues enable row level security;

-- Chính sách bảo mật: Chỉ xem/sửa dữ liệu của chính mình (hoặc Admin)
create policy "Users view own profile or admin"
  on public.profiles for select
  using (auth.uid() = id or public.is_admin());

create policy "Users update own profile or admin"
  on public.profiles for update
  using (auth.uid() = id or public.is_admin());

create policy "Users manage own projects"
  on public.projects for all
  using (auth.uid() = owner_id or public.is_admin())
  with check (auth.uid() = owner_id or public.is_admin());

create policy "Users manage own glossary"
  on public.glossary_terms for all
  using (auth.uid() = owner_id or public.is_admin())
  with check (auth.uid() = owner_id or public.is_admin());

create policy "Users manage own jobs"
  on public.episode_jobs for all
  using (auth.uid() = owner_id or public.is_admin())
  with check (auth.uid() = owner_id or public.is_admin());

create policy "Users manage own cues"
  on public.subtitle_cues for all
  using (auth.uid() = owner_id or public.is_admin())
  with check (auth.uid() = owner_id or public.is_admin());
