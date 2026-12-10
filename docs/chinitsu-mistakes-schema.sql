-- ============================================================
-- メンチン何切る「過去に間違えた問題」— DBスキーマ
-- 実行場所: Supabase ダッシュボード → SQL Editor
-- 作成日: 2026-12-10
-- ============================================================
--
-- 一度に全部実行してよい。実行後は末尾の「検証」を実行して確認すること。
--
-- 設計の要点:
--   - ログインした人だけが使う。記録するのはタイムアタックの誤答と時間切れの問題
--   - 手牌は共有URLと同じ形式（14桁の数字＋スーツ。例 1123455678999p）。
--     読み書きの変換は src/utils/chinitsuMistakes.js（decodeHandParam で検証）
--   - 同じ人の同じ手牌は1行だけ。もう一度間違えたら missed_at を更新する（upsert）
--   - 復習で正解しても消さない。消すのは復習画面の「この問題を記録から消す」だけ
--   - RLS は「本人の行だけ」。GRANT も忘れずに（無いと 403）
-- ============================================================

create table if not exists public.chinitsu_mistakes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  hand       text not null constraint chinitsu_mistakes_hand_format check (hand ~ '^[1-9]{14}[mps]$'),
  missed_at  timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint chinitsu_mistakes_user_hand_key unique (user_id, hand)
);

comment on table public.chinitsu_mistakes is 'メンチン何切るで間違えた手牌（ユーザーごと）';

create index if not exists chinitsu_mistakes_user_missed_idx
  on public.chinitsu_mistakes (user_id, missed_at desc);

alter table public.chinitsu_mistakes enable row level security;

create policy "chinitsu_mistakes_select_own" on public.chinitsu_mistakes
  for select to authenticated using (auth.uid() = user_id);

create policy "chinitsu_mistakes_insert_own" on public.chinitsu_mistakes
  for insert to authenticated with check (auth.uid() = user_id);

create policy "chinitsu_mistakes_update_own" on public.chinitsu_mistakes
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "chinitsu_mistakes_delete_own" on public.chinitsu_mistakes
  for delete to authenticated using (auth.uid() = user_id);

grant select, insert, update, delete on public.chinitsu_mistakes to authenticated;


-- ------------------------------------------------------------
-- 検証（実行後に流して確認する）
-- ------------------------------------------------------------
-- テーブルと RLS:  rowsecurity が true なら OK
-- select tablename, rowsecurity from pg_tables where tablename = 'chinitsu_mistakes';
--
-- ポリシーが4つ（select / insert / update / delete）あるか
-- select policyname, cmd from pg_policies where tablename = 'chinitsu_mistakes';
--
-- authenticated に4つの権限があるか
-- select privilege_type from information_schema.role_table_grants
--  where table_name = 'chinitsu_mistakes' and grantee = 'authenticated';
