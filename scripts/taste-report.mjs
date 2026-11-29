import { parseArgs } from 'node:util';

try {
  const { values } = parseArgs({ options: { days: { type: 'string', default: '28' }, json: { type: 'boolean' } } });
  const days = Number(values.days), token = process.env.STATS_TOKEN;
  if (!Number.isInteger(days) || days < 1 || days > 28) throw new Error('--days must be a whole number from 1 to 28.');
  if (!token) throw new Error('Set STATS_TOKEN to read the live report.');
  const url = new URL('/api/events', 'https://www.untergrund.sh');
  url.search = new URLSearchParams({ taste: '1', days });
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, redirect: 'error' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const report = await res.json();
  if (typeof report.markdown !== 'string' || !Array.isArray(report.genres)) throw new Error('Unexpected report response.');
  process.stdout.write(values.json ? JSON.stringify(report, null, 2) + '\n' : report.markdown);
} catch (error) {
  console.error(`Taste report: ${error.message}`);
  process.exitCode = 1;
}
