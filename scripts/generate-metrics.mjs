// Builds dist/*.svg from GitHub's API. Runs inside GitHub Actions (.github/workflows/metrics.yml).
import { mkdir, writeFile } from 'node:fs/promises';

const USER = process.env.METRICS_USER ?? 'tamilvanan0916';
const TOKEN = process.env.GITHUB_TOKEN;
if (!TOKEN) throw new Error('GITHUB_TOKEN is not set');

const API = 'https://api.github.com';
const HEADERS = {
  Authorization: `Bearer ${TOKEN}`,
  Accept: 'application/vnd.github+json',
  'User-Agent': 'tamilvanan0916-profile-metrics',
};

const C = {
  bg: '#050505', panel: '#0B0D14', line: '#1A1F2E', empty: '#131826',
  text: '#E6EDF3', muted: '#8A94A6', green: '#00FF9C', blue: '#00D9FF', purple: '#8B5CF6',
};
const MONO = "Consolas,'Courier New',monospace";
const SANS = "'Segoe UI',Helvetica,Arial,sans-serif";
const SWATCHES = [C.purple, C.blue, C.green, C.text, '#5B6B8C', '#3A4256'];

const esc = (value) => String(value).replace(/[&<>"']/g, (ch) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
));

async function rest(path) {
  const res = await fetch(`${API}${path}`, { headers: HEADERS });
  if (!res.ok) throw new Error(`GET ${path} failed: ${res.status} ${await res.text()}`);
  return res.json();
}

async function graphql(query, variables) {
  const res = await fetch(`${API}/graphql`, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();
  if (!res.ok || body.errors) throw new Error(`GraphQL failed: ${JSON.stringify(body.errors ?? res.status)}`);
  return body.data;
}

async function contributionCalendar() {
  const data = await graphql(
    `query ($login: String!) {
      user(login: $login) {
        contributionsCollection {
          contributionCalendar {
            totalContributions
            weeks { contributionDays { date weekday contributionCount } }
          }
        }
      }
    }`,
    { login: USER },
  );
  if (!data.user) throw new Error(`No GitHub user named ${USER}`);
  return data.user.contributionsCollection.contributionCalendar;
}

async function ownPublicRepos() {
  const repos = [];
  for (let page = 1; ; page += 1) {
    const batch = await rest(`/users/${USER}/repos?type=owner&per_page=100&page=${page}`);
    repos.push(...batch);
    if (batch.length < 100) break;
  }
  return repos.filter((repo) => !repo.fork);
}

async function languageShares(repos) {
  const bytes = new Map();
  for (const repo of repos) {
    const langs = await rest(`/repos/${repo.full_name}/languages`);
    for (const [name, count] of Object.entries(langs)) {
      bytes.set(name, (bytes.get(name) ?? 0) + count);
    }
  }
  const total = [...bytes.values()].reduce((sum, n) => sum + n, 0);
  return [...bytes.entries()]
    .map(([name, count]) => ({ name, share: total ? count / total : 0 }))
    .sort((a, b) => b.share - a.share);
}

const wrap = (width, height, label, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(label)}">
  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10" fill="${C.panel}" stroke="${C.line}"/>
${body}
</svg>
`;

const heading = (text) => `  <text x="24" y="34" font-family="${SANS}" font-size="16" font-weight="700" fill="${C.text}">${esc(text)}</text>`;

const LEVELS = [
  { min: 1, opacity: 0.3 },
  { min: 3, opacity: 0.5 },
  { min: 6, opacity: 0.75 },
  { min: 10, opacity: 1 },
];

function cellPaint(count) {
  if (count === 0) return { fill: C.empty, opacity: 1 };
  const level = LEVELS.filter((l) => count >= l.min).at(-1);
  return { fill: C.green, opacity: level.opacity };
}

function heatmapSvg(calendar) {
  const CELL = 11;
  const GAP = 3;
  const LEFT = 24;
  const TOP = 56;
  const { weeks, totalContributions } = calendar;
  const width = LEFT * 2 + weeks.length * (CELL + GAP);
  const height = TOP + 7 * (CELL + GAP) + 12;
  const cells = weeks.flatMap((week, x) => week.contributionDays.map((day) => {
    const paint = cellPaint(day.contributionCount);
    const cx = LEFT + x * (CELL + GAP);
    const cy = TOP + day.weekday * (CELL + GAP);
    return `  <rect x="${cx}" y="${cy}" width="${CELL}" height="${CELL}" rx="2" fill="${paint.fill}" fill-opacity="${paint.opacity}"><title>${day.date}: ${day.contributionCount} contributions</title></rect>`;
  })).join('\n');
  const summary = `  <text x="${width - LEFT}" y="34" text-anchor="end" font-family="${MONO}" font-size="12" fill="${C.muted}">${totalContributions} in the last year</text>`;
  return wrap(width, height, `Contribution heatmap: ${totalContributions} contributions in the last year`,
    `${heading('Contribution activity')}\n${summary}\n${cells}`);
}

function languagesSvg(shares) {
  const top = shares.slice(0, 8);
  const width = 800;
  const barX = 24;
  const barW = width - 48;
  const barY = 52;
  let cursor = barX;
  const segments = top.map((lang, i) => {
    const w = barW * lang.share;
    const seg = `  <rect x="${cursor.toFixed(2)}" y="${barY}" width="${w.toFixed(2)}" height="12" fill="${SWATCHES[i % SWATCHES.length]}"/>`;
    cursor += w;
    return seg;
  }).join('\n');
  const legend = top.map((lang, i) => {
    const x = 24 + (i % 4) * 190;
    const y = 102 + Math.floor(i / 4) * 24;
    return `  <rect x="${x}" y="${y - 9}" width="10" height="10" rx="2" fill="${SWATCHES[i % SWATCHES.length]}"/>
  <text x="${x + 18}" y="${y}" font-family="${MONO}" font-size="13" fill="${C.text}">${esc(lang.name)} ${(lang.share * 100).toFixed(1)}%</text>`;
  }).join('\n');
  const rows = Math.max(1, Math.ceil(top.length / 4));
  const height = 102 + (rows - 1) * 24 + 26;
  const track = `  <rect x="${barX}" y="${barY}" width="${barW}" height="12" rx="6" fill="${C.empty}"/>`;
  return wrap(width, height, 'Language distribution across public repositories',
    `${heading('Languages across public repositories')}\n${track}\n${segments}\n${legend}`);
}

function statsSvg({ repoCount, stars, followers, lastPush }) {
  const cards = [
    ['Public repos', repoCount],
    ['Total stars', stars],
    ['Followers', followers],
    ['Last push', lastPush],
  ];
  const body = cards.map(([label, value], i) => {
    const x = 24 + i * 196;
    return `  <rect x="${x}" y="52" width="180" height="60" rx="8" fill="${C.bg}" stroke="${C.line}"/>
  <text x="${x + 16}" y="82" font-family="${SANS}" font-size="24" font-weight="700" fill="${C.text}">${esc(value)}</text>
  <text x="${x + 16}" y="102" font-family="${MONO}" font-size="12" fill="${C.muted}">${esc(label)}</text>`;
  }).join('\n');
  const stamp = new Date().toISOString().slice(0, 10);
  const footer = `  <text x="24" y="130" font-family="${MONO}" font-size="11" fill="${C.muted}">updated ${stamp}</text>`;
  return wrap(800, 140, 'Repository statistics', `${heading('Repository statistics')}\n${body}\n${footer}`);
}

const [calendar, repos, profile] = await Promise.all([
  contributionCalendar(),
  ownPublicRepos(),
  rest(`/users/${USER}`),
]);
const languages = await languageShares(repos);
const stars = repos.reduce((sum, repo) => sum + repo.stargazers_count, 0);
const lastPush = repos.map((repo) => repo.pushed_at).sort().at(-1)?.slice(0, 10) ?? 'none';

await mkdir('dist', { recursive: true });
await writeFile('dist/contributions.svg', heatmapSvg(calendar));
await writeFile('dist/languages.svg', languagesSvg(languages));
await writeFile('dist/stats.svg', statsSvg({ repoCount: repos.length, stars, followers: profile.followers, lastPush }));

console.log(`${USER}: ${calendar.totalContributions} contributions, ${repos.length} repos, ${languages.length} languages`);
