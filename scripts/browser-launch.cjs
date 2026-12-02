// Test and driver helper: launch Playwright browsers with a macOS WebKit
// startup guard and an orderly close when the process is interrupted.
// Callers pass their own Playwright browser type, so this file has no dependencies.
const { execFileSync } = require('node:child_process');
const { constants } = require('node:os');

const WEBKIT_MACH_SERVICES = ['com.apple.windowserver.active', 'com.apple.coreservices.launchservicesd'];
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

// WebKit aborts inside HIServices before Playwright sees a browser when a sandbox
// denies these mach lookups. Ask the bootstrap server the same question first.
const PROBE = `
ObjC.bindFunction('mach_task_self', ['unsigned int', []]);
ObjC.bindFunction('task_get_special_port', ['int', ['unsigned int', 'int', 'unsigned int *']]);
ObjC.bindFunction('bootstrap_look_up', ['int', ['unsigned int', 'char *', 'unsigned int *']]);
function run(argv) {
  const port = Ref();
  const bootstrap = $.task_get_special_port($.mach_task_self(), 4, port);
  const services = {};
  if (bootstrap === 0) for (const service of argv) services[service] = $.bootstrap_look_up(port[0], service, Ref());
  return JSON.stringify({ bootstrap, services });
}`;

let webkitChecked = false;

function guardError(code, message) {
  return Object.assign(new Error(message + ' WebKit was not launched.'), { code });
}

function interpretProbe(stdout, services = WEBKIT_MACH_SERVICES) {
  let result;
  try {
    result = JSON.parse(String(stdout).trim());
  } catch {
    throw guardError('WEBKIT_GUARD_FAILED',
      'WebKit startup check failed: osascript returned unreadable output ' + JSON.stringify(String(stdout).slice(0, 200)) + '.');
  }
  if (result?.bootstrap !== 0) {
    throw guardError('WEBKIT_GUARD_FAILED',
      'WebKit startup check failed: osascript could not read the bootstrap port (kern_return ' + result?.bootstrap + ').');
  }
  const codes = services.map(service => [service, result.services?.[service]]);
  const unreadable = codes.filter(([, code]) => !Number.isInteger(code));
  if (unreadable.length) {
    throw guardError('WEBKIT_GUARD_FAILED',
      'WebKit startup check failed: osascript gave no lookup result for ' + unreadable.map(([s]) => s).join(', ') + '.');
  }
  const denied = codes.filter(([, code]) => code !== 0);
  if (denied.length) {
    throw guardError('WEBKIT_MACH_DENIED',
      'WebKit cannot start here: macOS refused mach-lookup for ' +
      denied.map(([service, code]) => service + ' (' + code + ')').join(' and ') +
      '. Use a macOS session with access to these services or run the WebKit checks in CI.');
  }
  return Object.fromEntries(codes);
}

function checkWebKitStartup({ platform = process.platform, osascript = '/usr/bin/osascript', services = WEBKIT_MACH_SERVICES } = {}) {
  if (platform !== 'darwin') return null;
  let stdout;
  try {
    stdout = execFileSync(osascript, ['-l', 'JavaScript', '-e', PROBE, ...services],
      { encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    const detail = error.code === 'ENOENT' ? osascript + ' was not found'
      : error.signal ? 'osascript was stopped by ' + error.signal
      : error.status != null ? 'osascript exited with ' + error.status + (error.stderr ? ': ' + String(error.stderr).trim() : '')
      : error.message;
    throw guardError('WEBKIT_GUARD_FAILED', 'WebKit startup check failed: ' + detail + '.');
  }
  return interpretProbe(stdout, services);
}

// Signal cleanups are scoped: listeners exist only while something is open, and
// every close is coalesced so the signal path and the caller's finally share it.
const cleanups = new Set();
let signalled = null;

function onProcessSignal(signal) {
  if (signalled) return;
  signalled = signal;
  process.exitCode = 128 + constants.signals[signal];
  void Promise.allSettled([...cleanups].map(close => close()));
}

function syncListeners() {
  for (const signal of SIGNALS) {
    const has = process.listeners(signal).includes(onProcessSignal);
    if (cleanups.size && !has) process.on(signal, onProcessSignal);
    if (!cleanups.size && has) process.off(signal, onProcessSignal);
  }
}

function scopedClose(close) {
  let closing;
  const run = () => closing ??= Promise.resolve().then(close).finally(() => {
    cleanups.delete(run);
    syncListeners();
  });
  cleanups.add(run);
  syncListeners();
  return run;
}

function checkInterrupted() {
  if (signalled) throw new Error('Browser checks interrupted by ' + signalled);
}

async function launchBrowser(browserType, options = {}) {
  checkInterrupted();
  if (browserType.name() === 'webkit' && !webkitChecked) {
    checkWebKitStartup();
    webkitChecked = true;
  }
  // The scoped handler below replaces Playwright's signal handlers so callers'
  // other resources close too; Playwright keeps its synchronous exit kill.
  const launching = browserType.launch({ ...options, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
  const close = scopedClose(() => launching.then(async browser => {
    try {
      await Promise.allSettled(browser.contexts().map(context => context.close()));
    } finally {
      await browser.close();
    }
  }, () => {}));
  try {
    const browser = await launching;
    checkInterrupted();
    return { browser, close };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { WEBKIT_MACH_SERVICES, checkWebKitStartup, interpretProbe, launchBrowser, scopedClose, checkInterrupted };
