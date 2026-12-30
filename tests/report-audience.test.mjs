import test from "node:test";
import assert from "node:assert/strict";
import { isInternalReportRecord } from "../lib/reportAudience.ts";

test("명칭 변경 전후 저장본 모두 내부 리포트 발송 제한을 유지한다", () => {
  for (const title of ["11월 원장 내부 확인용 웹 리포트", "12월 운영진 내부 확인용 웹 리포트"]) {
    assert.equal(isInternalReportRecord({ title }), true);
  }
  assert.equal(isInternalReportRecord({ pages: { audience: "director_internal" } }), true);
  assert.equal(isInternalReportRecord({ teacher_report_exports: { pages: { reportTemplate: "internal" } } }), true);
  assert.equal(isInternalReportRecord({ title: "선생님 전달용 리포트" }), false);
});
