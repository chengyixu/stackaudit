#!/usr/bin/env node
'use strict';

const { execSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// Known bloated packages and their leaner alternatives
const ALTERNATIVES = {
  'moment': 'date-fns or dayjs (10-40x smaller)',
  'lodash': 'native ES6+ methods or lodash-es with tree-shaking',
  'underscore': 'lodash or native ES6+ methods',
  'request': 'node-fetch, got, or native fetch (Node 18+)',
  'axios': 'native fetch (Node 18+) or ky',
  'bluebird': 'native Promise (Node 12+)',
  'left-pad': 'String.prototype.padStart()',
  'is-odd': 'n % 2 !== 0',
  'is-even': 'n % 2 === 0',
  'colors': 'chalk or kleur (maintained)',
  'node-uuid': 'uuid or crypto.randomUUID() (Node 14.17+)',
  'glob': 'fast-glob or native fs.glob (Node 22+)',
  'rimraf': 'fs.rm (Node 14.14+)',
  'mkdirp': 'fs.mkdirSync({ recursive: true })',
  'jsonfile': 'JSON.parse(fs.readFileSync()) / fs.writeFileSync(JSON.stringify())',
  'uuid': 'crypto.randomUUID() (Node 14.17+)',
};

// Rough bundle size estimates in KB (minified+gzipped)
const SIZE_KB = {
  'moment': 72, 'lodash': 70, 'underscore': 16, 'axios': 13,
  'request': 180, 'bluebird': 80, 'rxjs': 50, 'ramda': 45,
  'immutable': 30, 'jquery': 87, 'bootstrap': 25, 'antd': 400,
  'material-ui': 350, '@mui/material': 350, 'three': 600,
  'd3': 250, 'chart.js': 62, 'highcharts': 280, 'express': 200,
};

function run(cmd, opts = {}) {
  try {
    return execSync(cmd, { encoding: 'utf8', stdio: ['pipe','pipe','pipe'], ...opts }).trim();
  } catch (e) {
    return null;
  }
}

function color(str, code) { return `\x1b[${code}m${str}\x1b[0m`; }
const red    = s => color(s, 31);
const yellow = s => color(s, 33);
const green  = s => color(s, 32);
const cyan   = s => color(s, 36);
const bold   = s => color(s, 1);

function findPackageJson(dir) {
  let d = dir;
  while (d !== path.dirname(d)) {
    const p = path.join(d, 'package.json');
    if (fs.existsSync(p)) return p;
    d = path.dirname(d);
  }
  return null;
}

function parseOutdated() {
  const raw = run('npm outdated --json');
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

function severityLabel(current, wanted, latest) {
  if (!current || current === 'MISSING') return red('MISSING');
  const [cMaj] = current.replace(/[^0-9.]/g, '').split('.');
  const [wMaj] = wanted.replace(/[^0-9.]/g, '').split('.');
  const [lMaj] = latest.replace(/[^0-9.]/g, '').split('.');
  if (lMaj > cMaj) return red('MAJOR');
  if (wMaj > cMaj) return yellow('MINOR');
  return green('PATCH');
}

function runAudit() {
  const raw = run('npm audit --json');
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

function printSection(title) {
  console.log('\n' + bold(cyan('━━ ' + title + ' ' + '━'.repeat(Math.max(0, 50 - title.length)))));
}

function main() {
  const targetDir = process.argv[2] ? path.resolve(process.argv[2]) : process.cwd();
  const pkgPath   = findPackageJson(targetDir);

  if (!pkgPath) {
    console.error(red('No package.json found at: ') + targetDir);
    process.exit(1);
  }

  let pkg;
  try { pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')); }
  catch (e) { console.error(red('Cannot parse package.json: ') + e.message); process.exit(1); }

  console.log(bold('\n🔍 stackaudit — ' + (pkg.name || 'project') + ' v' + (pkg.version || '?')));
  console.log(cyan('   ' + pkgPath));

  const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
  const depCount = Object.keys(allDeps).length;

  // ── 1. OUTDATED ──────────────────────────────────────────────────────────
  printSection('Outdated Packages');
  const outdated = parseOutdated();
  const outdatedKeys = Object.keys(outdated);
  if (outdatedKeys.length === 0) {
    console.log(green('  ✓ All packages are up to date'));
  } else {
    const fmt = (s, w) => (s || '').padEnd(w);
    console.log('  ' + bold(fmt('Package', 28)) + bold(fmt('Current', 12)) + bold(fmt('Wanted', 12)) + bold(fmt('Latest', 12)) + bold('Severity'));
    for (const [name, info] of Object.entries(outdated)) {
      const sev = severityLabel(info.current, info.wanted, info.latest);
      console.log(`  ${fmt(name,28)}${fmt(info.current,12)}${fmt(info.wanted,12)}${fmt(info.latest,12)}${sev}`);
    }
  }

  // ── 2. CVEs / AUDIT ──────────────────────────────────────────────────────
  printSection('Security Vulnerabilities (npm audit)');
  const audit = runAudit();
  if (!audit) {
    console.log(yellow('  ⚠  Could not run npm audit (no node_modules?)'));
  } else {
    const meta = audit.metadata || {};
    const vulns = meta.vulnerabilities || {};
    const total = (vulns.critical||0)+(vulns.high||0)+(vulns.moderate||0)+(vulns.low||0)+(vulns.info||0);
    if (total === 0) {
      console.log(green('  ✓ No known vulnerabilities found'));
    } else {
      if (vulns.critical) console.log(`  ${red('CRITICAL')}: ${vulns.critical}`);
      if (vulns.high)     console.log(`  ${red('HIGH')}    : ${vulns.high}`);
      if (vulns.moderate) console.log(`  ${yellow('MODERATE')}: ${vulns.moderate}`);
      if (vulns.low)      console.log(`  ${green('LOW')}     : ${vulns.low}`);
      console.log(`\n  Run ${cyan('npm audit fix')} to auto-fix safe upgrades.`);
      console.log(`  Run ${cyan('npm audit')} for full CVE details and advisory links.`);
    }
  }

  // ── 3. BUNDLE SIZE ESTIMATES ─────────────────────────────────────────────
  printSection('Bundle Size Estimates (minified+gzip)');
  const heavyDeps = Object.keys(allDeps).filter(d => SIZE_KB[d]);
  if (heavyDeps.length === 0) {
    console.log(green('  ✓ No known heavy packages detected in dependencies'));
  } else {
    const sorted = heavyDeps.sort((a,b) => SIZE_KB[b] - SIZE_KB[a]);
    for (const dep of sorted) {
      const kb = SIZE_KB[dep];
      const bar = '█'.repeat(Math.min(40, Math.round(kb / 15)));
      const label = kb >= 100 ? red(kb + ' KB') : kb >= 40 ? yellow(kb + ' KB') : green(kb + ' KB');
      console.log(`  ${dep.padEnd(26)} ${label.padEnd(12)} ${bar}`);
    }
    console.log(`\n  ${cyan('Tip:')} Use bundlephobia.com for exact tree-shaken sizes.`);
  }

  // ── 4. ALTERNATIVES ───────────────────────────────────────────────────────
  printSection('Alternatives for Bloated / Deprecated Packages');
  const bloated = Object.keys(allDeps).filter(d => ALTERNATIVES[d]);
  if (bloated.length === 0) {
    console.log(green('  ✓ No commonly bloated packages found'));
  } else {
    for (const dep of bloated) {
      console.log(`  ${yellow('▸')} ${bold(dep)}`);
      console.log(`    → ${ALTERNATIVES[dep]}`);
    }
  }

  // ── SUMMARY ───────────────────────────────────────────────────────────────
  printSection('Summary');
  console.log(`  Total dependencies : ${depCount}`);
  console.log(`  Outdated           : ${outdatedKeys.length}`);
  const vulnTotal = (() => { try { const m = audit.metadata.vulnerabilities; return (m.critical||0)+(m.high||0)+(m.moderate||0)+(m.low||0); } catch { return 'n/a'; } })();
  console.log(`  Vulnerabilities    : ${vulnTotal}`);
  console.log(`  Bloated/replaceable: ${bloated.length}`);
  console.log('');
}

main();
