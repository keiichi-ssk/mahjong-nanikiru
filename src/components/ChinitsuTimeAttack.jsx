import { useState, useEffect, useEffectEvent, useRef } from 'react';
import ChinitsuAnswerInput from './ChinitsuAnswerInput';
import ChinitsuAnswerResult from './ChinitsuAnswerResult';
import ChinitsuLeaderboard from './ChinitsuLeaderboard';
import { ChinitsuRuleList, ChinitsuRulesButton } from './ChinitsuRules';
import ShareButton from './ShareButton';
import { generateChinitsuHand, evaluateAnswer } from '../utils/chinitsuUtils';
import { buildTimeAttackShareUrl } from '../utils/chinitsuShare';
import { fetchTodayRanking, submitScore } from '../utils/leaderboardApi';
import { rankForScore, MAX_NAME_LENGTH } from '../utils/leaderboardUtils';
import { track, EVENTS } from '../utils/analytics';
import { useChinitsuKeys } from '../utils/chinitsuKeys';
import { useChinitsuAboutVisible } from '../utils/useChinitsuAboutVisible';

// 前回入力したニックネームを localStorage から復元する（任意入力・公開ページでも動く）
const PLAYER_NAME_KEY = 'chinitsuPlayerName';
function loadPlayerName() {
  if (typeof localStorage === 'undefined') return '';
  try {
    return localStorage.getItem(PLAYER_NAME_KEY) || '';
  } catch {
    return '';
  }
}

// メンチン何切る タイムアタックモード。90秒の持ち時間で正答数を競う独立モード。
// - タイマーは「回答中」（問題表示中〜回答確定まで）だけ進む。解答パネル表示中・次問への遷移中は停止する
// - 正解 → 正答数+1、誤答 → このセッションの誤答リストに追加（終了後にそのまま復習できる）。どちらも終了せず次の問題へ
// - 回答後は通常モードと同じ解答パネル（解説）を表示し、ユーザーが「次の問題へ」で進める（この間タイマー停止）
// - 90秒（回答中の累計）を使い切ったら終了。進行中の問題は正答数に数えず、誤答と同じく復習の対象にする
//   （「← 終了」で自分からやめたときの問題は対象にしない）
// - ログインしていれば、誤答・時間切れの問題を「過去に間違えた問題」として DB に記録する（onMistake）
// 通常モード（ChinitsuTrainer）とは状態を共有せず、sessionStorage 保存もしない（一発勝負・リロードで消える）

const TOTAL_MS = 90 * 1000; // 持ち時間90秒
const SUIT_CODES = ['m', 'p', 's'];

function randomSuit() {
  return SUIT_CODES[Math.floor(Math.random() * SUIT_CODES.length)];
}

function newRound() {
  // タイムアタックは毎問スーツもランダム（難易度と見た目の変化を出す）
  return { hand: generateChinitsuHand(randomSuit()), discardedIndex: null, selectedWaits: new Set() };
}

function formatTime(ms) {
  const totalSec = Math.ceil(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

// signedIn: null=確認中 / false=未ログイン / true=ログイン済み（過去に間違えた問題を記録できる）
// onMistake(hand): 間違えた問題を記録する（Promise。失敗したら reject）
// onPastReview: 過去に間違えた問題の復習を始める（1問も無いときは null）
export default function ChinitsuTimeAttack({
  onBack, onPractice, onReview, signedIn = null, onMistake, pastMistakeCount = 0, onPastReview = null,
}) {
  const [phase, setPhase] = useState('ready'); // 'ready' | 'playing' | 'finished'
  const [round, setRound] = useState(newRound);
  const [result, setResult] = useState(null); // null=回答中。judge結果オブジェクトなら解答パネル表示中（タイマー停止）
  const [score, setScore] = useState(0);
  const [remainingMs, setRemainingMs] = useState(TOTAL_MS);
  // このセッション（今回のタイムアタック）で誤答した手牌。終了後の復習はこれだけを対象にする。
  // 永続化せず、次のゲーム開始でリセットする（＝直前のタイムアタックの誤答のみ復習）
  const [missedHands, setMissedHands] = useState([]);
  // 今回のゲームで「過去に間違えた問題」への記録に失敗したものがあれば true（結果画面に1行出す）
  const [saveFailed, setSaveFailed] = useState(false);

  // 誤答・時間切れの問題を、今回の復習リストに足し、ログインしていれば DB にも記録する
  function rememberMistake(missedHand) {
    setMissedHands(m => [...m, missedHand]);
    onMistake?.(missedHand)?.catch(() => setSaveFailed(true));
  }

  // デイリーランキング（結果画面で表示・登録）
  const [playerName, setPlayerName] = useState(loadPlayerName); // ニックネーム（任意）
  const [honeypot, setHoneypot] = useState('');                 // bot 対策の隠しフィールド（人間は常に空）
  const [ranking, setRanking] = useState([]);
  const [rankingStatus, setRankingStatus] = useState('idle');   // 'idle'|'loading'|'loaded'|'error'
  const [submitStatus, setSubmitStatus] = useState('idle');     // 'idle'|'sending'|'done'|'error'
  const [myEntryId, setMyEntryId] = useState(null);             // 登録した自分の行ID（ハイライト用）

  // 出題中に「ルール」を開いている間は true。タイマーとキー操作を止める
  const [rulesOpen, setRulesOpen] = useState(false);

  const { hand, discardedIndex, selectedWaits } = round;
  // ルールを開いている間は「回答中」とみなさない（＝タイマーが止まり、牌も選べない）
  const answering = phase === 'playing' && result === null && !rulesOpen;

  // ページ下の「メンチン何切るについて」は出題中は隠す（開始前・結果画面だけ出す）
  useChinitsuAboutVisible(phase !== 'playing');
  const discarded = discardedIndex != null ? hand[discardedIndex] : null;

  // タイマー: 「回答中」のときだけ実時間ぶんを減算する（Date.now の差分で正確に計る）。
  // 残り時間は ref にも持ち、interval コールバック内で 0 到達を検知して終了させる
  // （effect 本体で同期的に setState しないための構成）。
  const lastTickRef = useRef(0);
  const remainingRef = useRef(TOTAL_MS);
  // 時間切れの処理。useEffectEvent で包み、タイマーの effect を作り直さずに
  // 常に「いま表示中の手牌」を見られるようにする
  const onTimeUp = useEffectEvent(() => finishGame({ timedOut: true }));
  useEffect(() => {
    if (!answering) return;
    lastTickRef.current = Date.now();
    const id = setInterval(() => {
      // 0 になった後、画面が切り替わる前にもう一度呼ばれても二重に終了させない
      if (remainingRef.current <= 0) return;
      const now = Date.now();
      const delta = now - lastTickRef.current;
      lastTickRef.current = now;
      const next = Math.max(0, remainingRef.current - delta);
      remainingRef.current = next;
      setRemainingMs(next);
      if (next <= 0) onTimeUp();
    }, 100);
    return () => clearInterval(id);
  }, [answering]);

  // 結果画面に入ったら「今日のランキング」を取得する（登録前でも今日のトップを見せて挑戦意欲を促す）。
  // 再挑戦のたびに finished へ戻るので、その都度最新を取り直す。
  // ※ loading への遷移は finishGame()（イベントコールバック）側で行い、effect 本体では
  //   同期 setState をしない（cascading render を避けるため。fetch の結果反映は非同期コールバック）。
  useEffect(() => {
    if (phase !== 'finished') return;
    let cancelled = false;
    fetchTodayRanking()
      .then(list => { if (!cancelled) { setRanking(list); setRankingStatus('loaded'); } })
      .catch(() => { if (!cancelled) setRankingStatus('error'); });
    return () => { cancelled = true; };
  }, [phase]);

  // ゲーム終了（時間切れ／「← 終了」）。結果画面へ移り、ランキングを読み込み中状態にする。
  // 時間切れのときは表示中だった（＝解き終わらなかった）問題を間違えた問題として扱う。
  // タイマーは回答中にしか動かないので、時間切れの時点で表示中の問題は必ず未回答
  function finishGame({ timedOut = false } = {}) {
    if (timedOut) rememberMistake(hand);
    setRanking([]);
    setRankingStatus('loading');
    setPhase('finished');
  }

  // 結果画面に移ったときの最終スコアを送る。
  // finishGame の中で送らないのは、直前の正解ぶんの setScore がまだ反映されておらず
  // 1点ずれることがあるため（描画が終わった時点の score を見る）。
  const finishSentRef = useRef(false);
  useEffect(() => {
    if (phase === 'playing') finishSentRef.current = false;
    if (phase === 'finished' && !finishSentRef.current) {
      finishSentRef.current = true;
      track(EVENTS.drillFinish, { score });
    }
  }, [phase, score]);

  function startGame() {
    track(EVENTS.drillStart, { mode: 'timeattack' });
    setScore(0);
    setMissedHands([]);
    setSaveFailed(false);
    setSubmitStatus('idle');
    setMyEntryId(null);
    remainingRef.current = TOTAL_MS;
    setRemainingMs(TOTAL_MS);
    setResult(null);
    setRound(newRound());
    // スタート直後はルールのダイアログを開いた状態で出題画面へ移る（＝タイマーはまだ動かない）。
    // ダイアログ右下の「スタート」で閉じたときに初めてタイマーが動き出す
    setRulesOpen(true);
    setPhase('playing');
  }

  // 今回のスコアをランキングに登録する。登録後は名前を localStorage に覚え、最新のランキングを取り直す。
  async function handleRegister() {
    if (submitStatus === 'sending' || submitStatus === 'done') return;
    setSubmitStatus('sending');
    const trimmed = playerName.trim();
    try {
      if (trimmed) {
        try { localStorage.setItem(PLAYER_NAME_KEY, trimmed); } catch { /* localStorage不可でも無視 */ }
      }
      // 名前未入力は 'NoName' として登録する（DBにも 'NoName' が入る）
      const { id } = await submitScore({ name: trimmed || 'NoName', score, website: honeypot });
      setMyEntryId(id);
      setSubmitStatus('done');
      // 自分の記録を含めた最新のランキングに更新する
      const list = await fetchTodayRanking();
      setRanking(list);
      setRankingStatus('loaded');
    } catch {
      setSubmitStatus('error');
    }
  }

  function goNext() {
    setResult(null);
    setRound(newRound());
  }

  function selectDiscard(index) {
    if (!answering) return;
    setRound(r => ({ ...r, discardedIndex: index }));
  }

  function toggleWait(tile) {
    if (!answering) return;
    setRound(r => {
      const next = new Set(r.selectedWaits);
      next.has(tile) ? next.delete(tile) : next.add(tile);
      return { ...r, selectedWaits: next };
    });
  }

  // 回答を評価し、解答パネル表示に移る（判定・結果生成は evaluateAnswer が担う）。
  // 正解は正答数+1、誤答はこのセッションの誤答リストに追加（終了後の「間違えた問題を復習」で再挑戦できる）
  function submitAnswer(action) {
    if (!answering) return;
    if (action === 'tenpai' && (!discarded || selectedWaits.size === 0)) return;
    const res = evaluateAnswer(hand, action, discarded, selectedWaits);
    track(EVENTS.drillAnswer, { mode: 'timeattack', correct: res.isCorrect });
    if (res.isCorrect) setScore(s => s + 1);
    else rememberMistake(hand);
    setResult(res);
  }

  // Backspace 用の取り消し。待ちが1枚以上あれば最後に選んだ1枚を、無ければ切る牌の選択を取り消す
  // （どちらを取り消すかの判定は chinitsuKeys.js が持つ）
  function undoWait() {
    if (!answering) return;
    setRound(r => {
      const next = new Set(r.selectedWaits);
      const last = [...next].pop();
      if (last !== undefined) next.delete(last);
      return { ...r, selectedWaits: next };
    });
  }

  function undoDiscard() {
    if (!answering) return;
    setRound(r => ({ ...r, discardedIndex: null }));
  }

  // キーボード操作（マウス操作と同じコールバックを呼ぶだけ。割り当ては chinitsuKeys.js）。
  // 開始前・結果画面では無効にする（結果画面のニックネーム入力を邪魔しないため）
  useChinitsuKeys({
    enabled: phase === 'playing' && !rulesOpen,
    answered: result !== null,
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

  if (phase === 'ready') {
    return (
      <div className="problem-view chinitsu-ta">
        <div className="problem-header">
          {onBack ? (
            <button className="btn-back" onClick={onBack}>← 戻る</button>
          ) : (
            <span />
          )}
        </div>

        <div className="chinitsu-ta-intro">
          <h2 className="chinitsu-ta-title">メンチン何切る タイムアタック</h2>

          {/* 開始前は遊び方の箇条書きだけ。操作の例はスタート直後に自動で開くルールのダイアログで見せる */}
          <p className="chinitsu-ta-section-label">遊び方</p>
          <ChinitsuRuleList timeAttack />

          <div className="chinitsu-ta-actions">
            <button className="chinitsu-ta-start-btn" onClick={startGame}>スタート</button>
            <button className="chinitsu-review-btn" onClick={onPractice}>練習モード</button>
          </div>

          {onPastReview && (
            <div className="chinitsu-ta-actions">
              <button className="chinitsu-review-btn" onClick={onPastReview}>
                過去に間違えた問題を復習（{pastMistakeCount}問）
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (phase === 'finished') {
    // 今回のセッションで誤答した問題があれば、結果画面から復習モードへ直接入れるボタンを出す
    const missedCount = missedHands.length;
    return (
      <div className="problem-view chinitsu-ta">
        <div className="problem-header">
          {onBack ? (
            <button className="btn-back" onClick={onBack}>← 戻る</button>
          ) : (
            <span />
          )}
        </div>

        <div className="chinitsu-ta-result">
          <p className="chinitsu-ta-result-label">90秒の結果</p>
          <p className="chinitsu-ta-result-score"><strong>{score}</strong><span>問正解</span></p>

          {/* デイリーランキングへの登録 */}
          <div className="chinitsu-lb-register">
            {submitStatus === 'done' ? (
              <p className="chinitsu-lb-registered">
                今日のランキングに登録しました。現在 <strong>{rankForScore(ranking, score)}位</strong>
              </p>
            ) : (
              <>
                <p className="chinitsu-lb-register-label">今日のランキングに登録する</p>
                <div className="chinitsu-lb-register-row">
                  <input
                    className="chinitsu-lb-name-input"
                    type="text"
                    value={playerName}
                    onChange={(e) => setPlayerName(e.target.value)}
                    placeholder="ニックネーム（任意）"
                    maxLength={MAX_NAME_LENGTH}
                    disabled={submitStatus === 'sending'}
                  />
                  <button
                    className="chinitsu-lb-register-btn"
                    onClick={handleRegister}
                    disabled={submitStatus === 'sending'}
                  >
                    {submitStatus === 'sending' ? '登録中…' : 'ランキングに登録'}
                  </button>
                </div>
                {/* honeypot: 画面に見せない。bot が埋めたらサーバー側で捨てる */}
                <input
                  className="chinitsu-lb-honeypot"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  aria-hidden="true"
                  value={honeypot}
                  onChange={(e) => setHoneypot(e.target.value)}
                />
                {submitStatus === 'error' && (
                  <p className="chinitsu-lb-status chinitsu-lb-status--error">
                    登録できませんでした。時間をおいてお試しください。
                  </p>
                )}
              </>
            )}
          </div>

          {/* 今日のランキング */}
          <p className="chinitsu-lb-heading">今日のランキング</p>
          <ChinitsuLeaderboard
            entries={ranking}
            highlightId={myEntryId}
            loading={rankingStatus === 'loading'}
            error={rankingStatus === 'error'}
          />

          <ShareButton href={buildTimeAttackShareUrl(score)}>結果をシェア</ShareButton>

          <div className="chinitsu-ta-actions">
            <button className="chinitsu-ta-start-btn" onClick={startGame}>もう一度挑戦</button>
            <button className="chinitsu-review-btn" onClick={onPractice}>練習モード</button>
          </div>

          {missedCount > 0 && (
            <button className="chinitsu-review-btn" onClick={() => onReview(missedHands)}>
              間違えた問題を復習（{missedCount}問）
            </button>
          )}
          {onPastReview && (
            <button className="chinitsu-review-btn" onClick={onPastReview}>
              過去に間違えた問題を復習（{pastMistakeCount}問）
            </button>
          )}

          {saveFailed && (
            <p className="chinitsu-mistake-note">
              通信エラーで、間違えた問題の一部を記録できませんでした。
            </p>
          )}
          {signedIn === false && missedCount > 0 && (
            <p className="chinitsu-mistake-note">
              <a href="/">座学する麻雀</a>でログインすると、間違えた問題を記録してあとから復習できます。
            </p>
          )}
        </div>
      </div>
    );
  }

  const remainingRatio = Math.max(0, remainingMs / TOTAL_MS);
  const timeLow = remainingMs <= 30000; // 残り30秒で警告色

  return (
    <div className="problem-view chinitsu-ta">
      <div className="problem-header">
        {/* finishGame にクリックのイベントを渡さない（時間切れ扱いにしないため） */}
        <button className="btn-back" onClick={() => finishGame()}>← 終了</button>
        <div className="problem-header-right">
          <span className="problem-counter">正解 {score}問</span>
          {/* まだ1秒も減っていなければ「スタート」、途中で開いたなら「再開する」 */}
          <ChinitsuRulesButton
            timeAttack
            open={rulesOpen}
            onOpenChange={setRulesOpen}
            actionLabel={remainingMs === TOTAL_MS ? 'スタート' : '再開する'}
          />
        </div>
      </div>

      <div className={`chinitsu-ta-timer ${timeLow ? 'chinitsu-ta-timer--low' : ''}`}>
        <div className="chinitsu-ta-timer-bar">
          <div className="chinitsu-ta-timer-fill" style={{ width: `${remainingRatio * 100}%` }} />
        </div>
        <span className="chinitsu-ta-timer-text">残り {formatTime(remainingMs)}</span>
      </div>

      <ChinitsuAnswerInput
        hand={hand}
        discardedIndex={discardedIndex}
        selectedWaits={selectedWaits}
        answered={result !== null}
        onSelectDiscard={selectDiscard}
        onToggleWait={toggleWait}
        onTsumo={() => submitAnswer('tsumo')}
        onNoten={() => submitAnswer('noten')}
        onSubmit={() => submitAnswer('tenpai')}
      />

      {result !== null && (
        <>
          <ChinitsuAnswerResult result={result} discarded={discarded} />
          <div className="problem-nav">
            <button className="btn-nav btn-nav--finish" onClick={goNext}>
              次の問題へ →
            </button>
          </div>
        </>
      )}
    </div>
  );
}
