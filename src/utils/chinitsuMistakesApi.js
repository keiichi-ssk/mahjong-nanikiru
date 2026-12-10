// メンチン何切る「過去に間違えた問題」の読み書き（ログインした人だけ）。
//
// ⚠️ chinitsu.html は認証不要・軽量の公開ページなので、Supabase は最初の読み込みに含めない。
//    lib/supabase.js はここで import() して遅れて読み込む（静的 import に変えないこと）。
//    ログイン状態は本体（座学する麻雀）と同じサイトなので、ブラウザに残っているセッションがそのまま使える。
//
// 書き込みはこのアプリの決まりどおり .select('id') を付け、0行なら失敗として扱う
// （RLS で弾かれるとエラーではなく「0行の正常応答」が返るため）。
import { handToMistakeKey, rowsToMistakes } from './chinitsuMistakes';

const TABLE = 'chinitsu_mistakes';
const FETCH_LIMIT = 200; // 復習で読み込む最大件数（新しく間違えた順）

let clientPromise = null;
function getClient() {
  if (!clientPromise) {
    clientPromise = import('../lib/supabase.js').then(m => m.supabase);
    // 読み込みに失敗したら次回やり直せるようにする
    clientPromise.catch(() => { clientPromise = null; });
  }
  return clientPromise;
}

// ログインしていれば true。Supabase が読み込めない・セッションが無いときは false
export async function isSignedIn() {
  try {
    const supabase = await getClient();
    const { data } = await supabase.auth.getSession();
    return Boolean(data?.session?.user);
  } catch {
    return false;
  }
}

// 自分の記録を新しく間違えた順に返す [{ id, hand }]
export async function fetchMistakes() {
  const supabase = await getClient();
  const { data, error } = await supabase
    .from(TABLE)
    .select('id, hand')
    .order('missed_at', { ascending: false })
    .limit(FETCH_LIMIT);
  if (error) throw error;
  return rowsToMistakes(data);
}

// 1問記録する。同じ手牌がすでにあれば「間違えた日時」だけ更新する。保存した { id, hand } を返す
export async function saveMistake(hand) {
  const supabase = await getClient();
  const { data, error } = await supabase
    .from(TABLE)
    .upsert(
      { hand: handToMistakeKey(hand), missed_at: new Date().toISOString() },
      { onConflict: 'user_id,hand' },
    )
    .select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw new Error('記録できませんでした（0行）');
  return { id: data[0].id, hand };
}

export async function deleteMistake(id) {
  const supabase = await getClient();
  const { data, error } = await supabase.from(TABLE).delete().eq('id', id).select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw new Error('消せませんでした（0行）');
}
