import tourData from "../../../specs/tour/tour.json";
import type { Project } from "./store";

const raw = import.meta.glob(
  ["../../../specs/examples/**/*.{meta,json,c,h}", "../../../specs/tour/**/*.{meta,ts}"],
  { query: "?raw", import: "default", eager: true },
) as Record<string, string>;

function pick(dir: string): Record<string, string> {
  const base = `../../../specs/${dir}`;
  return Object.fromEntries(
    Object.entries(raw).filter(([k]) => k.startsWith(base)).map(([k, v]) => [k.slice(base.length), v]),
  );
}

export interface Sample {
  id: string;
  title: [en: string, ja: string];
  about: [en: string, ja: string];
  panel?: "architecture" | "evaluate";
  load(): Project;
}

const single = (id: string, file: string, title: Sample["title"], about: Sample["about"]): Sample => ({
  id,
  title,
  about,
  load: () => ({ name: title[0], files: { [file]: raw[`../../../specs/examples/${file}`]! }, spec: file }),
});

export const SAMPLES: Sample[] = [
  single("escrow", "escrow.meta", ["Escrow service", "エスクロー"], ["Fee table, law and a payment state machine", "手数料表と法則、支払いの状態機械"]),
  single("inventory", "inventory.meta", ["The last unit in stock", "最後の 1 個の在庫"], ["Two shoppers, one unit, crashes between steps", "2 人の購入者とステップ間のクラッシュ"]),
  single("ticket", "ticket_loophole.meta", ["Refund loophole", "払い戻しの抜け道"], ["A rule about the whole future, not one state", "ある時点ではなく将来全体に関する規則"]),
  single("transfers", "transfers.meta", ["Bank transfers", "銀行振込"], ["Locks, two threads and no lost money", "ロックと 2 スレッド、消えないお金"]),
  single("cache", "cache_recovery.meta", ["Replicated cache", "複製キャッシュ"], ["Node crashes, volatile state, 314 states", "ノード障害と揮発する状態、314 状態"]),
  single("sla", "payment_sla.meta", ["Payment latency", "決済のレイテンシ"], ["Exact p95 and success probability", "p95 と成功確率を厳密に計算"]),
  single("retries", "retries.meta", ["Retrying worker", "リトライするワーカー"], ["Fair scheduling and bounded retries", "公平なスケジューリングと回数制限"]),
  {
    id: "reactor",
    panel: "architecture",
    title: ["Redis reactor", "Redis のリアクタ"],
    about: ["C sources, component boundaries and a recorded decision", "C のソース、コンポーネント境界、設計判断の記録"],
    load: () => ({ name: "Redis reactor", files: pick("examples/reactor/"), spec: "redis_reactor.meta" }),
  },
  {
    id: "release",
    panel: "evaluate",
    title: ["Release gate", "リリースゲート"],
    about: ["A decision table applied to a JSON report", "JSON レポートに適用するデシジョンテーブル"],
    load: () => ({ name: "Release gate", files: pick("examples/release/"), spec: "gate.meta" }),
  },
];

export const BLANK: Project = {
  name: "Untitled",
  spec: "main.meta",
  files: { "main.meta": "type Status = Draft | Published\n\nspec untitled {\n}\n" },
};

export interface Lesson {
  id: string;
  title: [string, string];
  story: [string, string];
  hint: [string, string];
  moral: [string, string];
  panel: "problems" | "behaviour" | "architecture";
  code: string;
  load(): Project;
}

const words: Record<string, Pick<Lesson, "title" | "story" | "hint" | "moral" | "panel">> = {
  missing: {
    panel: "problems",
    title: ["The forgotten customer", "忘れられた顧客"],
    story: [
      "This shipping table looks complete. The prover tried every plan, weight and speed, and found parcels nobody decided about.",
      "この送料表は一見完成しています。検証エンジンがプラン・重さ・配送速度のすべての組み合わせを調べたところ、誰も決めていない荷物が見つかりました。",
    ],
    hint: ["Heavy Team parcels have no row. Use “Add the missing row” under the table, then set a fee you like.", "Team プランの重い荷物に行がありません。表の下の「不足している行を追加」を押し、好きな料金を入れてください。"],
    moral: ["A decision table here is a proof: every input has exactly one answer.", "ここでのデシジョンテーブルは証明です。どの入力にも答えがちょうど 1 つあります。"],
  },
  conflict: {
    panel: "problems",
    title: ["Two answers for day 30", "30 日目の答えが 2 つ"],
    story: [
      "Two teams each added a sensible row to the refund policy. On one particular day, the policy promises two different refunds.",
      "2 つのチームが、それぞれ妥当な行を返金ポリシーに追加しました。ところがある 1 日だけ、2 種類の返金額を約束しています。",
    ],
    hint: ["Both Late rows contain day 30. Change 30..=60 to 31..=60.", "Late の 2 行はどちらも 30 日目を含みます。30..=60 を 31..=60 に変えてください。"],
    moral: ["Overlaps that disagree are errors, so the order of rows never matters.", "矛盾する重なりはエラーになるので、行の順序を気にする必要はありません。"],
  },
  invariant: {
    panel: "behaviour",
    title: ["Free money", "無から生まれるお金"],
    story: [
      "A gift card can be topped up, spent and refunded. Press play below: in two steps the shop owes more than the customer ever paid.",
      "ギフトカードはチャージ・利用・返金ができます。下で再生してみてください。わずか 2 手で、店の負債が客の支払額を超えます。",
    ],
    hint: ["refund_purchase never asks whether anything was spent. Make its guard: spent >= 10", "refund_purchase は、利用済みかどうかを確認していません。条件を spent >= 10 にしてください。"],
    moral: ["The search goes breadth first, so this counterexample is a shortest one: two steps, not a fifty-step log.", "幅優先で探索するので、この反例は最短です。50 手のログから 2 手のバグを探す必要はありません。"],
  },
  race: {
    panel: "behaviour",
    title: ["The last seat, sold twice", "二重に売れた最後の席"],
    story: [
      "Booking looks, then takes. Both steps are correct. Two customers doing them at the same time are not.",
      "予約処理は席を確認してから確保します。どちらのステップも正しいのに、2 人が同時に実行すると破綻します。",
    ],
    hint: ["The take step trusts what it saw earlier. Let it wait for the truth instead: await free > 0", "take ステップは、以前に見た値を信じています。今の値を待つようにしましょう: await free > 0"],
    moral: ["Every interleaving was tried. No sleep() and no luck involved.", "すべての割り込み順序を試しました。sleep() も運も要りません。"],
  },
  liveness: {
    panel: "behaviour",
    title: ["Paid, packed, forgotten", "支払い済み、梱包済み、忘却"],
    story: [
      "Nothing bad ever happens in this shop. Nothing good has to happen either: a packed order may sit there forever.",
      "この店では悪いことは起きません。しかし良いことが起きる保証もなく、梱包済みの注文が永遠に放置される可能性があります。",
    ],
    hint: ["Nobody promised that ship ever runs. Mark the action as fair.", "ship が実行される保証がありません。アクションを fair にしてください。"],
    moral: ["Fairness is a promise about the world. Now it is written down.", "公平性とは、現実世界についての約束です。それが仕様に明記されました。"],
  },
  boundary: {
    panel: "architecture",
    title: ["The shortcut", "近道の代償"],
    story: [
      "The spec also guards the code. Pricing rules must not know about the web layer, but one import crept in.",
      "仕様はコードも守ります。価格計算は Web 層を知ってはいけませんが、import が 1 つ紛れ込んでいます。",
    ],
    hint: ["Open src/domain/price.ts and remove the import. Pass isStaff in as a parameter instead.", "src/domain/price.ts を開いて import を削除し、代わりに isStaff を引数で受け取ってください。"],
    moral: ["The rule names the decision behind it, so the next person learns why.", "規則には根拠となる設計判断が紐付いているので、次の人にも理由が伝わります。"],
  },
};

export const LESSONS: Lesson[] = tourData.map((t) => ({
  id: t.id,
  code: t.code,
  ...words[t.id]!,
  load: (): Project => ({
    name: words[t.id]!.title[0],
    spec: t.path,
    files: t.dir ? pick(`tour/${t.dir}`) : { [t.path]: raw[`../../../specs/tour/${t.path}`]! },
  }),
}));
