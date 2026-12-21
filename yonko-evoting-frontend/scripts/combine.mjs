// Puts the two builds side by side: voter portal at the root, dashboard under /analytics/.
import { cpSync, existsSync, rmSync } from 'node:fs';

const out = 'dist';
rmSync(out, { recursive: true, force: true });
cpSync('voter-portal/dist', out, { recursive: true });
cpSync('analyst-dashboard/dist', `${out}/analytics`, { recursive: true });

if (!existsSync(`${out}/index.html`) || !existsSync(`${out}/analytics/index.html`)) {
  console.error('Combine failed: an index.html is missing.');
  process.exit(1);
}
console.log('Combined build ready in dist/ (voter portal at /, dashboard at /analytics/).');
