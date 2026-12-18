-- ============================================================
-- 自作問題集（マイ問題集）Phase 1 — DBスキーマ
-- 実行場所: Supabase ダッシュボード → SQL Editor
-- 計画書: docs/user-problems-plan.md の 4章
-- 作成日: 2026-07-28
-- ============================================================
--
-- 【重要】このファイルは一度に全部実行してよい（上から順に依存している）。
-- 実行後は末尾の「検証」セクションを実行して、意図どおりか確認すること。
--
-- 設計の要点:
--   - 既存 problems には混ぜない（problems の RLS は「書き込みは管理者のみ」のため）
--   - 正誤記録は user_results ではなく user_problems.correct 列に持つ
--     （user_results.problem_id は problems.id への FK で uuid を入れられない）
--   - RLS は「本人の行だけ」。GRANT も忘れずに（無いと 403）
-- ============================================================


-- ------------------------------------------------------------
-- 1. カテゴリ（1階層）
-- ------------------------------------------------------------
create table if not exists public.user_categories (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  name       text not null constraint user_categories_name_len check (char_length(name) between 1 and 100),
  sort_order int  not null default 0,          -- 表示順（ドラッグ並べ替え用）
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.user_categories is '自作問題のカテゴリ（ユーザーごと・1階層）';


-- ------------------------------------------------------------
-- 2. 問題本体
--    列名は problems に合わせてある（problemMapper の toDb/fromDb をそのまま使うため）
-- ------------------------------------------------------------
create table if not exists public.user_problems (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users(id) on delete cascade,
  category_id    uuid references public.user_categories(id) on delete set null,
  title          text not null default '' constraint user_problems_title_len check (char_length(title) <= 200),
  sort_order     int  not null default 0,      -- カテゴリ内の並び順
  -- 画面に出す番号（#12 など）。uuid は長くて読めないため別に持つ。
  -- ユーザーごとに1から。採番は下のトリガーが行うのでアプリからは渡さない
  display_no     int,

  -- ここから problems と同じ列
  tiles          jsonb   not null default '[]'::jsonb,
  answer         text    not null default '',
  dora           text    not null default '',
  riichi         boolean,
  explanation    text    not null default '',
  melds          jsonb   not null default '[]'::jsonb,
  problem_type   text    not null default 'default',
  discarded_tile text,
  naki_choices   jsonb   not null default '[]'::jsonb,
  bakaze         text,
  kyoku          int,
  honba          int,
  jikaze         text,
  junme          int,
  note           text    not null default '',
  other_discard  jsonb,
  scores         jsonb,
  -- 問題画像。列だけ先に用意しておく（バケットの整理が済むまで UI は隠す。2026-07-28 追加）
  question_image_url text,
  -- 出題から一時的に外すフラグ。出題側が filter(p => !p.disabled) しているため揃えてある
  disabled       boolean not null default false,

  -- 自作問題ならではの列
  source         text,        -- 'manual' | 'paifu' など入力元の記録
  source_ref     text,        -- 牌譜の局面参照（uuid + 局 + 巡目など）
  correct        boolean,     -- 正誤記録（user_results は使わない）
  answered_at    timestamptz,

  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

comment on table public.user_problems is '自作問題（ユーザーごと・本人のみ閲覧可）';
comment on column public.user_problems.correct is
  '正誤記録。user_results.problem_id は problems.id への FK のため、自作問題はこの列に持つ';


-- ------------------------------------------------------------
-- 3. インデックス
--    RLS により全クエリに user_id 条件が入るため必須
-- ------------------------------------------------------------
create index if not exists user_categories_user_id_idx
  on public.user_categories (user_id, sort_order);

create index if not exists user_problems_user_id_idx
  on public.user_problems (user_id);

create index if not exists user_problems_category_id_idx
  on public.user_problems (category_id, sort_order);


-- ------------------------------------------------------------
-- 4. updated_at の自動更新
--    アプリ側で毎回セットし忘れても腐らないようトリガーで担保する
-- ------------------------------------------------------------
-- ★ set search_path = '' を付けること。
--   付けないと Supabase のデータベースリンターが function_search_path_mutable を警告する。
--   （now() は pg_catalog が暗黙で解決されるのでそのまま動く）
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists user_categories_set_updated_at on public.user_categories;
create trigger user_categories_set_updated_at
  before update on public.user_categories
  for each row execute function public.set_updated_at();

drop trigger if exists user_problems_set_updated_at on public.user_problems;
create trigger user_problems_set_updated_at
  before update on public.user_problems
  for each row execute function public.set_updated_at();


-- 表示用の連番（display_no）をユーザーごとに1から採番する。
-- アプリ側で max+1 を計算すると、複数タブでの同時作成時に同じ番号が振られるため
-- DB 側の1箇所に寄せている
create or replace function public.set_user_problem_display_no()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.display_no is null then
    select coalesce(max(display_no), 0) + 1
      into new.display_no
      from public.user_problems
     where user_id = new.user_id;
  end if;
  return new;
end;
$$;

drop trigger if exists user_problems_set_display_no on public.user_problems;
create trigger user_problems_set_display_no
  before insert on public.user_problems
  for each row execute function public.set_user_problem_display_no();


-- ------------------------------------------------------------
-- 5. RLS（本人の行のみ・全操作可）
-- ------------------------------------------------------------
alter table public.user_categories enable row level security;
alter table public.user_problems   enable row level security;

drop policy if exists "own categories" on public.user_categories;
create policy "own categories" on public.user_categories
  for all
  using      (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 問題は「本人の行」であることに加え、
-- category_id が「本人のカテゴリ」であることも書き込み時に検証する。
-- （user_id だけを見ると、他人のカテゴリIDを指定した問題を作れてしまうため）
-- CHECK 制約ではなく RLS の with check に置くのは、CHECK が参照先の変更で再検証されないため。
drop policy if exists "own problems" on public.user_problems;
create policy "own problems" on public.user_problems
  for all
  using      (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and (
      category_id is null
      or exists (
        select 1 from public.user_categories c
         where c.id = category_id
           and c.user_id = auth.uid()
      )
    )
  );


-- ------------------------------------------------------------
-- 6. GRANT
--    ★ RLS ポリシーだけでは不十分。GRANT が無いと 403 が返る
--      （CLAUDE.md「Supabase の知見」参照）
-- ------------------------------------------------------------
grant select, insert, update, delete on public.user_categories to authenticated;
grant select, insert, update, delete on public.user_problems   to authenticated;


-- ============================================================
-- 追加分（2026-07-28）
--   ★ 既に上のテーブルを作成済みの場合はこれを実行する。
--     新規に作る場合は上の CREATE TABLE に含まれているので不要。
--
--   足さなかった列と、その理由:
--     - section  … category_id と二重管理になる。出題時に u:<category_id> として導出する
--     - image    … レガシー列（旧 /samplequestions/... 形式）。現行は question_image_url
--     - reviewed … 公式問題の校正管理用フラグ。自作問題では用途がないため（2026-07-28 判断）
-- ============================================================

alter table public.user_problems
  add column if not exists question_image_url text,
  add column if not exists disabled boolean not null default false;


-- ============================================================
-- セキュリティレビューの対応（2026-07-28）
--   ★ 既にテーブルを作成済みの場合はこれを実行する。
--     新規に作る場合は上の定義に反映済みなので不要。
-- ============================================================

-- (1) search_path の固定（Supabase リンターの function_search_path_mutable 対策）
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- (2) category_id が「本人のカテゴリ」であることを書き込み時に検証する
drop policy if exists "own problems" on public.user_problems;
create policy "own problems" on public.user_problems
  for all
  using      (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and (
      category_id is null
      or exists (
        select 1 from public.user_categories c
         where c.id = category_id
           and c.user_id = auth.uid()
      )
    )
  );

-- (3) 文字数の上限（将来ほかのユーザーへ開放したときの防御）
--     制約に if not exists は使えないので、先に drop してから付け直す
alter table public.user_categories drop constraint if exists user_categories_name_len;
alter table public.user_categories
  add constraint user_categories_name_len check (char_length(name) between 1 and 100);

alter table public.user_problems drop constraint if exists user_problems_title_len;
alter table public.user_problems
  add constraint user_problems_title_len check (char_length(title) <= 200);


-- ============================================================
-- 表示用の連番（2026-07-28 追加）
--   ★ 既にテーブルを作成済みの場合はこれを実行する。
--     新規に作る場合は上の定義に反映済みなので不要。
--
--   uuid は画面に出すと読めないため、ユーザーごとの連番を別に持つ。
--   全ユーザー通しにしないのは、他人の作成で番号が飛ぶのを避けるため
--   （一意性は uuid の主キーが担保している）。
-- ============================================================

alter table public.user_problems add column if not exists display_no int;

create or replace function public.set_user_problem_display_no()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.display_no is null then
    select coalesce(max(display_no), 0) + 1
      into new.display_no
      from public.user_problems
     where user_id = new.user_id;
  end if;
  return new;
end;
$$;

drop trigger if exists user_problems_set_display_no on public.user_problems;
create trigger user_problems_set_display_no
  before insert on public.user_problems
  for each row execute function public.set_user_problem_display_no();

-- 既存行に作成順で採番する
with numbered as (
  select id, row_number() over (partition by user_id order by created_at) as n
    from public.user_problems
)
update public.user_problems p
   set display_no = numbered.n
  from numbered
 where p.id = numbered.id
   and p.display_no is null;


-- ============================================================
-- 一般公開の準備（2026-07-28）
--   ★ ここから下を実行すると、my問題集が「ログイン済みなら誰でも使える」前提の
--     防御に切り替わる。上限はすべて DB 側で強制する。
--
--   なぜ DB 側なのか:
--     anon キーは公開されているので、REST を直接叩けば insert できる。
--     アプリのUIで止めても防御にならない（UIは「残り N 問」の案内として二重に持つ）。
--
--   上限（docs/user-problems-plan.md「一般公開の方針」）:
--     問題 20 / カテゴリ 5 / 解説 200字 / 注釈 200字
--   ★ 数値を変えるときは下の関数ではなくポリシー側の定数を直す（2箇所ある）。
-- ============================================================

-- ------------------------------------------------------------
-- (1) 件数を数える関数
--
--     ★ security definer が必須。
--       RLS ポリシーの中で同じテーブルを select すると、その副問い合わせにも
--       RLS が適用されて【無限再帰】になる。security definer は所有者権限で
--       動くため RLS を迂回でき、既存の public.is_admin() と同じ手口。
-- ------------------------------------------------------------
create or replace function public.my_user_problem_count()
returns int language sql security definer set search_path = '' stable as $$
  select count(*)::int from public.user_problems where user_id = auth.uid();
$$;

create or replace function public.my_user_category_count()
returns int language sql security definer set search_path = '' stable as $$
  select count(*)::int from public.user_categories where user_id = auth.uid();
$$;

-- 関数は誰でも呼べるが、数えるのは常に「呼んだ本人のぶん」なので他人の情報は漏れない
grant execute on function public.my_user_problem_count()  to authenticated;
grant execute on function public.my_user_category_count() to authenticated;


-- ------------------------------------------------------------
-- (2) 件数上限を RLS に入れる
--
--     ★ for all のままでは駄目。
--       with check は INSERT と UPDATE の両方に効くため、ちょうど上限に達した状態で
--       既存の問題を編集できなくなる（count < 20 が false になる）。
--       INSERT だけを分離し、件数条件はそこにだけ置く。
-- ------------------------------------------------------------
drop policy if exists "own problems" on public.user_problems;

create policy "own problems read" on public.user_problems
  for select using (auth.uid() = user_id);

create policy "own problems delete" on public.user_problems
  for delete using (auth.uid() = user_id);

create policy "own problems update" on public.user_problems
  for update
  using      (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and (
      category_id is null
      or exists (
        select 1 from public.user_categories c
         where c.id = category_id and c.user_id = auth.uid()
      )
    )
  );

create policy "own problems insert" on public.user_problems
  for insert
  with check (
    auth.uid() = user_id
    and (
      category_id is null
      or exists (
        select 1 from public.user_categories c
         where c.id = category_id and c.user_id = auth.uid()
      )
    )
    and public.my_user_problem_count() < 20     -- ★ 問題数の上限
  );


drop policy if exists "own categories" on public.user_categories;

create policy "own categories read" on public.user_categories
  for select using (auth.uid() = user_id);

create policy "own categories delete" on public.user_categories
  for delete using (auth.uid() = user_id);

create policy "own categories update" on public.user_categories
  for update
  using      (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "own categories insert" on public.user_categories
  for insert
  with check (
    auth.uid() = user_id
    and public.my_user_category_count() < 5     -- ★ カテゴリ数の上限
  );


-- ------------------------------------------------------------
-- (3) 文字数の上限
--     既存行が上限を超えていると ALTER が失敗する。
--     その場合は下の「既存データの確認」で該当行を直してから実行すること
-- ------------------------------------------------------------
alter table public.user_problems drop constraint if exists user_problems_explanation_len;
alter table public.user_problems
  add constraint user_problems_explanation_len check (char_length(explanation) <= 200);

alter table public.user_problems drop constraint if exists user_problems_note_len;
alter table public.user_problems
  add constraint user_problems_note_len check (char_length(note) <= 200);


-- ------------------------------------------------------------
-- (4) 検証
-- ------------------------------------------------------------
-- 既存データが新しい上限に収まっているか（0件なら (3) をそのまま実行できる）
--
-- select id, display_no, char_length(explanation) as exp_len, char_length(note) as note_len
--   from public.user_problems
--  where char_length(explanation) > 200 or char_length(note) > 200;

-- 上限を超えているユーザー（既存行は消えない。増やせなくなるだけ）
--
-- select user_id, count(*) from public.user_problems  group by user_id having count(*) > 20;
-- select user_id, count(*) from public.user_categories group by user_id having count(*) > 5;

-- ポリシーが差し替わったか（user_problems は4件・user_categories も4件になること）
--
-- select tablename, policyname, cmd
--   from pg_policies
--  where schemaname = 'public'
--    and tablename in ('user_categories', 'user_problems')
--  order by tablename, policyname;

-- ★ 上限が本当に効いているかは【アプリを通さずに】確認すること。
--   UIの無効化だけでは「DB側で止まっているか」が分からない。
--   ログイン後のアクセストークンを使って REST を直接叩き、
--   21件目の insert が 403 / new row violates row-level security policy になることを見る:
--
--   curl -X POST "https://<PROJECT>.supabase.co/rest/v1/user_problems" \
--     -H "apikey: <ANON_KEY>" -H "Authorization: Bearer <ACCESS_TOKEN>" \
--     -H "Content-Type: application/json" \
--     -d '{"user_id":"<YOUR_USER_ID>","title":"上限テスト"}'


-- ============================================================
-- 検証（ここから下は上のDDLとは別に、確認したいときに実行する）
-- ============================================================

-- (1) テーブルと RLS 有効化の確認
--     rowsecurity が両方 true になっていること
--
-- select tablename, rowsecurity
--   from pg_tables
--  where schemaname = 'public'
--    and tablename in ('user_categories', 'user_problems');


-- (2) ポリシーの確認（各テーブル1件ずつ出ること）
--
-- select tablename, policyname, cmd
--   from pg_policies
--  where schemaname = 'public'
--    and tablename in ('user_categories', 'user_problems');


-- (3) GRANT の確認（authenticated に SELECT/INSERT/UPDATE/DELETE が出ること）
--
-- select table_name, privilege_type
--   from information_schema.role_table_grants
--  where grantee = 'authenticated'
--    and table_name in ('user_categories', 'user_problems')
--  order by table_name, privilege_type;


-- (4) 動作確認用のテストデータ投入
--     ★ SQL Editor は service_role で動くため RLS を迂回する。
--       ここでは user_id を明示的に自分のものにする必要がある。
--       下の <YOUR_USER_ID> は (5) で調べた値に置き換えること。
--
-- insert into public.user_categories (user_id, name, sort_order)
-- values ('<YOUR_USER_ID>', 'テストカテゴリ', 0);
--
-- insert into public.user_problems (user_id, category_id, title, tiles, answer, dora, junme)
-- select '<YOUR_USER_ID>', id, 'テスト問題',
--        '["1m","2m","3m","4m","5m","6m","7m","8m","9m","1p","2p","3p","5s","5s"]'::jsonb,
--        '5s', '1z', 9
--   from public.user_categories
--  where user_id = '<YOUR_USER_ID>' and name = 'テストカテゴリ';


-- (5) 自分の user_id を調べる
--
-- select id, email from auth.users where email = 'raguneru1423@gmail.com';


-- (6) 後片付け（テストデータを消すとき）
--
-- delete from public.user_problems   where title = 'テスト問題';
-- delete from public.user_categories where name  = 'テストカテゴリ';


-- ============================================================================
-- 共有リンクのトークン化と、回答の集計（2026-08-04 実行済み）
--
-- 目的:
--   (a) 共有した問題を作者があとから編集しても、配ったURLのまま最新が見えるようにする
--   (b) 共有リンクを開いた人の「切った牌」を集計して見せる
--
-- 設計の要点:
--   - 問題の中身はこれまでどおり user_problems にあり、共有URLは share_token を指すだけ。
--     開く側は api/shared-problem 経由で読む（RLS は閉じたまま・サービスロールキーを使う）。
--     「トークン一致の1行だけ返す」は RLS では安全に書けないため（条件次第で列挙できてしまう）
--   - 集計は行を増やさず answer_tally（jsonb）に持つ。誰が答えたかは記録しない
--   - answer_version は「問題の骨格（手牌・副露・ドラ・状況）のハッシュ」。
--     src/utils/problemKey.js が計算する。**解説やタイトルは含めない**ので、
--     文章を直しても集計は引き継がれ、手牌を変えたときだけ作り直される
-- ============================================================================

alter table public.user_problems add column share_token uuid;
create unique index on public.user_problems (share_token);

alter table public.user_problems add column answer_tally   jsonb not null default '{}'::jsonb;
alter table public.user_problems add column answer_version text;

-- api/ からサービスロールキーで読み書きするために必要。
-- ⚠ service_role は RLS をバイパスするが、GRANT が無ければ **403** で弾かれる
--   （RLS で弾かれた場合は 0 件の正常応答になるので、403 が出たら権限を疑うこと）
grant select, update on public.user_problems to service_role;


-- 回答を1件足して、更新後の集計を返す。
--
-- ★ 1つの文で読み書きするので、同時に回答されても数え落としが起きない
--   （アプリ側で「読んで +1 して書き戻す」とロスト更新になる）
-- ★ p_version が保存済みのものと違えば集計を作り直す
--   ＝ 作者が手牌を変えたら自動リセット、解説だけ直したときは引き継ぐ
create or replace function public.bump_answer_tally(
  p_token   uuid,
  p_version text,
  p_answer  text
)
returns jsonb
language sql
as $$
  update public.user_problems
  set answer_tally = case
        when answer_version is distinct from p_version
          then jsonb_build_object(p_answer, 1)
        else coalesce(answer_tally, '{}'::jsonb)
             || jsonb_build_object(
                  p_answer,
                  coalesce((answer_tally ->> p_answer)::int, 0) + 1
                )
      end,
      answer_version = p_version
  where share_token = p_token
  returning answer_tally;
$$;

-- 匿名ユーザーが直接呼べないようにする（呼ぶのは api/answer.js だけ）
revoke all on function public.bump_answer_tally(uuid, text, text) from public, anon, authenticated;
grant execute on function public.bump_answer_tally(uuid, text, text) to service_role;


-- ---- 検証用 ----------------------------------------------------------------

-- (1) 列が3つとも増えているか
--
-- select column_name, data_type
--   from information_schema.columns
--  where table_name = 'user_problems'
--    and column_name in ('share_token', 'answer_tally', 'answer_version');

-- (2) service_role に GRANT が出ているか（select と update が並べば OK）
--
-- select privilege_type
--   from information_schema.role_table_grants
--  where grantee = 'service_role' and table_name = 'user_problems';

-- (3) 共有中の問題と、その集計を見る
--
-- select display_no, title, share_token, answer_version, answer_tally
--   from public.user_problems
--  where share_token is not null
--  order by display_no;

-- (4) 集計をリセットする（数字が荒らされたとき。生データは持たないのでリセットしか手が無い）
--
-- update public.user_problems
--    set answer_tally = '{}'::jsonb, answer_version = null
--  where share_token = '<トークン>';

-- (5) 共有をやめる（既に配ったリンクを無効にする。トークンを消すだけでよい）
--
-- update public.user_problems set share_token = null where id = '<問題のid>';


-- ============================================================
-- 管理者は問題数の上限を受けない（2026-08-06 実行済み）
--
--   書籍の画像問題を数十問まとめて登録するため、insert ポリシーの件数条件に
--   is_admin() の OR を足した。**一般ユーザーは従来どおり 20 問まで**
--   （limits.js の MAX_PROBLEMS も 20 のまま。管理者だけ UI 側でも上限を出さない）。
--
--   ★ 上限の値そのものを変えるときは limits.js と両方直すこと（片方だけだと
--     「UIでは追加できるのに保存だけ失敗する」等の分かりにくい状態になる）。
-- ============================================================

drop policy if exists "own problems insert" on public.user_problems;

create policy "own problems insert" on public.user_problems
  for insert
  with check (
    auth.uid() = user_id
    and (
      category_id is null
      or exists (
        select 1 from public.user_categories c
         where c.id = category_id and c.user_id = auth.uid()
      )
    )
    -- ★ 管理者（運営者本人）は件数上限の対象外
    and (public.my_user_problem_count() < 20 or public.is_admin())
  );

-- 検証: 管理者で 21 問目を追加できること／一般ユーザーでは 20 問で止まること
--
-- select public.my_user_problem_count(), public.is_admin();


-- ============================================================
-- カンドラ列を追加する（2026-09-27）
--
--   kan_dora … カンドラ**そのもの**（表示牌ではない）の配列。例 '["5m","2z"]'
--              無い＝ null。牌譜から取り込んだ問題で、その局面までにカンが入っていたときだけ値を持つ。
--   ★ problems にも同じ列を足す（problems-schema.sql の 9.）。toDb を共有しているため。
--   ★ 既存の GRANT はテーブル単位なので追加の GRANT は不要。
-- ============================================================

alter table public.user_problems add column if not exists kan_dora jsonb;

-- 検証
--
-- select id, dora, kan_dora from public.user_problems where kan_dora is not null;


-- ============================================================
-- ツモ牌の列を追加する（2026-12-18）
--
--   drawn_tile … 手牌14枚のうち、引いてきた牌の牌コード。無い＝ null。
--   ★ problems にも同じ列を足す（problems-schema.sql の 10.）。toDb を共有しているため。
--   ★ 既存の GRANT はテーブル単位なので追加の GRANT は不要。
--   ★ api/_lib/sharedProblem.js の COLUMNS にもこの列を足している。
--     列が無いまま本番に出すと共有ページが 400 で開けなくなるので、必ず先に実行すること
-- ============================================================

alter table public.user_problems add column if not exists drawn_tile text;

-- 検証
--
-- select id, tiles, drawn_tile from public.user_problems where drawn_tile is not null;
