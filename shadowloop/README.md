# Shadow Loop（英語シャドーイング学習アプリ）

公開中: https://shadowloop-app.netlify.app （Netlify プロジェクト `shadowloop-app`）

同じ英文を 4 回繰り返し、毎回の AI 添削で「できる音」を増やしていくシャドーイングアプリです。
2026年12月に、公開中のビルド済みファイルから編集できるソースとして復元し、添削画面を強化しました。

## 添削画面（シャドーイング添削サービスを参考にした構成）

| 機能 | 内容 |
| --- | --- |
| 添削スクリプト | お手本の英文に、単語ごとの書き込みを付けて表示。<br>波線 = 別の音・不明瞭、赤線 = 抜け、点線 = 強勢・リズム。<br>音声変化（連結・弱形・脱落・同化・フラップ）は色の帯と記号で示す。 |
| 聴き比べ | 書き込みをタップすると「お手本」「今回の自分」「前回の自分」を、その語句の部分だけ再生できる（単語のタイムスタンプを使用）。 |
| 再現率 | お手本どおりに言えた語の割合と内訳。4回分の推移と、前回からの増減を表示。 |
| トレーナー講評 | AI が今回の全体像・良かった点・次に意識することを文章で返す。 |
| 前回の課題の振り返り | 前回の Development Point を今回直せたかを判定して表示。 |
| 次の重点 | 次の1回で意識する語句を1つに絞って提示。練習画面の上部にも表示し、前回言えなかった語には点線を付ける。 |
| Good / Development | 従来どおり 3 件ずつ。カタカナの目安、ドリル、聴き比べボタン付き。<br>指摘箇所 [ ] の直下に、正しい発音を [カタカナ] で表示（連結・弱形・フラップを反映した、その箇所全体の読み）。<br>Development の解説は「あなたの発音（カタカナ）→ 正しい発音 → そうなる理由（フラップT・連結・脱落・弱形・同化など）」の順。 |
| 下部の再生バー | 練習画面と添削画面の下部に固定し、スクロールしても消えない。再生・一時停止、シーク、経過／残り時間を常に表示する。<br>練習画面：お手本音声（速度の切り替え・3秒戻る／進む・区間リピート・録音へ進む）。<br>添削画面：「添削」タブは自分の録音、「スクリプト」タブはお手本音声。 |

録音は聴き比べのため、ブラウザの IndexedDB に保存します（最大60件・90日）。
サーバーには保存しません。

## 構成

```
shadowloop/
├─ index.html, vite.config.js      Vite + React
├─ src/
│  ├─ App.jsx                      画面全体（ホーム・テーマ・練習・録音・添削・実績・設定）
│  ├─ components/review.jsx        添削スクリプト・再現率・聴き比べ
│  ├─ components/ui/               ボタンなどの UI 部品（shadcn/ui 相当）
│  ├─ data/themes.js               課題（英文・和訳・注目ポイント）100本
│  ├─ lib/align.js                 英文と聞き取り結果の単語突き合わせ（サーバーと共用）
│  ├─ lib/review.js                添削スクリプトの組み立て
│  ├─ lib/recordings.js            録音の端末内保存
│  ├─ lib/api.js                   AI 解析 API の呼び出し
│  └─ styles/app.css, review.css   デザイン（app.css は復元元のビルド済み CSS）
├─ netlify/functions/analyze-shadowing.mjs   AI 添削 API（/api/analyze-shadowing）
├─ public/                         アイコン・マニフェスト・Service Worker・_headers
└─ tests/                          node --test のテスト
```

## AI 添削の流れ

1. `stage=audio`：次の 2 つを並行して実行し、結果を署名付きチケットで返す。
   - Whisper（`whisper-1`）で単語ごとのタイムスタンプ付き文字起こし
   - 音声モデル（`gpt-audio`。使えなければ `gpt-4o-audio-preview`）が録音を直接聴いた発音メモ
2. `stage=feedback` と `stage=sounds`：2 つを並行して実行する。
   - 材料は、文字起こし・英文との突き合わせ結果・発音メモ・前回の改善点。
   - テキストモデル（`gpt-5-mini` → `gpt-4.1-mini` → `gpt-4o-mini` の順に、使えるものを使う）が次を作る。
     - スコア
     - Good 3件・Development 3件
     - 書き込み（語句ごとに、その語句全体のカタカナ読みを含む。「くわしい分析」の添削スクリプトに表示）
     - 講評
     - 次の重点
     - 音声変化5種の評価

### 環境変数（Netlify の Project configuration → Environment variables）

| 名前 | 必須 | 説明 |
| --- | --- | --- |
| `OPENAI_API_KEY` | ✔ | OpenAI の API キー。**Secret（値を隠す）に設定することを推奨** |
| `OPENAI_TEXT_MODEL` | | 添削に使うテキストモデルを固定したいとき |
| `OPENAI_AUDIO_MODEL` | | 録音を聴く音声モデルを固定したいとき |
| `OPENAI_TRANSCRIBE_MODEL` | | 文字起こしモデル（単語タイムスタンプは `whisper-1` のみ対応） |
| `TICKET_SECRET` | | チケット署名の鍵（未設定なら API キーから生成） |

## 開発

```bash
cd shadowloop
npm install
npm run dev      # 画面の確認（AI 解析は動かない。録音画面の「マイクなしで評価画面を試す」で添削画面を確認できる）
npm test         # 単語突き合わせと API のテスト
npm run build    # dist/ に出力
```

AI 解析まで手元で動かすには Netlify CLI の `netlify dev` を使います。

## Netlify との連携

Netlify の **Project configuration → Build & deploy → Link repository** で、このリポジトリにつなぎます。設定は次のとおりです。

- Base directory: `shadowloop`
- Build command: `npm run build`
- Publish directory: `shadowloop/dist`
- Functions directory: `shadowloop/netlify/functions`

`netlify.toml` にも同じ設定が書いてあります。
