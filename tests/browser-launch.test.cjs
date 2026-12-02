const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const path = require('node:path');
const { WEBKIT_MACH_SERVICES, checkWebKitStartup, interpretProbe, scopedClose } =
  require('../scripts/browser-launch.cjs');

const helper = path.join(__dirname, '../scripts/browser-launch.cjs');
const darwin = process.platform === 'darwin';
const denyProfile = '(version 1) (allow default) (deny mach-lookup ' +
  WEBKIT_MACH_SERVICES.map(name => `(global-name "${name}")`).join(' ') + ')';

function playwrightAvailable() {
  try { require.resolve('playwright-core'); return true; } catch { return false; }
}

function runChild(source, { timeout = 30_000 } = {}) {
  const child = spawn(process.execPath, ['-e', source], { stdio: ['ignore', 'pipe', 'pipe'] });
  const output = { stdout: '', stderr: '' };
  child.stdout.on('data', chunk => { output.stdout += chunk; });
  child.stderr.on('data', chunk => { output.stderr += chunk; });
  const exited = new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('child timed out: ' + output.stderr)); }, timeout);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, ...output }); });
  });
  const ready = new Promise((resolve, reject) => {
    child.stdout.on('data', () => { if (output.stdout.includes('ready\n')) resolve(); });
    exited.then(result => reject(new Error('child exited before ready: ' + JSON.stringify(result))), reject);
  });
  // The normal run waits for exit directly, so handle readiness failure there too.
  void ready.catch(() => {});
  return { child, ready, exited };
}

function descendants(pid) {
  const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' })
    .trim().split('\n').map(line => line.trim().split(/\s+/).map(Number));
  const found = [];
  for (let queue = [pid]; queue.length;) {
    const parent = queue.shift();
    for (const [child, ppid] of rows) if (ppid === parent) { found.push(child); queue.push(child); }
  }
  return found;
}

const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('a sandbox that denies the window server and LaunchServices stops WebKit before launch', { skip: !darwin && 'macOS only' }, t => {
  const source = `
    const { launchBrowser } = require(${JSON.stringify(helper)});
    const launched = [];
    const fake = name => ({ name: () => name, launch: async () => {
      launched.push(name);
      return { contexts: () => [], close: async () => {} };
    } });
    (async () => {
      let error;
      try { await launchBrowser(fake('webkit')); } catch (caught) { error = caught; }
      await (await launchBrowser(fake('chromium'))).close();
      console.log(JSON.stringify({ launched, code: error?.code, message: error?.message }));
    })();`;
  const result = spawnSync('/usr/bin/sandbox-exec', ['-p', denyProfile, process.execPath, '-e', source],
    { encoding: 'utf8', timeout: 30_000 });
  if (/sandbox_apply/.test(result.stderr)) return t.skip('sandbox-exec cannot nest inside this sandbox');
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.launched, ['chromium']);
  assert.equal(report.code, 'WEBKIT_MACH_DENIED');
  for (const service of WEBKIT_MACH_SERVICES) assert.ok(report.message.includes(service));
  assert.match(report.message, /WebKit was not launched\.$/);
});

test('the WebKit startup check passes outside a sandbox', { skip: !darwin && 'macOS only' }, () => {
  assert.deepEqual(checkWebKitStartup(), Object.fromEntries(WEBKIT_MACH_SERVICES.map(service => [service, 0])));
});

test('probe failures have their own diagnostics', () => {
  assert.equal(checkWebKitStartup({ platform: 'linux' }), null);
  assert.throws(() => checkWebKitStartup({ platform: 'darwin', osascript: '/nonexistent/osascript' }),
    { code: 'WEBKIT_GUARD_FAILED', message: /check failed: \/nonexistent\/osascript was not found\. WebKit was not launched\./ });
  assert.throws(() => interpretProbe('execution error'), { code: 'WEBKIT_GUARD_FAILED', message: /unreadable output/ });
  assert.throws(() => interpretProbe('{"bootstrap":5,"services":{}}'), { code: 'WEBKIT_GUARD_FAILED', message: /bootstrap port/ });
  assert.throws(() => interpretProbe(JSON.stringify({ bootstrap: 0, services: { [WEBKIT_MACH_SERVICES[0]]: 0 } })),
    { code: 'WEBKIT_GUARD_FAILED', message: new RegExp('no lookup result for ' + WEBKIT_MACH_SERVICES[1]) });
  const oneDenied = { bootstrap: 0, services: { [WEBKIT_MACH_SERVICES[0]]: 0, [WEBKIT_MACH_SERVICES[1]]: 1100 } };
  assert.throws(() => interpretProbe(JSON.stringify(oneDenied)), error =>
    error.code === 'WEBKIT_MACH_DENIED' && error.message.includes(WEBKIT_MACH_SERVICES[1] + ' (1100)') &&
    !error.message.includes(WEBKIT_MACH_SERVICES[0]));
});

test('a scoped close runs once and removes its signal listeners when done', async () => {
  const before = process.listenerCount('SIGTERM');
  let calls = 0;
  const close = scopedClose(async () => { calls++; });
  assert.equal(process.listenerCount('SIGTERM'), before + 1);
  assert.equal(close(), close());
  await close();
  assert.equal(calls, 1);
  assert.equal(process.listenerCount('SIGTERM'), before);
});

test('a signal runs every open close once, skips released ones, then exits', async () => {
  const { child, ready, exited } = runChild(`
    const { scopedClose } = require(${JSON.stringify(helper)});
    const closed = [];
    const keepAlive = setInterval(() => {}, 1000);
    const open = scopedClose(async () => {
      await new Promise(r => setTimeout(r, 100));
      closed.push('open');
      clearInterval(keepAlive);
    });
    const finallyPath = () => open();
    process.on('SIGTERM', finallyPath);
    scopedClose(() => closed.push('released'))();
    process.on('exit', code => console.log(JSON.stringify({ closed, code })));
    console.log('ready');`);
  await ready;
  child.kill('SIGTERM');
  const result = await exited;
  assert.equal(result.code, 143, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.split('\n')[1]), { closed: ['released', 'open'], code: 143 });
});

test('WebKit closes on a normal run and on a signal', { skip: process.platform === 'win32' || !playwrightAvailable() }, async () => {
  const normal = runChild(`
    const { webkit } = require('playwright-core');
    const { launchBrowser } = require(${JSON.stringify(helper)});
    (async () => {
      const { browser, close } = await launchBrowser(webkit, { headless: true });
      try {
        const context = await browser.newContext();
        await (await context.newPage()).setContent('<p>ok</p>');
      } finally { await close(); }
      console.log('ready');
      console.log(JSON.stringify(['SIGINT', 'SIGTERM', 'SIGHUP'].map(signal => process.listenerCount(signal))));
    })();`);
  const done = await normal.exited;
  assert.equal(done.code, 0, done.stderr);
  assert.equal(done.stdout.trim().split('\n').at(-1), '[0,0,0]');

  const signalled = runChild(`
    const { webkit } = require('playwright-core');
    const { launchBrowser } = require(${JSON.stringify(helper)});
    (async () => {
      const { browser } = await launchBrowser(webkit, { headless: true });
      await browser.newContext();
      console.log('ready');
    })();`);
  await signalled.ready;
  const spawned = descendants(signalled.child.pid);
  assert.ok(spawned.length > 0, 'no browser process found');
  signalled.child.kill('SIGTERM');
  const result = await signalled.exited;
  assert.equal(result.code, 143, result.stderr);
  for (let attempt = 0; spawned.some(alive) && attempt < 50; attempt++) await new Promise(r => setTimeout(r, 100));
  assert.deepEqual(spawned.filter(alive), []);
});
