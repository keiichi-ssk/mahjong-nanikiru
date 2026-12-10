import { useState, useEffect } from 'react';
import TileButton from './TileButton';
import ChinitsuAnswerInput from './ChinitsuAnswerInput';
import ChinitsuAnswerResult from './ChinitsuAnswerResult';
import { ChinitsuRulesButton } from './ChinitsuRules';
import ShareButton from './ShareButton';
import { generateChinitsuHand, evaluateAnswer } from '../utils/chinitsuUtils';
import { saveChinitsuRound, loadChinitsuRound } from '../utils/chinitsuStorage';
import { useChinitsuKeys } from '../utils/chinitsuKeys';
import { decodeHandParam, buildShareUrl } from '../utils/chinitsuShare';
import { track, EVENTS } from '../utils/analytics';
import { useChinitsuAboutVisible } from '../utils/useChinitsuAboutVisible';

// スーツ選択は各スーツの5の牌を代表としてボタン表示する
const SUITS = [
  { code: 'm', tile: '5m' },
  { code: 'p', tile: '5p' },
  { code: 's', tile: '5s' },
];

function loadSuit() {
  const stored = localStorage.getItem('chinitsuSuit');
  return SUITS.some(s => s.code === stored) ? stored : 'p';
}

function newRound(suit) {
  return { hand: generateChinitsuHand(suit), discardedIndex: null, selectedWaits: new Set() };
}

// 初期手牌の優先順位: シェアURLの ?q= パラメータ → sessionStorage の復元 → ランダム生成
function initialRound() {
  const param = new URLSearchParams(window.location.search).get('q');
  const sharedHand = param ? decodeHandParam(param) : null;
  if (sharedHand) return { hand: sharedHand, discardedIndex: null, selectedWaits: new Set() };
  return loadChinitsuRound() ?? newRound(loadSuit());
}

// 復習で出す1問。mistakeId は「過去に間違えた問題」（DB）から来たときだけ持つ（記録から消すのに使う）
function reviewRound(item) {
  return { hand: item.hand, discardedIndex: null, selectedWaits: new Set(), mistakeId: item.id ?? null };
}

// 復習（review = { source, items: [{ hand, id? }] }）が渡されたときは、
// マウント時点で復習モードを開始した状態にする（空/null なら通常の初期化にフォールバック）。
// effect 内で setState すると cascading render になるため、初期 state で組み立てる
function initialReviewState(review) {
  const items = review?.items ?? [];
  if (items.length === 0) return { round: initialRound(), reviewQueue: null };
  const [first, ...rest] = items;
  return { round: reviewRound(first), reviewQueue: rest };
}


// 清一色トレーニング。毎回ランダム生成した筒子14枚に対し、ツモ／ノーテン／
// （切る牌+待ち牌の指定による）テンパイ、のいずれかを最初から自由に選んで回答する。
// 正誤は chinitsuUtils.js が算出する受け入れ枚数・待ちと照合してその場で判定する
// （DB・Supabaseには一切保存しない、セッション内のみの独立モード）
// onBack 省略時は認証不要の単独公開ページ（chinitsu.html）用として「戻る」ボタンを出さない
// review: 復習で出す問題（null=通常の練習）。source が 'session'＝直前のタイムアタックの誤答、
//   'past'＝過去に間違えた問題（ログインした人だけ・DB）
// onPastReview: 過去に間違えた問題の復習を始める（1問も無い・未ログインなら null）
// onDeleteMistake(id): 過去に間違えた問題を記録から消す（Promise。失敗したら reject）
export default function ChinitsuTrainer({
  onBack, onTimeAttack, review = null, pastMistakeCount = 0, onPastReview = null, onDeleteMistake,
}) {
  const reviewMode = review?.source === 'past' ? 'past_review' : 'review';
  // 出題スーツ(m/p/s)。localStorageに保存して次回以降も維持する
  const [suit, setSuit] = useState(loadSuit);
  // ページ下の「メンチン何切るについて」は練習モード（出題画面）では出さない
  useChinitsuAboutVisible(false);
  // ルールのダイアログ。練習モードに入ったときは自動で開く（タイムアタックと同じ）。
  // 開いている間はキー操作を止める（裏の手牌が選ばれないように）
  const [rulesOpen, setRulesOpen] = useState(true);
  // 一度閉じたら、次に開いたときのボタンは「スタート」ではなく「再開する」
  const [rulesSeen, setRulesSeen] = useState(false);
  function handleRulesOpenChange(open) {
    setRulesOpen(open);
    if (!open) setRulesSeen(true);
  }
  // review が渡されたときは復習モードで開始した状態を初期 state として組む
  const initial = useState(() => initialReviewState(review))[0];
  const [round, setRound] = useState(initial.round);

  // リロードしても同じ手牌が続くよう、現在の1問を都度保存する
  // 過去の問題の履歴（回答済み・未回答スキップの両方を含む）。「← 前の問題」で遡って
  // 閲覧でき、未回答のまま遡った問題はその場で回答もできる（成績・復習リストにも反映）。
  // 履歴はメモリ内のみ（リロードで消える）・最大 HISTORY_MAX 問
  const [history, setHistory] = useState([]); // {hand, discardedIndex, selectedWaits, result} の配列
  const [historyPos, setHistoryPos] = useState(null); // null=現在の問題を表示中。数値なら履歴の閲覧位置
  const [liveSnapshot, setLiveSnapshot] = useState(null); // 履歴閲覧中に退避しておく「現在の問題」

  // 履歴閲覧中はsessionStorageを上書きしない（リロード復元は常に「現在の問題」）
  useEffect(() => {
    if (historyPos === null) saveChinitsuRound(round);
  }, [round, historyPos]);

  // 練習モードを開いたことを送る。復習で来た場合は別モードとして数える
  // （review＝直前のタイムアタックの誤答／past_review＝過去に間違えた問題）。
  // モードを移る・復習を始めると再マウントされるので実質1回だけ送られる
  useEffect(() => {
    track(EVENTS.drillStart, { mode: review ? reviewMode : 'practice' });
  }, [review, reviewMode]);

  // シェアURLから開いた場合、?q= は初期手牌として消費済みなのでURLから取り除く
  // （残したままだと「次の問題」以降にリロードしたとき再びシェア手牌に戻ってしまう）
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('q')) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('q');
    window.history.replaceState(null, '', url);
  }, []);
  const [result, setResult] = useState(null);
  const [tally, setTally] = useState({ correct: 0, total: 0 });
  // reviewQueue: null = 通常のランダム出題。配列なら復習モード（現在の1問の後に控えている手牌の残り）
  const [reviewQueue, setReviewQueue] = useState(initial.reviewQueue);
  // 「この問題を記録から消す」の状態。消した id・送信中の id・失敗した id
  const [deletedIds, setDeletedIds] = useState(() => new Set());
  const [deletingId, setDeletingId] = useState(null);
  const [deleteErrorId, setDeleteErrorId] = useState(null);

  async function handleDeleteMistake(id) {
    if (!onDeleteMistake || deletingId) return;
    setDeletingId(id);
    setDeleteErrorId(null);
    try {
      await onDeleteMistake(id);
      setDeletedIds(s => new Set(s).add(id));
    } catch {
      setDeleteErrorId(id);
    } finally {
      setDeletingId(null);
    }
  }

  const { hand, discardedIndex, selectedWaits } = round;
  const answered = result !== null;
  const discarded = discardedIndex != null ? hand[discardedIndex] : null;

  // スーツ切り替え。手牌は再生成せず、同じ数字構成のままスーツだけ置き換える。
  // 数字ベースのソート順は変わらないため discardedIndex はそのまま有効。
  // 回答後（解答パネル表示中）でも、パネル内の牌がズレないよう結果側の牌も置き換える
  function changeSuit(next) {
    if (next === suit) return;
    setSuit(next);
    localStorage.setItem('chinitsuSuit', next);
    const remap = (t) => `${t[0]}${next}`;
    setRound(r => ({
      ...r,
      hand: r.hand.map(remap),
      selectedWaits: new Set([...r.selectedWaits].map(remap)),
    }));
    setResult(res => {
      if (!res) return res;
      const remapped = { ...res };
      if (remapped.bestTiles) remapped.bestTiles = remapped.bestTiles.map(remap);
      if (remapped.bestDiscards) {
        remapped.bestDiscards = remapped.bestDiscards.map(d => ({ tile: remap(d.tile), waits: d.waits.map(remap) }));
      }
      if (remapped.waits) remapped.waits = new Set([...remapped.waits].map(remap));
      if (remapped.actualAnalysis) {
        remapped.actualAnalysis = { ...remapped.actualAnalysis, waits: remapped.actualAnalysis.waits.map(remap) };
      }
      return remapped;
    });
  }

  // 復習モードを抜けて通常の練習出題に戻る
  function exitReview() {
    setReviewQueue(null);
    setRound(newRound(suit));
    setResult(null);
  }

  function selectDiscard(index) {
    if (answered) return;
    setRound(r => ({ ...r, discardedIndex: index }));
  }

  function toggleWait(tile) {
    if (answered) return;
    setRound(r => {
      const next = new Set(r.selectedWaits);
      next.has(tile) ? next.delete(tile) : next.add(tile);
      return { ...r, selectedWaits: next };
    });
  }

  // Backspace 用の取り消し。待ちが1枚以上あれば最後に選んだ1枚を、無ければ切る牌の選択を取り消す
  // （どちらを取り消すかの判定は chinitsuKeys.js が持つ）
  function undoWait() {
    if (answered) return;
    setRound(r => {
      const next = new Set(r.selectedWaits);
      const last = [...next].pop();
      if (last !== undefined) next.delete(last);
      return { ...r, selectedWaits: next };
    });
  }

  function undoDiscard() {
    if (answered) return;
    setRound(r => ({ ...r, discardedIndex: null }));
  }

  // 回答（ツモ／ノーテン／テンパイ）を評価し、結果表示・成績へ反映する。
  // 判定と結果生成は evaluateAnswer（純粋関数）が担い、ここは副作用の配線だけ。
  // 復習モードの手牌はメモリ上の reviewQueue で管理し、正誤に関わらず goNext で先へ進む
  function submitAnswer(action) {
    if (answered) return;
    if (action === 'tenpai' && (!discarded || selectedWaits.size === 0)) return;
    const res = evaluateAnswer(hand, action, discarded, selectedWaits);
    track(EVENTS.drillAnswer, {
      mode: reviewQueue !== null ? reviewMode : 'practice',
      correct: res.isCorrect,
    });
    setResult(res);
    setTally(t => ({ correct: t.correct + (res.isCorrect ? 1 : 0), total: t.total + 1 }));
  }

  // 解答パネル（正解・不正解ボックス）4種すべての末尾に共通で入れるシェアボタン
  const shareButton = (
    <ShareButton href={buildShareUrl(hand)}>この問題をシェア</ShareButton>
  );

  const HISTORY_MAX = 50;

  function snapshotCurrent() {
    return { hand, discardedIndex, selectedWaits, result };
  }

  function loadEntry(entry) {
    setRound({ hand: entry.hand, discardedIndex: entry.discardedIndex, selectedWaits: entry.selectedWaits });
    setResult(entry.result);
  }

  // 表示中の内容（履歴上で回答した場合の結果を含む）を履歴の現在位置に書き戻す
  function writeBackToHistory(pos) {
    const snapshot = snapshotCurrent();
    setHistory(h => h.map((e, i) => (i === pos ? snapshot : e)));
  }

  const canGoPrev = historyPos === null ? history.length > 0 : historyPos > 0;

  function goPrev() {
    if (!canGoPrev) return;
    if (historyPos === null) {
      setLiveSnapshot(snapshotCurrent());
      loadEntry(history[history.length - 1]);
      setHistoryPos(history.length - 1);
    } else {
      writeBackToHistory(historyPos);
      loadEntry(history[historyPos - 1]);
      setHistoryPos(historyPos - 1);
    }
  }

  function goNext() {
    // 履歴閲覧中: 1つ先へ。最新まで来たら退避しておいた「現在の問題」に復帰する
    if (historyPos !== null) {
      writeBackToHistory(historyPos);
      if (historyPos < history.length - 1) {
        loadEntry(history[historyPos + 1]);
        setHistoryPos(historyPos + 1);
      } else {
        loadEntry(liveSnapshot);
        setLiveSnapshot(null);
        setHistoryPos(null);
      }
      return;
    }
    // 現在の問題を（未回答スキップも含めて）履歴に積んでから次の問題へ
    setHistory(h => {
      const next = [...h, snapshotCurrent()];
      if (next.length > HISTORY_MAX) next.shift();
      return next;
    });
    if (reviewQueue !== null && reviewQueue.length > 0) {
      const [nextItem, ...rest] = reviewQueue;
      setReviewQueue(rest);
      setRound(reviewRound(nextItem));
    } else {
      setReviewQueue(null);
      setRound(newRound(suit));
    }
    setResult(null);
  }

  // キーボード操作（マウス操作と同じコールバックを呼ぶだけ。割り当ては chinitsuKeys.js）
  useChinitsuKeys({
    enabled: !rulesOpen,
    answered,
    hasDiscard: discardedIndex != null,
    waitCount: selectedWaits.size,
    handDigits: hand.map(t => Number(t[0])),
    onDiscard: digit => selectDiscard(hand.findIndex(t => Number(t[0]) === digit)),
    onWait: digit => toggleWait(`${digit}${hand[0][1]}`),
    onTsumo: () => submitAnswer('tsumo'),
    onNoten: () => submitAnswer('noten'),
    onSubmit: () => submitAnswer('tenpai'),
    onNext: goNext,
    onUndoWait: undoWait,
    onUndoDiscard: undoDiscard,
  });

  return (
    <div className="problem-view">
      <div className="problem-header">
        {onBack ? (
          <button className="btn-back" onClick={onBack}>← 戻る</button>
        ) : (
          <span />
        )}
        <div className="problem-header-right">
          <span className="problem-counter">正解 {tally.correct} / {tally.total}問</span>
        </div>
      </div>

      {/* ルールは常に出さず「ルール」ボタンからダイアログで開く（タイムアタック中と同じ部品） */}
      <div className="chinitsu-rules-header">
        <ChinitsuRulesButton
          open={rulesOpen}
          onOpenChange={handleRulesOpenChange}
          actionLabel={rulesSeen ? '再開する' : 'スタート'}
        />
        {reviewQueue === null && historyPos === null && (
          <div className="chinitsu-suit-tabs" role="group" aria-label="出題するスーツ">
            {SUITS.map(({ code, tile }) => (
              <TileButton
                key={code}
                tile={tile}
                onClick={() => changeSuit(code)}
                state={suit === code ? 'selected' : null}
              />
            ))}
          </div>
        )}
      </div>

      {/* 常に1行分の高さを確保する（履歴閲覧・復習の出入りで画面全体が上下に動くのを防ぐ） */}
      <p className="chinitsu-review-status">
        {reviewQueue !== null
          ? `${review?.source === 'past' ? '過去に間違えた問題を' : ''}復習中（残り${reviewQueue.length + 1}問）`
          : historyPos !== null
            ? `過去の問題を表示中（${historyPos + 1}/${history.length}）`
            : ' '}
      </p>

      <ChinitsuAnswerInput
        hand={hand}
        discardedIndex={discardedIndex}
        selectedWaits={selectedWaits}
        answered={answered}
        onSelectDiscard={selectDiscard}
        onToggleWait={toggleWait}
        onTsumo={() => submitAnswer('tsumo')}
        onNoten={() => submitAnswer('noten')}
        onSubmit={() => submitAnswer('tenpai')}
      />

      {answered && (
        <ChinitsuAnswerResult result={result} discarded={discarded} footer={shareButton} />
      )}

      {/* 過去に間違えた問題の復習中だけ、表示中の問題を記録から消せる（正解しても自動では消さない） */}
      {reviewQueue !== null && round.mistakeId && (
        <div className="chinitsu-mistake-delete-row">
          {deletedIds.has(round.mistakeId) ? (
            <span className="chinitsu-mistake-note">記録から消しました</span>
          ) : (
            <button
              className="chinitsu-mistake-delete-btn"
              onClick={() => handleDeleteMistake(round.mistakeId)}
              disabled={deletingId === round.mistakeId}
            >
              {deletingId === round.mistakeId ? '消しています…' : 'この問題を記録から消す'}
            </button>
          )}
          {deleteErrorId === round.mistakeId && (
            <span className="chinitsu-mistake-note chinitsu-mistake-note--error">
              消せませんでした。時間をおいてお試しください。
            </span>
          )}
        </div>
      )}

      <div className="problem-nav">
        {reviewQueue === null && (
          <button className="btn-nav" onClick={goPrev} disabled={!canGoPrev}>
            ← 前の問題
          </button>
        )}
        <button className="btn-nav btn-nav--finish" onClick={goNext}>
          次の問題 →
        </button>
      </div>

      {historyPos === null && (
        reviewQueue !== null ? (
          // 復習モード: 練習モードへ戻る／タイムアタックへ を横並びで表示（周囲に合わせ全幅）
          <div className="chinitsu-ta-actions chinitsu-ta-actions--full">
            <button className="chinitsu-review-btn" onClick={exitReview}>練習モード</button>
            <button className="chinitsu-timeattack-btn" onClick={onTimeAttack}>タイムアタック</button>
          </div>
        ) : (
          <>
            <button className="chinitsu-timeattack-btn" onClick={onTimeAttack}>
              タイムアタック（90秒）
            </button>
            {onPastReview && (
              <button className="chinitsu-review-btn" onClick={onPastReview}>
                過去に間違えた問題を復習（{pastMistakeCount}問）
              </button>
            )}
          </>
        )
      )}
    </div>
  );
}
