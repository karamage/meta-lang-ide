<h1 align="center">meta-lang IDE</h1>

<p align="center">仕様を構造化データとして編集できる IDE です。変更するたびに、ブラウザの中で証明し直します。</p>

<p align="center">
  <a href="https://karamage.github.io/meta-lang-ide/"><b>IDE を開く</b></a> ·
  <a href="docs/meta-spec.md">データ形式（英語）</a> ·
  <a href="README.md">English</a>
</p>

![ギフトカードの仕様の反例を再生している画面](docs/images/demo-ja.png)

インストールもアカウントも不要です。初めて開くと、本物のバグが入った 6 つの小さな仕様を順に直すツアーが始まります。

## できること

[meta-lang](https://github.com/karamage/meta-lang) は、モデル検査器を備えた仕様記述言語です。1 つのファイルに、デシジョンテーブル、状態機械、法則、要件、アーキテクチャの規則を書けます。この IDE は、それらをテキストの羅列ではなく構造として表示します。

| 仕様に書くもの | IDE での見え方 |
| --- | --- |
| デシジョンテーブル | 表として編集できます。誰も決めていない入力は赤い行で表示され、1 クリックで追加できます。矛盾する行にも印が付きます。 |
| 状態機械 | 状態、条件、ステップ、性質をフィールドとして編集できます。隣に状態空間の図が出て、1 手ずつ動かせます。 |
| 成り立たなかった性質 | 反例がプレイヤーに読み込まれます。どの値が変わったかを見ながら再生し、途中から別の手を試せます。 |
| コンポーネントと設計判断（ADR） | 依存関係の図になります。ソースコードの import が境界を破ると、赤い線で示します。 |
| その他の宣言 | 構文を検査しながら 1 行ずつ編集できます。 |

宣言の横の印は、検証エンジンが確かめた範囲を表します。

- ■ すべての入力、または到達可能なすべての状態で証明済み
- ◧ 標本または決められた範囲の中だけで確認済み
- □ 何も検証していない
- 赤い割れた四角: 反例があるか、コンパイルできない

### 構造とテキストは同じ文書です

フィールドを編集すると、対応する部分のテキストだけが変わります。コメントは消えず、「元に戻す」は両方の画面で共通です。構文として正しくない入力はファイルに書き込みません。テキスト側で書きかけの間は、構造ビューが直前の正しい版を表示し続けます。

### 仕様は JSON でもあります

すべての構文に、情報を失わない JSON 表現と [JSON Schema](https://karamage.github.io/meta-lang-ide/meta-spec.v1.schema.json) があります。構造化出力に対応した言語モデルに JSON で仕様を書かせ、成り立つかどうかを検証エンジンで確かめられます。

```console
$ meta-data to-json shipping.meta | jq -c '.items[2].items[0].rows[0]'
{"cells":["Free","1..=5","false"],"output":"500"}
$ meta-data from-json draft.json > draft.meta
```

## 自分の仕様を開く

- **手元のフォルダ**: Chrome と Edge では、そのまま読み書きできます。他のブラウザではファイル単位で開き、結果をダウンロードします。
- **GitHub のファイル**: `https://karamage.github.io/meta-lang-ide/?gh=owner/repo/path/to/spec.meta` で開けます。include したファイルも取得します。
- **共有リンク**: 「共有」を押すと、プロジェクト全体を含む URL がコピーされます。

ファイルがブラウザの外へ送られることはありません。通信するのは、IDE 自体の読み込みと、指定した GitHub ファイルの取得だけです。一度開けばオフラインでも動きます。

## 制限

- 仕様に書いたコマンド（`run`、`bind`）は実行しません。手元や CI の [`meta check`](https://github.com/karamage/meta-lang) を使ってください。
- 20 秒を超える検証は打ち切ります。コマンドライン版にこの制限はありません。
- 400 状態を超える状態空間は図にしません。1 手ずつ動かすことはできます。
- Chromium、Firefox、WebKit で自動テストしています。フォルダへ直接保存できるのは Chromium 系だけです。

## 開発

Rust（rustup）と Node 22 が必要です。

```sh
cd web
npm ci
npm run wasm    # 検証エンジンをビルド
npm run dev
```

仕組みは [README.md](README.md#how-it-works)、開発の手順は [CONTRIBUTING.md](CONTRIBUTING.md) を参照してください。

## ライセンス

MIT または Apache-2.0
