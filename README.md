# えだまめちゃんオンリー？？　ペンギンガチャ！

えだまめちゃんの多彩なシチュエーションを集める、ソシャゲ風10連ガチャWebゲームです。  
静的HTML/CSS/JS構成のため、**GitHub Pages** でそのまま公開できます。

## 主な仕様
- **カードラインナップ（全50種・100種以上へ拡張対応）**
  - **R（岩とサボテンの浜辺・昼）**: 35枚（`No.001`〜`No.007`, `No.011`〜`No.038`）
  - **SR（岩とサボテン・朝陽エフェクト）**: 10枚（`No.008`〜`No.009`, `No.039`〜`No.046`）
  - **SSR（岩とサボテン・虹エフェクト）**: 5枚（`No.010`, `No.047`〜`No.050`）
- **排出率（10連ガチャ）**
  - **1〜9枠目**: SSR `1%` / SR `5%` / R `94%`
  - **10枠目（SR以上確定枠）**: SSR `1%` / SR `99%`
- **演出・機能**
  - 召喚結晶カットイン演出（レア度別の色変化・SR昇格演出・SKIP対応）
  - カードめくり演出＆SSR排出時の特別スポットライト演出（短めファンファーレSE付き）
  - Web Audio API による合成効果音（ヘッダーからミュート切替可能）
  - ゲーム終了まで累計結果（総回数・レア別排出率・獲得図鑑・排出履歴）を保持
  - 終了時に「本日のペンギンガチャ結果レポート」＆ガチャ称号を表示
  - カード詳細画面で「完成カード」と「透過切り抜き素材」を切替閲覧可能
  - 次回（`No.051`〜`No.100`）拡張用の候補写真メモを [`data/CANDIDATES_MEMO.md`](./data/CANDIDATES_MEMO.md) に収録

## ディレクトリ構成
```text
penguin-gacha/
├── index.html               # ゲーム本体（トップページ）
├── style.css                # スタイル・アニメーション
├── app.js                   # ガチャ抽選・演出・合成SE・累計管理
├── data/
│   ├── cards.js             # ゲーム読み込み用カード定義（自動生成）
│   └── cards_manifest.json  # カード情報マスター（追加時はここを編集）
├── assets/
│   ├── cards/               # 背景・アイコン・ID・二つ名付きの完成カードPNG
│   ├── cutouts/             # ペンギン切り抜き透過PNG素材
│   └── parts/               # レアリティ別背景・フレーム・アイコン・カード裏面
└── tools/
    ├── cutout_photo.py      # 写真からペンギンを切り抜く補助スクリプト
    └── build_cards.py       # カード画像＆data/cards.jsの一括生成スクリプト
```

## GitHub Pages で公開する手順
1. GitHub で新しいリポジトリ（例：`penguin-gacha`）を作成します。
2. このフォルダ内のファイル一式（`index.html` がリポジトリ直下に来るように）をアップロード（push）します。
3. GitHub リポジトリの **Settings → Pages** を開きます。
4. **Build and deployment → Source** を `Deploy from a branch`、Branch を `main` / `/ (root)` に設定して **Save** を押します。
5. 数十秒〜数分後に `https://<ユーザー名>.github.io/<リポジトリ名>/` で公開されます。

## 後からカードを100〜150種類に増やす手順
ゲーム本体の抽選ロジック・提供割合表示・図鑑フィルタはカード枚数が増えても自動対応します。

1. **ペンギン写真を透過PNGに切り抜く**
   ```bash
   pip install "rembg[cpu]" pillow numpy
   python3 tools/cutout_photo.py 新しい写真.jpg assets/cutouts/penguin_011.png
   ```
   ※輪郭が複雑な場合は `--model birefnet-general-lite` を指定すると高精度に抜けます。
2. **`data/cards_manifest.json` にエントリを追記する**
   ```json
   {
     "id": "011",
     "rarity": "R",
     "name": "ごはん待ちポーズ",
     "subtitle": "そわそわするえだまめちゃん",
     "tag": "お食事モード",
     "flavor": "バケツの気配を察知して全力待機中のワンシーン。",
     "cutout": "assets/cutouts/penguin_011.png",
     "source_file": "DSC0xxxx.JPG",
     "framing": "full",
     "scale": 1.0,
     "offset_y": 0
   }
   ```
   - `framing`: 全身写真は `"full"`、上半身・アップ写真は `"bust"` を指定します。
3. **カード画像と `data/cards.js` を再生成する**
   ```bash
   python3 tools/build_cards.py
   ```
   これだけで `assets/cards/card_011.png` と `data/cards.js` が更新され、ゲームに即時反映されます。
