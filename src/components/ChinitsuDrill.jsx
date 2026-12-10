import { useState, useEffect } from 'react';
import ChinitsuTrainer from './ChinitsuTrainer';
import ChinitsuTimeAttack from './ChinitsuTimeAttack';
import { isSignedIn, fetchMistakes, saveMistake, deleteMistake } from '../utils/chinitsuMistakesApi';
import { addMistakeToList, removeMistakeFromList } from '../utils/chinitsuMistakes';

// メンチン何切るドリルの入口。タイムアタックを既定とし、練習モード（じっくり何切る）と相互に行き来する。
// ただし ?q=（Xで共有された手牌）付きで開かれたときは、その手牌を出題するため練習モードで起動する
// （これがないと共有リンクを開いてもタイムアタック画面になり、手牌シェア機能が成立しない）。
function initialMode() {
  if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('q')) {
    return 'practice';
  }
  return 'timeattack';
}

export default function ChinitsuDrill({ onBack }) {
  const [mode, setMode] = useState(initialMode);
  // 復習モードで出す問題。null=通常の練習出題。
  // { source: 'session'|'past', items: [{ hand, id? }] } なら練習モードを復習モードで開始する。
  // session = 直前のタイムアタックの誤答（メモリのみ）／past = 過去に間違えた問題（DB・id 付き）
  const [review, setReview] = useState(null);
  // 復習を始めるたびに練習モードを作り直すための番号（練習モードは初期 state で復習を組むため）
  const [reviewKey, setReviewKey] = useState(0);

  // 過去に間違えた問題（ログインした人だけ）。
  // signedIn: null=確認中 / false=未ログイン / true=ログイン済み。items は新しく間違えた順
  const [signedIn, setSignedIn] = useState(null);
  const [pastMistakes, setPastMistakes] = useState([]);

  useEffect(() => {
    let cancelled = false;
    isSignedIn().then(async (ok) => {
      if (cancelled) return;
      setSignedIn(ok);
      if (!ok) return;
      try {
        const list = await fetchMistakes();
        if (!cancelled) setPastMistakes(list);
      } catch {
        // 読み込めなくても出題には影響しない（ボタンが出ないだけ）
      }
    });
    return () => { cancelled = true; };
  }, []);

  // タイムアタックで間違えた（または時間切れの）1問を記録する。未ログインなら何もしない。
  // 失敗したら reject するので、呼び出し側（タイムアタック）が結果画面に1行出す
  async function recordMistake(hand) {
    if (!signedIn) return;
    const saved = await saveMistake(hand);
    setPastMistakes(list => addMistakeToList(list, saved));
  }

  async function removeMistake(id) {
    await deleteMistake(id);
    setPastMistakes(list => removeMistakeFromList(list, id));
  }

  function startReview(source, items) {
    setReview({ source, items });
    setReviewKey(k => k + 1);
    setMode('practice');
  }

  const startPastReview = pastMistakes.length > 0
    ? () => startReview('past', pastMistakes)
    : null;

  if (mode === 'practice') {
    return (
      <ChinitsuTrainer
        key={reviewKey}
        onBack={onBack}
        onTimeAttack={() => { setReview(null); setMode('timeattack'); }}
        review={review}
        pastMistakeCount={pastMistakes.length}
        onPastReview={startPastReview}
        onDeleteMistake={removeMistake}
      />
    );
  }
  return (
    <ChinitsuTimeAttack
      onBack={onBack}
      onPractice={() => { setReview(null); setMode('practice'); }}
      onReview={(hands) => startReview('session', hands.map(hand => ({ hand })))}
      signedIn={signedIn}
      onMistake={recordMistake}
      pastMistakeCount={pastMistakes.length}
      onPastReview={startPastReview}
    />
  );
}
