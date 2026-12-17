import { useState } from 'react'
import { MAX_MIAI_LINK_LENGTH } from '../utils/miaiLink'

// Miai Riichi Viewer の「局面のリンク」を貼り付けて取り込む欄。
// リンクを読む前は案内の画面に、読んだあとはエディタのヘッダー行（headerLead）に差し込んで使う。
//
// ★ このコンポーネントは入力の受け渡しだけを持つ。リンクの解釈は utils/miaiLink.js（純粋関数）、
//   state と保存は MyProblemsApp が持つ。
export default function MiaiImport({
  loaded = false, error, saved, onLoad,
  categories = [], categoryId, onChangeCategory,
}) {
  const [text, setText] = useState('')

  // 読み込めたら欄を空にして、次のリンクをすぐ貼れるようにする
  async function load(value) {
    if (await onLoad(value)) setText('')
  }

  return (
    <div className="paifu-nav">
      <form className="paifu-nav-row miai-form" onSubmit={e => { e.preventDefault(); load(text) }}>
        <input
          className="miai-link-input"
          type="text"
          value={text}
          onChange={e => setText(e.target.value)}
          // 貼り付けたらその場で読む（手で直したときだけボタンを使う）
          onPaste={e => {
            const pasted = e.clipboardData.getData('text')
            if (!pasted.includes('#d=')) return
            e.preventDefault()
            setText(pasted)
            load(pasted)
          }}
          maxLength={MAX_MIAI_LINK_LENGTH}
          placeholder={loaded ? '次の局面のリンクを貼り付け' : 'Miaiの局面のリンクを貼り付け'}
          aria-label="Miaiの局面のリンク"
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit" className="mp-add-btn mp-add-btn--sm" disabled={!text.trim()}>
          読み込む
        </button>

        {/* 保存先は保存できるとき（ログイン中）に、局面を読み込んでから出す */}
        {loaded && onChangeCategory && (
          <label className="paifu-save-to">
            保存先
            <select
              className="mp-cat-select"
              value={categoryId ?? ''}
              onChange={e => onChangeCategory(e.target.value || null)}
            >
              <option value="">未分類</option>
              {categories.map(c => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
        )}
        {saved && <span className="paifu-saved">この局面は保存済み</span>}
        {error && <span className="editor-save-err" role="alert">{error}</span>}
      </form>
    </div>
  )
}
