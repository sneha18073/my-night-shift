import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.mjs';
import { runNpm } from './npm.mjs';

/** The versions sample-app ships with. Keep in sync with sample-app/package.json. */
const OLD_VERSIONS = { lodash: '4.17.15', ms: '2.0.0', semver: '5.7.1' };

function restorePackageJson(appDir) {
  const file = join(appDir, 'package.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  manifest.dependencies = { ...OLD_VERSIONS };
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
}

/** Remove the night's progress so the demo starts fresh. Run logs and reports are kept. */
function clearProgress(stateDir) {
  if (!existsSync(stateDir)) {
    return [];
  }
  const removed = [];
  for (const name of readdirSync(stateDir)) {
    const archivedNight = /^night-watch-.+\.json$/.test(name);
    if (name === 'night-watch.json' || name === 'night-watch.json.tmp' || name.startsWith('checkpoint-') || name === 'backup' || archivedNight) {
      rmSync(join(stateDir, name), { recursive: true, force: true });
      removed.push(name);
    }
  }
  return removed;
}

function main() {
  // Clear progress first, so it is gone even if the reinstall below fails.
  const removed = clearProgress(config.stateDir);
  restorePackageJson(config.appDir);
  const install = runNpm(['install', '--no-audit', '--no-fund'], config.appDir, config.npmTimeoutMs);
  if (install.error || install.status !== 0) {
    console.error(`npm install failed: ${install.error ?? install.stderr}`);
    return 1;
  }
  const versions = Object.entries(OLD_VERSIONS).map(([name, version]) => `${name}@${version}`);
  console.log(`sample-app restored to ${versions.join(', ')}`);
  console.log(`cleared saved progress: ${removed.join(', ') || 'nothing'}`);
  return 0;
}

process.exitCode = main();
