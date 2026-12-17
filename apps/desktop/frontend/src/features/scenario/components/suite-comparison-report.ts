import { System } from '@wailsio/runtime';
import { SaveSuiteComparisonReport } from '../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';

const reportCSS = `
  :root { color-scheme: light; font: 16px system-ui, sans-serif; color: #172033; }
  body { max-width: 64rem; margin: 2rem auto; padding: 0 1.25rem; }
  h1 { font-size: 1.5rem; overflow-wrap: anywhere; }
  header p { margin: .35rem 0; }
  aside { padding: .6rem .8rem; border: 1px solid #92702c; margin: 1rem 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 1.25rem; }
  td, th { width: 33.33%; padding: .75rem; border: 1px solid #cbd5e1; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
  thead { background: #eef2f7; }
  td p { margin: 0; font-weight: 600; }
  td p span { padding-inline-end: .5rem; }
  td dl { margin: .4rem 0; font-size: .9rem; font-variant-numeric: tabular-nums; }
  td dl div { display: flex; justify-content: space-between; gap: .5rem; }
  dd { margin: 0; }
  code { display: block; font-size: .78rem; }
  @media print { body { margin: 0; padding: 0; } tr { break-inside: avoid; } }
`;

export async function saveComparisonReport(table: HTMLTableElement, report: {
  title: string;
  locale: string;
  baseline: string;
  current: string;
  warning?: string;
}): Promise<'saved' | 'download' | 'cancelled'> {
  const output = document.implementation.createHTMLDocument(report.title);
  output.documentElement.lang = report.locale;
  const charset = output.createElement('meta');
  charset.setAttribute('charset', 'utf-8');
  const policy = output.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
  const viewport = output.createElement('meta');
  viewport.name = 'viewport';
  viewport.content = 'width=device-width, initial-scale=1';
  const style = output.createElement('style');
  style.textContent = reportCSS;
  output.head.prepend(charset, policy, viewport, style);

  const header = output.createElement('header');
  const heading = output.createElement('h1');
  heading.textContent = report.title;
  const baseline = output.createElement('p');
  baseline.textContent = report.baseline;
  const current = output.createElement('p');
  current.textContent = report.current;
  header.append(heading, baseline, current);
  output.body.append(header);
  if (report.warning) {
    const warning = output.createElement('aside');
    warning.textContent = report.warning;
    output.body.append(warning);
  }
  const body = output.importNode(table, true);
  for (const cell of body.querySelectorAll('code[hidden]')) cell.removeAttribute('hidden');
  output.body.append(body);
  const html = `<!doctype html>\n${output.documentElement.outerHTML}`;

  if ((await System.Environment()).PlatformInfo.mode !== 'server') {
    return await SaveSuiteComparisonReport(html) ? 'saved' : 'cancelled';
  }
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  const download = document.createElement('a');
  download.href = url;
  download.download = 'teleflow-suite-comparison.html';
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'download';
}
