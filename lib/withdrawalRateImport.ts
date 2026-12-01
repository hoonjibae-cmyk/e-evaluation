/**
 * 학생 카드가 보내는 **월별 퇴원율 확정 자료** → 선생님별 퇴원율 입력 줄 (순수 함수, 테스트 있음).
 *
 * 왜 여기서 맞추나
 * ---------------
 * 학생 카드의 담임 이름과 여기 선생님 이름(name · display_name)은 둘 다 HR Manager 명부에서 온 같은
 * 이름이다. 그래서 **이름으로** 맞춘다. 공백은 지우고 비교한다("이 서영" 도 "이서영"). 못 맞춘 이름은
 * 버리지 않고 돌려주어 사람이 보게 한다 — 조용히 빠지면 그 선생님의 퇴원율만 비어 있는 채로 남는다.
 */

export interface IncomingRateRow {
  teacher: string;
  department?: string;
  /** 비교용 원래 퇴원율 (%). 실제 적용값은 adjustedRatePercent. */
  withdrawalRatePercent: number | null;
  /** 특수 퇴원을 분자·분모 모두에서 제외한 실제 적용 퇴원율. 분모가 없으면 null. */
  adjustedRatePercent?: number | null;
  special?: number;
  specialReasons?: Array<{ reason: string; count: number }>;
  counts?: Record<string, number>;
  memo?: string;
}

export interface TeacherLike {
  id: string;
  name: string | null;
  display_name?: string | null;
  is_active?: boolean | null;
}

export const normalizeName = (s: unknown) => String(s ?? "").replace(/\s+/g, "").trim();

/** 0~100 사이, 소수점 둘째 자리 — 아니면 null */
export function clampPercent(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.min(100, Math.max(0, Math.round(n * 100) / 100));
}

const toCount = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
};

/** 받은 본문의 rows 를 믿지 않고 하나씩 다듬는다 — 이름 없는 줄은 버린다 */
export function parseIncomingRows(raw: unknown): IncomingRateRow[] {
  if (!Array.isArray(raw)) return [];
  const out: IncomingRateRow[] = [];
  for (const r of raw) {
    const teacher = String((r as any)?.teacher ?? "").trim();
    if (!teacher) continue;
    const counts: Record<string, number> = {};
    const c = (r as any)?.counts;
    if (c && typeof c === "object") {
      for (const k of ["a", "b", "c", "d", "e", "g"]) if (k in c) counts[k] = toCount((c as any)[k]);
    }
    out.push({
      teacher,
      department: String((r as any)?.department ?? "").trim() || undefined,
      withdrawalRatePercent: clampPercent((r as any)?.withdrawalRatePercent),
      adjustedRatePercent: Object.prototype.hasOwnProperty.call(r, "adjustedRatePercent") ? clampPercent((r as any)?.adjustedRatePercent) : undefined,
      special: toCount((r as any)?.special),
      specialReasons: normalizeSpecialReasons((r as any)?.specialReasons, toCount((r as any)?.special)),
      counts,
      memo: String((r as any)?.memo ?? "").trim().slice(0, 300) || undefined,
    });
  }
  return out;
}

export interface MatchResult {
  matched: Array<{ teacherId: string; teacherName: string; row: IncomingRateRow }>;
  /** 이름으로 못 찾은 선생님 */
  unmatched: string[];
  /** 찾았지만 퇴원율이 없는(분모 0) 선생님 — 비워 둔 채 둔다 */
  skipped: string[];
}

export function matchTeachers(rows: IncomingRateRow[], teachers: TeacherLike[]): MatchResult {
  const byName = new Map<string, TeacherLike>();
  for (const t of teachers) {
    if (t.is_active === false) continue;
    for (const key of [normalizeName(t.name), normalizeName(t.display_name)]) {
      if (key && !byName.has(key)) byName.set(key, t);
    }
  }
  const out: MatchResult = { matched: [], unmatched: [], skipped: [] };
  const seen = new Set<string>();
  for (const row of rows) {
    const t = byName.get(normalizeName(row.teacher));
    if (!t) { out.unmatched.push(row.teacher); continue; }
    if (seen.has(t.id)) continue;                 // 같은 선생님이 두 줄로 오면 첫 줄만
    seen.add(t.id);
    // 명시적인 null은 조정 후 분모 0이다. 옛 값을 남기지 않고 null로 덮어쓴다.
    if (row.adjustedRatePercent === undefined && !row.special && row.withdrawalRatePercent === null) { out.skipped.push(row.teacher); continue; }
    out.matched.push({ teacherId: t.id, teacherName: String(t.name ?? row.teacher), row });
  }
  return out;
}

/** 입력 메모 — 어디서 온 숫자인지, 무엇을 뺀 것인지 (화면의 메모 칸에 그대로 보인다) */
export function buildMemo(
  row: IncomingRateRow,
  ctx: { yearMonth: string; confirmedBy?: string | null; confirmedAt?: string | null }
): string {
  // 기존 text 메모 칸에 버전이 있는 구조로 보존한다. 별도 DB 변경 없이 사유를 잘라 버리지 않는다.
  return JSON.stringify({
    type: "student-card-adjusted-v1", ...ctx,
    originalRatePercent: row.withdrawalRatePercent,
    adjustedRatePercent: rateToImport(row),
    special: row.special || 0,
    specialReasons: normalizeSpecialReasons(row.specialReasons, row.special || 0),
    counts: row.counts || {},
  });
}

export function rateToImport(row: IncomingRateRow): number | null {
  if (row.adjustedRatePercent !== undefined) return row.adjustedRatePercent;
  return row.special ? null : row.withdrawalRatePercent;
}

export function normalizeSpecialReasons(raw: unknown, total: number): Array<{ reason: string; count: number }> {
  const grouped = new Map<string, number>();
  let remaining = total;
  for (const item of Array.isArray(raw) ? raw : []) {
    if (remaining <= 0) break;
    const count = Math.min(remaining, toCount(item?.count));
    if (!count) continue;
    const reason = String(item?.reason || "").trim() || "사유 미기록";
    grouped.set(reason, (grouped.get(reason) || 0) + count);
    remaining -= count;
  }
  if (remaining) grouped.set("사유 미전달", (grouped.get("사유 미전달") || 0) + remaining);
  return [...grouped].map(([reason, count]) => ({ reason, count }));
}

/** 새 연동 자료와 기존 사람용 메모를 함께 읽는다. 수동으로 바뀐 값에는 옛 제외 내역을 붙이지 않는다. */
export function normalizeWithdrawalMetric<T extends { withdrawal_rate_percent?: unknown; withdrawal_rate_memo?: string | null }>(metric: T) {
  const saved = clampPercent(metric.withdrawal_rate_percent);
  const memo = metric.withdrawal_rate_memo || "";
  let adjusted: number | null = saved;
  let special = 0;
  let reasons: Array<{ reason: string; count: number }> = [];
  let imported = false;
  try {
    const data = JSON.parse(memo);
    if (data?.type === "student-card-adjusted-v1" && saved === clampPercent(data.adjustedRatePercent)) {
      imported = true;
      adjusted = clampPercent(data.adjustedRatePercent);
      special = toCount(data.special);
      reasons = normalizeSpecialReasons(data.specialReasons, special);
    }
  } catch { /* 기존 텍스트 메모는 아래에서 처리한다. */ }
  if (!imported && memo.startsWith("학생 카드 확정 ")) {
    const original = memo.match(/ — 퇴원율 ([\d.]+)%/);
    const adjustment = memo.match(/ — 특수 퇴원 (\d+)명 제외 조정 ([\d.]+|-)%(?: — |$)/);
    if (original && saved === clampPercent(original[1])) {
      imported = true;
      if (adjustment) {
        adjusted = clampPercent(adjustment[2]);
        special = toCount(adjustment[1]);
        reasons = normalizeSpecialReasons([], special);
      }
    }
  }
  const note = !imported ? "" : special
    ? `조정퇴원율 적용 · 집계 제외 ${special}명 (${reasons.map((r) => `${r.reason} ${r.count}명`).join(" · ")}) · 분자·분모에서 제외`
    : "조정퇴원율 적용 · 특수 퇴원 제외 없음";
  return { ...metric, withdrawal_rate_percent: adjusted, withdrawal_adjustment_note: note };
}
