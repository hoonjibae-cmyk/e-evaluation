import test from "node:test";
import assert from "node:assert/strict";
import { buildMemo, clampPercent, matchTeachers, normalizeName, parseIncomingRows, rateToImport, normalizeWithdrawalMetric } from "../lib/withdrawalRateImport.ts";
import { integrationRequestAuthorized } from "../lib/integrationAuth.ts";

test("받은 줄 다듬기 — 이름 없는 줄은 버리고, 퇴원율은 0~100 소수 둘째 자리", () => {
  const rows = parseIncomingRows([
    { teacher: " 이서영 ", withdrawalRatePercent: "4.166", adjustedRatePercent: 3.3333, special: 1, counts: { a: 20, b: 2, c: 1, d: 0, e: 1, g: 22 } },
    { teacher: "", withdrawalRatePercent: 10 },
    { teacher: "김지연", withdrawalRatePercent: null },
    { teacher: "배승희", withdrawalRatePercent: 120 },
  ]);
  assert.deepEqual(rows.map((r) => [r.teacher, r.withdrawalRatePercent, r.adjustedRatePercent]), [["이서영", 4.17, 3.33], ["김지연", null, undefined], ["배승희", 100, undefined]]);
  assert.deepEqual(rows[0].counts, { a: 20, b: 2, c: 1, d: 0, e: 1, g: 22 });
  assert.equal(clampPercent("abc"), null);
  assert.equal(normalizeName(" 이 서영 "), "이서영");
});

test("선생님 맞추기 — name 또는 display_name, 공백 무시, 못 찾으면 unmatched, 퇴원율 없으면 skipped, 퇴직자는 제외", () => {
  const teachers = [
    { id: "t1", name: "이서영", display_name: null, is_active: true },
    { id: "t2", name: "김 지연", display_name: "김지연T", is_active: true },
    { id: "t3", name: "퇴직한선생", display_name: null, is_active: false },
  ];
  const rows = parseIncomingRows([
    { teacher: "이서영", withdrawalRatePercent: 4.2 },
    { teacher: "김지연", withdrawalRatePercent: null },
    { teacher: "퇴직한선생", withdrawalRatePercent: 1 },
    { teacher: "미정", withdrawalRatePercent: 2 },
    { teacher: "이 서영", withdrawalRatePercent: 9 },
  ]);
  const r = matchTeachers(rows, teachers);
  assert.deepEqual(r.matched.map((m) => [m.teacherId, m.teacherName, m.row.withdrawalRatePercent]), [["t1", "이서영", 4.2]]);
  assert.deepEqual(r.skipped, ["김지연"]);
  assert.deepEqual(r.unmatched, ["퇴직한선생", "미정"]);
});

test("메모 — 어디서 온 숫자인지와 뺀 것을 적는다", () => {
  const [row] = parseIncomingRows([{ teacher: "이서영", withdrawalRatePercent: 4.17, adjustedRatePercent: 3.33, special: 1, counts: { a: 20, b: 2, c: 1, d: 0, e: 1 } }]);
  const memo = buildMemo(row, { yearMonth: "2026-09", confirmedBy: "배지훈", confirmedAt: "2026-10-15T01:00:00.000Z" });
  const saved = JSON.parse(memo);
  assert.equal(saved.originalRatePercent, 4.17);
  assert.equal(saved.adjustedRatePercent, 3.33);
  assert.equal(saved.yearMonth, "2026-09");
  assert.deepEqual(saved.specialReasons, [{ reason: "사유 미전달", count: 1 }]);
});

test("조정값 0과 분모 0(null)을 원래 값으로 되돌리지 않고 저장한다", () => {
  const rows = parseIncomingRows([
    { teacher: "가", withdrawalRatePercent: 20, adjustedRatePercent: 0, special: 2 },
    { teacher: "나", withdrawalRatePercent: 100, adjustedRatePercent: null, special: 1 },
  ]);
  assert.deepEqual(rows.map(rateToImport), [0, null]);
  assert.equal(matchTeachers(rows, [{ id: "a", name: "가" }, { id: "b", name: "나" }]).matched.length, 2);
  assert.equal(rateToImport(parseIncomingRows([{ teacher: "다", withdrawalRatePercent: 50, special: 1 }])[0]), null);
});

test("사유별 인원은 제외 합계에 맞추고 보고서에는 학생 식별 정보를 싣지 않는다", () => {
  const [row] = parseIncomingRows([{ teacher: "가", withdrawalRatePercent: 10, adjustedRatePercent: 4, special: 4,
    specialReasons: [{ reason: "이사", count: 1 }, { reason: "이사", count: 1 }, { reason: "고3 졸업", count: 1 }],
    students: [{ name: "노출금지", id: "secret-id" }] }]);
  const memo = buildMemo(row, { yearMonth: "2026-11" });
  const metric = normalizeWithdrawalMetric({ withdrawal_rate_percent: rateToImport(row), withdrawal_rate_memo: memo });
  assert.equal(metric.withdrawal_rate_percent, 4);
  assert.match(metric.withdrawal_adjustment_note, /집계 제외 4명 \(이사 2명 · 고3 졸업 1명 · 사유 미전달 1명\)/);
  assert.doesNotMatch(memo, /노출금지|secret-id/);
  const manual = normalizeWithdrawalMetric({ withdrawal_rate_percent: 7, withdrawal_rate_memo: memo });
  assert.equal(manual.withdrawal_rate_percent, 7);
  assert.equal(manual.withdrawal_adjustment_note, "");
});

test("기존 메모에서 조정값을 복원하되 수동값과 미입력을 오인하지 않는다", () => {
  const memo = "학생 카드 확정 2026-09 (배지훈 · 2026-10-15) — 퇴원율 4.17% — 특수 퇴원 1명 제외 조정 0% — 전월 20";
  const restored = normalizeWithdrawalMetric({ withdrawal_rate_percent: 4.17, withdrawal_rate_memo: memo });
  assert.equal(restored.withdrawal_rate_percent, 0);
  assert.match(restored.withdrawal_adjustment_note, /사유 미전달 1명/);
  assert.equal(normalizeWithdrawalMetric({ withdrawal_rate_percent: 8, withdrawal_rate_memo: memo }).withdrawal_rate_percent, 8);
  assert.equal(normalizeWithdrawalMetric({ withdrawal_rate_percent: null }).withdrawal_rate_percent, null);
  assert.equal(normalizeWithdrawalMetric({ withdrawal_rate_percent: 4.17, withdrawal_rate_memo: memo.replace("조정 0%", "조정 -%") }).withdrawal_rate_percent, null);
});

test("열쇠 — 비어 있으면 닫히고, 같을 때만 열린다", () => {
  const 원래 = process.env.STUDENT_CARD_API_KEY;
  try {
    process.env.STUDENT_CARD_API_KEY = "";
    assert.equal(integrationRequestAuthorized("x"), false);
    process.env.STUDENT_CARD_API_KEY = "secret-key-1234";
    assert.equal(integrationRequestAuthorized("secret-key-1234"), true);
    assert.equal(integrationRequestAuthorized("secret-key-1235"), false);
    assert.equal(integrationRequestAuthorized("short"), false);
    assert.equal(integrationRequestAuthorized(""), false);
  } finally {
    process.env.STUDENT_CARD_API_KEY = 원래;
  }
});
