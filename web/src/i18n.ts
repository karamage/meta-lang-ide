import { useApp } from "./state/store";

const ja = {
  "Text": "テキスト", "Structure": "構造", "Split": "分割",
  "Behaviour": "振る舞い", "Problems": "問題", "Architecture": "構成", "Data": "データ", "Export": "書き出し", "Evaluate": "評価",
  "Files": "ファイル", "Outline": "アウトライン", "Share": "共有", "Tour": "ツアー", "Open": "開く", "Commands": "コマンド",
  "New file": "新規ファイル", "Loading the prover": "検証エンジンを読み込み中", "Checking": "検証中", "Stop": "停止",
  "Proved": "証明済み", "Checked within bounds": "範囲内で確認済み", "Refuted": "反例あり", "Not checked": "未検証", "Does not compile": "コンパイルエラー",
  "Syntax error on line {0}. The structure shows the last version that parsed.": "{0} 行目に構文エラーがあります。構造ビューは直前の正しい版を表示しています。",
  "Go to the error": "エラー箇所へ", "Undo": "元に戻す", "Redo": "やり直す",
  "Add declaration": "宣言を追加", "Move up": "上へ移動", "Move down": "下へ移動", "Delete": "削除", "Show in text": "テキストで表示", "Actions for {0}": "{0} の操作",
  "Enum": "列挙型", "Range type": "範囲型", "Record": "レコード", "Function": "関数", "Law": "法則", "Decision table": "デシジョンテーブル", "State machine": "状態機械", "Requirement": "要件", "Decision record": "設計判断 (ADR)", "Component": "コンポーネント", "File rule": "ファイル規則", "Command check": "コマンド検査",
  "variant": "値", "field": "フィールド", "row": "行", "parameter": "引数", "action": "アクション", "invariant": "不変条件", "property": "時相性質", "goal": "到達目標", "rule": "遷移規則", "assignment": "代入", "step": "ステップ", "guard": "ガード", "postcondition": "事後条件", "title": "タイトル", "alternative": "却下した案", "dependency": "依存", "boundary": "禁止する依存", "scenario": "シナリオ",
  "Add {0}": "{0}を追加", "Remove {0}": "{0}を削除",
  "State": "状態", "starts as": "初期値", "Must always hold": "常に成り立つこと", "Over time": "時間を通じて成り立つこと", "Must be reachable": "到達できること", "On every step": "どの遷移でも成り立つこと", "Actions": "アクション", "Scenarios": "シナリオ", "Service levels": "サービス水準", "Ends when": "終了条件", "when": "条件", "then": "実行", "ensures": "保証", "waits for": "待機", "Search limits": "探索範囲",
  "{0} inputs are not covered": "{0} 件の入力パターンに行がありません", "Add {0} missing rows": "不足している {0} 行を追加", "Add the missing row": "不足している行を追加",
  "Context": "背景", "Decision": "決定", "Rejected": "却下した案", "Governs": "対象", "Owns": "所有", "Uses": "利用", "Must not use": "利用禁止", "because": "理由", "External packages": "外部パッケージ", "Pinned": "固定",
  "No state machine in this file": "このファイルに状態機械はありません", "Add one from the structure view to explore its behaviour here.": "構造ビューから追加すると、ここで振る舞いを試せます。",
  "Counterexample": "反例", "Your run": "手動実行", "Every state": "すべての状態", "by {0}": "{0} ごと", "Around this run": "この実行の周辺", "Restart": "最初から", "Play": "再生", "Pause": "一時停止", "Previous step": "前のステップ", "Next step": "次のステップ", "Random walk": "ランダム実行",
  "Possible moves": "可能な遷移", "No moves from here": "ここからの遷移はありません", "start": "開始", "end": "終了", "breaks here": "ここで違反", "Then": "その後", "Fit": "全体表示", "Zoom in": "拡大", "Zoom out": "縮小", "Group states": "状態のまとめ方", "The state space is too large to draw. Step through it on the right.": "状態数が多いため図は省略しています。右側で 1 手ずつ実行できます。",
  "No problems. Everything declared here holds.": "問題はありません。宣言した内容はすべて成り立ちます。", "Fix": "修正", "Show trace": "反例を見る", "Make `{0}` fair": "`{0}` を fair にする", "Replace with `{0}`": "`{0}` に置き換える", "Line {0}": "{0} 行目", "hint": "ヒント",
  "Repository checks": "リポジトリ検査", "passed": "合格", "failed": "不合格", "No components yet": "コンポーネントがありません", "Add a component to draw the boundaries of your system.": "コンポーネントを追加すると、システムの境界が図になります。", "uses": "利用", "must not use": "利用禁止", "imports in code": "コード上の依存", "Edit contract": "編集契約", "Pick a source file to see what an agent may change in it.": "ソースファイルを選ぶと、エージェントが守るべき編集条件を表示します。",
  "The same spec as JSON. Edit it here, or have a language model write it.": "同じ仕様の JSON 表現です。ここで編集することも、言語モデルに書かせることもできます。", "Apply": "適用", "Revert": "戻す", "Copy": "コピー", "Copied": "コピーしました", "Download": "ダウンロード", "JSON Schema": "JSON Schema", "Applied": "適用しました",
  "Type an expression that uses this spec": "この仕様を使った式を入力", "Results use the same evaluator as the prover.": "証明と同じ評価器で計算します。",
  "Fix the errors to export": "書き出すにはエラーを直してください",
  "Examples": "サンプル", "Recent": "最近の仕様", "Start": "開始", "New spec": "新しい仕様", "Open folder": "フォルダを開く", "Open files": "ファイルを開く", "Open from GitHub": "GitHub から開く", "Save": "保存", "Saved": "保存しました", "Find the bug": "バグを見つける", "Theme": "テーマ", "Language": "言語", "Keyboard": "キーボード", "Close": "閉じる",
  "Link copied. It contains the whole project.": "リンクをコピーしました。プロジェクト全体が含まれます。", "The link is in the address bar. It contains the whole project.": "リンクをアドレスバーに表示しました。プロジェクト全体が含まれます。", "This project is too large for a link.": "プロジェクトが大きすぎるためリンクにできません。",
  "Step {0} of {1}": "{0} / {1}", "Next": "次へ", "Solved": "解決", "Hint": "ヒント", "Finish": "完了", "Skip the tour": "ツアーを終了", "Start over": "やり直す",
  "Path of the new file": "新しいファイルのパス", "Create": "作成", "Link to a .meta file": ".meta ファイルの URL", "Search commands, files and declarations": "コマンド・ファイル・宣言を検索", "Nothing found": "見つかりません",
  "Your browser cannot open folders. Pick the files instead.": "このブラウザはフォルダを開けません。ファイルを選択してください。", "Delete {0}?": "{0} を削除しますか?", "Editor": "エディタ", "Format": "整形", "Rename to": "新しい名前", "{0} states": "{0} 状態", "in {0} ms": "{0} ms",
} as const;

type Key = keyof typeof ja;
export type Lang = "en" | "ja";

export function translate(lang: Lang, key: Key, ...args: (string | number)[]): string {
  const text: string = lang === "ja" ? ja[key] : key;
  return text.replace(/\{(\d)\}/g, (_, i) => String(args[Number(i)] ?? ""));
}
export type T = (key: Key, ...args: (string | number)[]) => string;
export function useT(): T {
  const lang = useApp((s) => s.lang);
  return (key, ...args) => translate(lang, key, ...args);
}
