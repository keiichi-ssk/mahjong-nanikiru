// 出題画面で問題をどう見せるかの判定（純粋関数・DOM/React 非依存）。
// api/（OGPカード）からも読まれるので、import には拡張子を付ける
import { windAt } from './problemConstants.js';
import { callFromOf } from './callUtils.js';
// ProblemView にベタ書きすると条件が散らばるので、ここに集約する。

/**
 * 麻雀卓の形（BoardView）で出題するか。
 *
 * 判定の材料:
 *   - 問題画像つき … **盤面を出さない**（2026-08-06）。画像そのものが局面を示しているので、
 *     卓を並べると同じ情報が二重になり、画面も無駄に縦長になる。
 *     ※ 共有先には画像を渡さない仕様（api/_lib/sharedProblem.js）なので、
 *       共有ページでは画像なしの問題として扱われ、従来どおり盤面が出る
 *   - 自作問題（my問題集）… 作問画面が盤面なので、出題も同じ見え方に揃える
 *   - 公式問題 … 管理画面の「盤面で出題」（problems.board_view）を立てた問題だけ
 *
 * 盤面には局・巡目・ドラ・点数・各家の河が含まれるため、
 * 卓を出すときは従来のヘッダー表示（problem-info-row / ScoreDisplay / 他家の捨て牌）を出さない。
 * どちらを出すかが1箇所で決まるよう、判定はこの関数だけが持つこと。
 */
export function usesBoardView(problem) {
  if (!problem) return false;
  if (problem.questionImageUrl) return false;
  return !!(problem.isUserProblem || problem.boardView);
}

/**
 * 状況表示（局・自風・巡目・ドラ表示牌・点数）を出すか。
 *
 * 問題画像がある問題では出さない（2026-08-06）。画像に卓がそのまま写っていて
 * ドラも点数もその中にあるため、周りに同じ情報を並べても読む場所が増えるだけになる。
 * 盤面（usesBoardView）を出さないのと同じ理由。
 *
 * 対象は ProblemView の problem-info-row（状況テキスト＋ドラ表示牌）と ScoreDisplay。
 * **条件をコンポーネントに書き戻さないこと。**
 */
export function showsSituation(problem) {
  if (!problem) return false;
  return !problem.questionImageUrl;
}

/**
 * 出題時にスーツ（m/p/s）をランダムに入れ替えるか。
 *
 * 置換するのは公式問題だけ。次の3つは置換しない:
 *   - 自作問題（my問題集）… **実戦の局面を切り取って議論するためのもの**なので、
 *     元の牌姿からずらしてはいけない（2026-07-29 追加）。Xでの共有も同じ理由で置換しない
 *     —— ProblemView は置換後の問題をそのまま共有するので、ここを false にすれば
 *     出題画面・シェア・共有ページ（share.html）・OGPカードの牌姿が一致する
 *   - 問題画像付き … 画像の中の牌と食い違うため
 *   - 旧 image-quiz … 同上（DB移行済み。未移行データの保険）
 *
 * 公式問題（書籍の問題）は暗記防止が目的なので置換を続ける。
 * **判定はこの関数だけが持つこと**（ProblemView に条件を書き戻さない）。
 */
export function usesSuitRemap(problem) {
  if (!problem) return false;
  if (problem.isUserProblem) return false;
  if (problem.questionImageUrl) return false;
  if ((problem.problemType ?? 'default') === 'image-quiz') return false;
  return true;
}

// ツモ牌を右端に離して見せる問題タイプ（手牌から1枚を選ぶ・手牌を見て判断するもの）。
// 鳴き系は他家の打牌に対する問題で手牌が13枚なので、ツモ牌は無い
const DRAWN_TILE_TYPES = ['default', 'image-quiz', 'riichi-judgment', 'betaori'];

/**
 * 表示に使うツモ牌。出さない場合は null。
 * 手牌に無い牌や、ツモの直後ではない枚数（14 − 3×副露数 以外）の手牌では出さない。
 * **条件をコンポーネントに書き戻さないこと。**
 */
export function drawnTileOf(problem) {
  const tile = problem?.drawnTile;
  const tiles = problem?.tiles ?? [];
  if (!tile || !tiles.includes(tile) || tiles.length % 3 !== 2) return null;
  return DRAWN_TILE_TYPES.includes(problem.problemType ?? 'default') ? tile : null;
}

/**
 * 手牌を「理牌した残り」と「ツモ牌」に分ける。index は元の tiles での位置
 * （管理画面の盤面がクリックした牌を消すのに使う）。
 * 同じ牌が複数あるときは最後の1枚をツモ牌にする。drawnTile が null なら全部 hand。
 */
export function splitHand(tiles = [], drawnTile = null) {
  const items = tiles.map((tile, index) => ({ tile, index }));
  const at = drawnTile ? tiles.lastIndexOf(drawnTile) : -1;
  if (at < 0) return { hand: items, drawn: null };
  return { hand: items.filter(x => x.index !== at), drawn: items[at] };
}

// 出た牌を河の中で強調する問題タイプ（「出た牌」を別の行に出していたもの）
const CALLED_DISCARD_TYPES = ['naki-judgment', 'naki-timing'];

/**
 * 鳴き問題で、出た牌が河のどこにあるか。{ player: 風, index: 河の何枚目 } か null。
 * 切った人（callFromOf）の河の最後の牌が出た牌と一致するときだけ返す。
 * null のとき（河を入力していない問題など）は、出題画面が従来の「〇〇が切った牌」の行を出す。
 * **条件をコンポーネントに書き戻さないこと。**
 */
export function calledDiscardSpot(problem) {
  if (!problem?.discardedTile || !problem.jikaze) return null;
  if (!CALLED_DISCARD_TYPES.includes(problem.problemType)) return null;
  const player = windAt(problem.jikaze, callFromOf(problem));
  const od = (problem.otherDiscards ?? []).find(x => x?.player === player);
  const index = (od?.tiles?.length ?? 0) - 1;
  return index >= 0 && od.tiles[index] === problem.discardedTile ? { player, index } : null;
}
