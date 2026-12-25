# Shadow Loop（英語シャドーイング学習アプリ）

公開中: https://shadowloop-app.netlify.app （Netlify プロジェクト `shadowloop-app`）

同じ英文を 4 回繰り返し、毎回の振り返りメモを読んでから次の1回に進むシャドーイングアプリです。
2026年12月に、公開中のビルド済みファイルから編集できるソースとして復元しました。

## 画面の分け方（変えるときも守る決まり）

1. **お手本の音声が流れる画面には、評価を出さない。** 練習画面と録音画面の英文には、色・印・コメントを付けない。
2. **評価が出る画面では、お手本の音声を流さない。** 振り返りの画面と「前の録音のメモ」では、課題のお手本音声を止める（`App.jsx` の `showsEvaluation`）。
3. **過去の回と比べない。** 点数の増減・「直った」「続いている」の判定・再現率の推移は、作らない・送らない・保存しない・表示しない。
4. **評価に合わせて、英文の表示や再生速度を変えない。** どちらも使う人が自分で切り替える。

`tests/screens.test.js` がこの決まりを確かめます。

## 振り返りと練習の画面

| 機能 | 内容 |
| --- | --- |
| この録音のまとめ | AI が今回の録音についてだけ書く2〜3文。 |
| いちばん意識すること | 次の1回で意識する語句を1つに絞って出す。 |
| 次の1回でそろえる語句 | 0〜3件（根拠のあるものだけ）。 |
| しっかり聞こえた語句 | 3件。 |
| 語句のメモ | 語句ごとに「正しい発音」「音のしくみ（何の音と何の音が続くので、どうなるか）」「意識すること」を出す。<br>この3つは語句ごとに固定で、何回提出しても、過去の記録を開いても同じ。聞こえた音は混ぜず、最後に「今回の録音：the が聞き取れませんでした。」のように一言だけ添える。 |
| 聴き比べ | 語句ごとに「お手本」（端末の読み上げで、その語句だけ）「今回の自分」「前回の自分」（録音のその部分だけ）を流す。比べて採点はしない。 |
| 数字と単語ごとの記録 | 再現率と内訳、4つの点数、単語ごとの印（波線 = 別の音・不明瞭、赤線 = 抜け、点線 = 強勢・リズム）。印を押すと、その語の記録と自分の録音が出る。お手本の声は出ない。 |
| 前の録音のメモ | 2回目以降の練習で、お手本を聴く前に読む画面。読み終えたら、印のない英文でお手本を聴く画面へ進む。 |
| 下部の再生バー | 練習画面はお手本音声（速度の切り替え・3秒戻る／進む・区間リピート・録音へ進む）。振り返りは自分の録音だけ。 |

録音は聴き比べのため、ブラウザの IndexedDB に保存します（最大60件・90日）。
提出すると、録音は OpenAI（聞き取り）へ、聞き取った文字は Claude（Anthropic・採点）へ送られます。
このアプリのサーバーに録音は保存しません。採点結果の文字（聞き取った英文を含む）は、通信が切れても受け取り直せるように約1日サーバーに残します。
1日たったものは、提出のときと、3時間ごとの自動の掃除（`netlify/functions/clean-up-jobs.mjs`）で消します（長くても約27時間）。

## 学習実績と「使い方」

- 学習実績は、録音を提出した日の印と連続日数だけを出します。1日の区切りは端末の時刻の0時で、今日まだ提出していなくても昨日まで続いていれば連続は切れません。評価画面のプレビューは数えません。
- 記録は localStorage にあり、機種変更・別のブラウザ・データの削除では引き継がれません。Safari は、サイトを操作せずに7日使うと、この記録と録音を消します（[WebKit の説明](https://webkit.org/tracking-prevention/)。ホーム画面に追加したものは対象外）。
- 「使い方」の文章は `src/data/howto.js` にまとめています。画面のボタン名や動きを変えたら直してください。`uses` は、その項目が触れている機能の目印です。
- 採点の1日の上限を書く文（「録音」の `limitNote` と「2回目から」の進め方）は、`netlify/lib/access.mjs` の回数に合わせます。

## 正しい発音（固定データ）

全課題の英文を語句に分け、語句ごとの読みと音声変化を `src/data/pronunciation.js` に保存しています。AI には書かせません。
課題の英文を変えた・増やしたときは、次で作り直します（テストが作り直し忘れを見つけます）。

```bash
node scripts/build-pronunciation.mjs
```

- 足りない語は `scripts/pronunciation-lexicon.json` に発音記号（ARPAbet）を足す。もとは The CMU Pronouncing Dictionary（Carnegie Mellon University）
- 区切り・読みを手で直すときは `scripts/pronunciation-overrides.mjs`
- 読みは自然な速さのアメリカ英語の規則から決めたもので、お手本音声を1本ずつ聴き取ったものではない

## 提出が途切れないしくみ

画面は提出ごとに jobId を作り、各段階に付けて送ります。サーバーは結果を jobId ごとに Netlify Blobs（`analysis-jobs`）へ保存します（`netlify/lib/jobs.mjs`）。
通信が切れたら画面が自動で送り直し（`src/lib/api.js` の `submitStage`）、済んでいれば保存した結果を、実行中なら終わるのを待って受け取ります。採点は二重に走りません。

## 招待コードと、回数・費用の上限（10人の試用）

提出（AI の採点）は、招待コードを持つ人だけが使えます。お手本の再生や練習はコードなしで使えます。

| きまり | 内容 | 場所 |
| --- | --- | --- |
| だれが使えるか | `INVITE_CODES` にあるコードだけ。未設定ならだれも提出できない。初めて提出するときに、録音を米国の AI 会社が処理することへの同意と、18歳以上であることのチェックを本人が入れる（コードごとに記録） | `netlify/lib/access.mjs`、`src/components/invite.jsx` |
| 招待した人は1日1回、本人は1日2回 | `INVITE_CODES` の番号 01 を本人として扱う。日本時間の0時で切り替え。採点の結果が出た提出だけ数える。失敗したら戻し、自動の取り直しは二重に数えない。失敗の繰り返しは1日5つの提出まで | `netlify/lib/usage.mjs` |
| 全体の費用 | `MONTHLY_BUDGET_YEN`（既定2,000円）を超える提出を断る。AI を動かすたびに、失敗も含めて多めの見積もり（聞き取り5円、採点7円）を足す。録音を受け付けるときに採点の分まで押さえ、取り直しも余りがあるときだけ動かすので、見積もりの合計は上限を超えない。実際の請求額ではなく、お手本音声は含まない | 同上 |
| 8割のお知らせ | 3時間ごとの掃除（`clean-up-jobs`）が、今月の見積もりを関数の記録に1行残す（`usage-budget 2027-01: 1600/2000円`）。上限の8割に届くと「要連絡」が付く。記録は約24時間で見られなくなるため、1日1回読む | 同上 |
| 新しい提出だけを止める | `STOP_SUBMISSIONS` を `true` にして公開する（または `MONTHLY_BUDGET_YEN` を `0` にして公開し直す。空にしたり消したりすると既定の2,000円に戻り、止まらない）。受け付け済みの提出は最後まで採点し、練習と過去の記録は使える。どちらの方法も、公開し直すまで効かない | `netlify/lib/usage.mjs` |
| お手本音声 | 招待コードなしで聴ける。保存がないときに新しく作るのは、アプリ全体で月120本まで（課題は100本で、作った音声は保存して使い回す）。「全体の費用」とは別枠。超えたら端末の読み上げ音声に替わる | 同上、`reference-audio.mjs` |
| 記録できないとき | 採点も、お手本音声の作成もしない | 同上 |

コードは `node scripts/make-invites.mjs 11` で作り（01 は本人用、02 からは配る人用）、表示された1行を Netlify の `INVITE_CODES` に入れます。
1人だけ止めるときは、その番号の組を消して公開し直します。だれにどの番号を渡したかは、サーバーに書かず手元で控えます。

記録（Netlify Blobs の `usage`）は、番号・提出の id・時刻・同意した時刻・費用の合計だけです。回数の記録は60日で消します。
ログインや会員の判定に替えるときは、`access.mjs` の `memberFor` が返す `{ id, dailyLimit }` を差し替えます。

## 構成

```
shadowloop/
├─ index.html, vite.config.js      Vite + React
├─ src/
│  ├─ App.jsx                      画面全体（ホーム・テーマ・練習・録音・振り返り・実績・設定）
│  ├─ components/notes.jsx         語句のメモ・練習前に読むメモ・自分の録音のプレーヤー
│  ├─ components/review.jsx        単語ごとの記録・再現率・聴き比べ
│  ├─ components/study.jsx         学習実績（連続日数・今週の印・月のカレンダー）
│  ├─ components/howto.jsx         「使い方」ページ（文章は data/howto.js）
│  ├─ components/ui/               ボタンなどの UI 部品（shadcn/ui 相当）
│  ├─ components/invite.jsx        招待コード・同意・今日の残り回数
│  ├─ data/themes.js               課題（英文・和訳・注目ポイント）100本
│  ├─ data/howto.js                「使い方」の文章
│  ├─ lib/studyCalendar.js         やった日・連続日数の数え方（ホームと学習実績で共用）
│  ├─ lib/align.js                 英文と聞き取り結果の単語突き合わせ（サーバーと共用）
│  ├─ lib/review.js                単語ごとの記録の組み立て
│  ├─ lib/takes.js                 提出1回分の記録を保存・表示するときの決まり
│  ├─ lib/recordings.js            録音の端末内保存
│  ├─ lib/api.js                   AI 解析 API の呼び出し（切れたときの取り直し）
│  ├─ lib/pronunciation.js         固定の発音・音のしくみの解説
│  ├─ data/pronunciation.js        全課題の読みと音声変化（自動生成）
│  └─ styles/app.css, review.css   デザイン（app.css は復元元のビルド済み CSS）
├─ netlify/functions/analyze-shadowing.mjs   採点の API（/api/analyze-shadowing）
├─ netlify/functions/clean-up-jobs.mjs  1日たった採点結果を消す（3時間ごと）
├─ netlify/functions/invite.mjs    招待コードの確認と残り回数（/api/invite）
├─ netlify/functions/reference-audio.mjs    お手本音声（一度作って保存）
├─ netlify/lib/claude.mjs          Claude API の呼び出し（採点）
├─ netlify/lib/jobs.mjs            採点結果の一時保存
├─ netlify/lib/access.mjs, usage.mjs  だれが提出したか・回数と費用の上限
├─ scripts/                        固定の発音データと招待コードを作る道具
├─ public/                         アイコン・マニフェスト・Service Worker・_headers
└─ tests/                          node --test のテスト
```

## 採点の流れ

1. `stage=audio`：次の 2 つを並行して実行し、結果を署名付きチケットで返す（録音の送り先は OpenAI だけ）。
   - `whisper-1` で単語ごとのタイムスタンプ付き文字起こし（使えなければ `gpt-transcribe`。こちらはタイムスタンプなし）
   - 音声モデル（`gpt-audio-1.5`。使えなければ `gpt-audio`）が録音を直接聴いた発音メモ
2. `stage=feedback`：1回だけ実行する（Claude API。`netlify/lib/claude.mjs`）。
   - 材料は文字だけ。文字起こし・英文との突き合わせ結果・発音メモ。録音と、過去の提出の内容は送らない。
   - 50秒で終わらなければ打ち切り、画面が自動で1回だけ、同じモデルで採点し直す（費用の上限に余りがあるときだけ）。
   - Claude（既定は `claude-sonnet-5-6`）が次を作る。
     - スコア
     - しっかり聞こえた語句 3件・次にそろえる語句 0〜3件（語句の番号で選ぶ。読みと解説は固定データから出す）
     - 書き込み（「単語ごとの記録」に表示）
     - この録音のまとめ
     - 次の重点

### 環境変数（Netlify の Project configuration → Environment variables）

| 名前 | 必須 | 説明 |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | ✔ | Claude の API キー（採点）。**Secret（値を隠す）に設定することを推奨** |
| `OPENAI_API_KEY` | ✔ | OpenAI の API キー（録音の聞き取り・お手本音声）。**Secret に設定することを推奨** |
| `INVITE_CODES` | ✔ | 招待コード（`番号:コード` をカンマ区切り）。**Secret に設定することを推奨** |
| `MONTHLY_BUDGET_YEN` | | アプリ全体の1か月の費用の上限（円、数字だけ。既定 `2000`） |
| `COACH_MODEL` | | 採点に使う Claude のモデル（既定 `claude-sonnet-5-6`）。替えるときは、費用の見積もり（`netlify/lib/usage.mjs` の `STAGE_YEN`）も直す |
| `COACH_EFFORT` | | Claude の考える深さ（既定 `low`。上げると遅く・高くなり、50秒の打ち切りにかかりやすい） |
| `OPENAI_AUDIO_MODEL` | | 録音を聴く音声モデルを固定したいとき |
| `OPENAI_TRANSCRIBE_MODEL` | | 文字起こしモデルを固定したいとき（単語タイムスタンプは `whisper-1` のみ対応） |
| `TICKET_SECRET` | | チケット署名の鍵（未設定なら API キーから生成） |

環境変数の変更は、次に公開（デプロイ）したときから効きます。キーの登録が先、公開が後です。
`ANTHROPIC_API_KEY` を登録していないと、Netlify が AI Gateway（Netlify のクレジットで払う経路）のキーを自動で入れることがあります。このアプリはそれを使わず、「設定がありません」と表示して止まります。

### OpenAI に残している処理と、提供終了日

Claude API は音声の入出力に対応していない（受け取れるのは文字・画像・文書）ため、音声だけは OpenAI のままです。
終了日は OpenAI の廃止表によるもの（2026-12-24 確認）。終わったモデルは飛ばして、自動で後継を使います。

| 処理 | 今のモデル（終了日） | 終了後 |
| --- | --- | --- |
| お手本音声（未作成の課題だけ） | `gpt-4o-mini-tts`（2027-01-06） | `gpt-audio-1.5` が読み上げ、英文どおりのときだけ保存。作成済みの音声はそのまま使える |
| 録音を直接聴いたメモ | `gpt-audio-1.5`（廃止表で後継として案内されているモデル） | — |
| 文字起こし | `whisper-1`（2027-02-26） | `gpt-transcribe`。単語の時刻が取れないため、「今回の自分」を語句だけ再生するボタンは押せなくなる |

## 開発

```bash
cd shadowloop
npm install
npm run dev      # 画面の確認（AI 解析は動かない。録音画面の「マイクなしで評価画面を試す」で振り返りの画面を確認できる）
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
