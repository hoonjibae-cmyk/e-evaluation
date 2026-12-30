/** Stored internal report identifiers and legacy titles retain the same delivery restrictions. */
export function isInternalReportRecord(link: any): boolean {
  const pages = link?.teacher_report_exports?.pages || link?.pages || {};
  const title = String(link?.title || "");
  return pages.reportTemplate === "internal"
    || pages.audience === "director_internal"
    || pages.internalOnly === true
    || title.includes("운영진 내부 확인용")
    || title.includes("원장 내부 확인용"); // 이전 저장본의 명칭: 화면에 표시하지 않는다.
}
