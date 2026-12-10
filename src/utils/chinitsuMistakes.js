// メンチン何切る「過去に間違えた問題」の DB 行 ⇔ 手牌の変換（純粋関数・Supabase 非依存）。
// 読み書きの本体は chinitsuMistakesApi.js（Supabase を遅れて読み込む側）。
// テーブルは docs/chinitsu-mistakes-schema.sql の chinitsu_mistakes。
import { encodeHandParam, decodeHandParam } from './chinitsuShare';

// 手牌（牌コード14枚の配列）→ DB の hand 列（共有URLと同じ 1123455678999p 形式）
export function handToMistakeKey(hand) {
  return encodeHandParam(hand);
}

// DB の行の配列 → 復習で使う形 [{ id, hand }]。
// hand 列が不正な行（形式違い・同じ牌が5枚以上）は捨てる。並び順は受け取った順のまま
export function rowsToMistakes(rows) {
  if (!Array.isArray(rows)) return [];
  const list = [];
  for (const row of rows) {
    if (!row || typeof row.id !== 'string') continue;
    const hand = decodeHandParam(row.hand);
    if (hand) list.push({ id: row.id, hand });
  }
  return list;
}

// 保存に成功した1件を手元の一覧に反映する。同じ手牌がすでにあれば取り除いてから先頭に置く
// （DB 側も同じ手牌は1行だけで、間違えた日時を更新する＝新しく間違えた順の先頭に来る）
export function addMistakeToList(list, mistake) {
  const key = handToMistakeKey(mistake.hand);
  return [mistake, ...list.filter(m => handToMistakeKey(m.hand) !== key)];
}

export function removeMistakeFromList(list, id) {
  return list.filter(m => m.id !== id);
}
