const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

// Render the actual report components with synthetic data, without browser auth or a live database.
function loadSource(relative, extra = '') {
  const filename = path.join(__dirname, '..', relative);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8') + extra, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  const resolve = (id) => id.startsWith('@/lib/') ? loadSource(id.replace('@/', '') + '.ts') : require(id);
  vm.runInThisContext(`(function(require,module,exports){${code}\n})`, { filename })(resolve, mod, mod.exports);
  return mod.exports;
}
const { buildMemo, normalizeWithdrawalMetric } = loadSource('lib/withdrawalRateImport.ts');
const { TeacherReport, InternalReport } = loadSource('app/admin/page.tsx', '\nexport { TeacherReport, InternalReport };');
const period = { id: 'month', year_month: '2026-11', title: '11월 강의평가' };
const teachers = [{ id: 'a', name: '예시A' }, { id: 'b', name: '예시B' }, { id: 'c', name: '예시C' }];
const metrics = teachers.map((teacher, index) => normalizeWithdrawalMetric({
  teacher_id: teacher.id, evaluation_period_id: period.id,
  withdrawal_rate_percent: index === 2 ? null : index === 0 ? 0 : 5,
  withdrawal_rate_memo: buildMemo({ teacher: teacher.name, withdrawalRatePercent: 20, adjustedRatePercent: index === 2 ? null : index === 0 ? 0 : 5,
    special: index === 0 ? 3 : 1, specialReasons: index === 0 ? [{ reason: '이사', count: 2 }, { reason: '고3 졸업', count: 1 }] : [{ reason: '다른 선생님만의 사유', count: 1 }],
  }, { yearMonth: period.year_month }),
}));
const withdrawalRanking = metrics.filter((m) => m.withdrawal_rate_percent !== null);
const common = { period, periods: [period], teachers, responses: [], evaluationRanking: [], withdrawalRanking, questions: [], metrics,
  monthlyScores: [], classes: [], classScores: [], classMappings: [], reportPages: { coverPage: false, scoreTable: false, responseTable: false, evaluationRanking: false, withdrawalRanking: true },
};

test('선생님 리포트는 본인 조정값 0%와 본인 제외 사유만 보여 준다', () => {
  const html = renderToStaticMarkup(React.createElement(TeacherReport, { ...common, teacher: teachers[0], metric: metrics[0] }));
  assert.match(html, /0\.00%/);
  assert.match(html, /집계 제외 3명 \(이사 2명 · 고3 졸업 1명\)/);
  assert.doesNotMatch(html, /다른 선생님만의 사유/);
});
test('운영진 리포트는 선생님별 제외 사유와 계산 불가(null)를 구분한다', () => {
  const html = renderToStaticMarkup(React.createElement(InternalReport, common));
  assert.match(html, /집계 제외 3명 \(이사 2명 · 고3 졸업 1명\)/);
  assert.match(html, /다른 선생님만의 사유 1명/);
  assert.match(html, /미입력/);
  // Keep the fixture available for visual inspection; no real student information is used.
  const css = fs.readFileSync(path.join(__dirname, '../app/globals.css'), 'utf8');
  fs.mkdirSync(path.join(__dirname, '../tmp/qa'), { recursive: true });
  for (const [name, component, props] of [['internal', InternalReport, common], ['teacher', TeacherReport, { ...common, teacher: teachers[0], metric: metrics[0] }]]) {
    fs.writeFileSync(path.join(__dirname, `../tmp/qa/${name}.html`), `<!doctype html><html lang="ko"><meta charset="utf-8"><style>${css}</style><body>${renderToStaticMarkup(React.createElement(component, props))}</body></html>`);
  }
});
