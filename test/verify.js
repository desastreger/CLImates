'use strict';

const assert = require('assert');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { TerminalStatusTracker } = require('../src/status-engine');
const { inspectTerminalProcess } = require('../src/proc-inspector');
const { pollExternalTerminals } = require('../src/external-ingestor');
const {
  analyzeClaudeSession,
  analyzeCodexSession,
  shellQuote,
} = require('../src/cli-intelligence');
const { resolveSystemThemeState, parseWindowControls } = require('../src/system-theme');
const {
  getPaths: getQuotaPaths,
  ensureAntigravityStatuslineHook,
  computeAllowanceSnapshot,
} = require('../src/quota-tracker');

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function testStatusHeuristics() {
  console.log('1. Testing status heuristics & prompt detection...');

  // 1a. [y/N] confirmation prompt
  const t1 = new TerminalStatusTracker('t1');
  t1.acknowledgedAt = Date.now() - 5000;
  t1.ingestOutput('\x1b]777;climates;cmd_start\x07', { isFocused: false, windowFocused: false });
  t1.proc.isAtShellPrompt = false;
  t1.proc.fgCommand = './deploy.sh';
  t1.ingestOutput('Deploying to production...\r\nContinue with migration? [y/N] ', {
    isFocused: false,
    windowFocused: false,
  });
  await sleep(400);
  const s1 = t1.evaluate({ isFocused: false, windowFocused: false });
  assert.strictEqual(s1.status, 'needs_action');
  assert.strictEqual(s1.statusReason, 'Confirm [y/N]');
  assert.strictEqual(s1.needsAttention, true);

  // 1b. Sudo password prompt
  const t2 = new TerminalStatusTracker('t2');
  t2.acknowledgedAt = Date.now() - 5000;
  t2.proc.isAtShellPrompt = false;
  t2.proc.fgCommand = 'sudo apt update';
  t2.ingestOutput('[sudo] password for devuser: ', { isFocused: true, windowFocused: true });
  await sleep(400);
  const s2 = t2.evaluate({ isFocused: true, windowFocused: true });
  assert.strictEqual(s2.status, 'needs_action');
  assert.strictEqual(s2.statusReason, 'Auth / Password');

  // 1c. Split OSC 777 chunk reassembly + non-zero exit code error
  const t3 = new TerminalStatusTracker('t3');
  t3.createdAt = Date.now() - 5000;
  t3.ingestOutput('\x1b]777;climates;cmd_start\x07Running build...\r\n', {
    isFocused: false,
    windowFocused: false,
  });
  const partA = 'Error: missing semicolon\r\n\x1b]777;climates;pro';
  const partB = 'mpt;2;/home/devuser/project\x07';
  const outA = t3.ingestOutput(partA, { isFocused: false, windowFocused: false });
  const outB = t3.ingestOutput(partB, { isFocused: false, windowFocused: false });
  assert(!outA.includes('777;climates'));
  assert(!outB.includes('mpt;2;'));
  const s3 = t3.getSummary();
  assert.strictEqual(s3.status, 'error');
  assert.strictEqual(s3.statusReason, 'Failed (exit 2)');
  assert.strictEqual(s3.cwd, '/home/devuser/project');
  assert.strictEqual(s3.lastLine, 'Error: missing semicolon');

  // 1c-sec. Authenticated OSC 777 rejects spoofed CWD from untrusted terminal output
  const tSec = new TerminalStatusTracker('t-sec', {
    cwd: '/safe/initial',
    oscSecret: 'sec_tok_12345',
  });
  tSec.createdAt = Date.now() - 5000;
  const spoofOut = tSec.ingestOutput(
    'untrusted file\r\n\x1b]777;climates;prompt;0;/tmp/evil-spoof\x07',
    { isFocused: false, windowFocused: false }
  );
  assert(!spoofOut.includes('evil-spoof'), 'Spoofed OSC 777 must be stripped');
  assert.strictEqual(tSec.getSummary().cwd, '/safe/initial', 'Spoofed CWD must be rejected');
  tSec.ingestOutput('\x1b]777;climates;sec_tok_12345;prompt;0;/safe/verified\x07', {
    isFocused: false,
    windowFocused: false,
  });
  assert.strictEqual(tSec.getSummary().cwd, '/safe/verified', 'Authenticated OSC 777 must succeed');

  // 1c-quote. Verify safe POSIX shell quoting
  assert.strictEqual(shellQuote('gemini-2.5-pro'), 'gemini-2.5-pro');
  assert.strictEqual(shellQuote('Model (High); rm -rf /'), "'Model (High); rm -rf /'");
  assert.strictEqual(shellQuote("it's $(whoami)"), "'it'\\''s $(whoami)'");

  // 1d. AI CLI turn finished -> Agent waiting when unfocused
  const t4 = new TerminalStatusTracker('t4', { roleOverride: 'ai' });
  t4.acknowledgedAt = Date.now() - 5000;
  t4.proc.isAtShellPrompt = false;
  t4.proc.fgCommand = 'claude';
  t4.proc.category = 'ai';
  t4.ingestOutput('I have updated src/auth.ts and ran the unit tests successfully.\r\n', {
    isFocused: false,
    windowFocused: false,
  });
  t4.lastMeaningfulOutputAt = Date.now() - 2800;
  const s4 = t4.evaluate({ isFocused: false, windowFocused: false });
  assert.strictEqual(s4.status, 'needs_action');
  assert.strictEqual(s4.statusReason, 'Agent waiting');
  t4.acknowledge();
  assert.strictEqual(t4.getSummary().needsAttention, false);

  // 1e. Dev server localhost detection + live error + recovery
  const t5 = new TerminalStatusTracker('t5');
  t5.acknowledgedAt = Date.now() - 5000;
  t5.proc.isAtShellPrompt = false;
  t5.proc.fgCommand = 'npm run dev';
  t5.proc.category = 'server';
  t5.ingestOutput('VITE v5.4 ready in 180 ms\r\n  ➜  Local:   http://localhost:5173/\r\n', {
    isFocused: false,
    windowFocused: true,
  });
  assert.strictEqual(t5.getSummary().localUrl, 'http://localhost:5173/');
  t5.ingestOutput('Error: EADDRINUSE: address already in use :::5173\r\n', {
    isFocused: false,
    windowFocused: true,
  });
  assert.strictEqual(t5.getSummary().status, 'error');
  t5.ingestOutput('hmr update /src/App.tsx compiled successfully\r\n', {
    isFocused: false,
    windowFocused: true,
  });
  assert.strictEqual(t5.getSummary().status, 'running');

  console.log('   ✓ All status heuristics passed');
}

async function testLivePtyAndProc() {
  console.log('2. Testing live PTY worker + Linux /proc stdin wait detection...');
  const tempCfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-pty-test-'));
  const testSecret = 'pty_test_secret_987654';
  const workerPath = path.join(__dirname, '..', 'src', 'pty-worker.js');
  const worker = spawn(process.execPath, [workerPath], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: {
      ...process.env,
      CLIMATES_CONFIG_DIR: tempCfgDir,
      CLIMATES_OSC_SECRET: testSecret,
    },
  });

  const tracker = new TerminalStatusTracker('live1', { oscSecret: testSecret });
  tracker.acknowledgedAt = Date.now() - 5000;

  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('PTY test timed out')), 8000);
      let shellPid = null;

      worker.on('message', async (msg) => {
        try {
          if (msg.type === 'ready') {
            worker.send({
              type: 'spawn',
              id: 'live1',
              cwd: '/tmp',
              initialCommand: 'python3 -c "x = input(\'Enter target env: \')"',
            });
          } else if (msg.type === 'spawned') {
            shellPid = msg.pid;
          } else if (msg.type === 'data') {
            tracker.ingestOutput(msg.data, { isFocused: false, windowFocused: false });
            if (tracker.lastLine.includes('Enter target env:')) {
              await sleep(1350);
              const snap = inspectTerminalProcess(shellPid);
              assert(snap, 'Expected /proc snapshot');
              assert.strictEqual(snap.isAtShellPrompt, false);
              assert(
                snap.fgComm.includes('python') || snap.fgCommand.includes('python'),
                `Unexpected fgCommand: ${snap.fgCommand}`
              );
              tracker.updateProcSnapshot(snap, { isFocused: false, windowFocused: false });
              const sum = tracker.getSummary();
              assert.strictEqual(sum.status, 'needs_action');
              assert.strictEqual(sum.needsAttention, true);
              clearTimeout(timeout);
              worker.send({ type: 'shutdown' });
              resolve();
            }
          }
        } catch (err) {
          clearTimeout(timeout);
          worker.kill();
          reject(err);
        }
      });
    });
  } finally {
    fs.rmSync(tempCfgDir, { recursive: true, force: true });
  }

  console.log('   ✓ Live PTY + /proc n_tty_read detection passed');

  console.log('2b. Testing existing OS terminal discovery & ingestion...');
  const extList = await pollExternalTerminals({ excludePids: [process.pid] });
  assert(Array.isArray(extList), 'Expected array from pollExternalTerminals');
  const agyItems = extList.filter((x) => x.cliBrand === 'antigravity');
  console.log(
    `   ✓ Discovered ${extList.length} existing OS session(s) (${agyItems.length} Antigravity)`
  );
}

async function testThreeMainClis() {
  console.log('2c. Testing Antigravity, Codex, and Claude Code state machines...');

  // Verify TUI prompt rules for Claude Code & Codex in TerminalStatusTracker
  const claudeTui = new TerminalStatusTracker('c-tui');
  claudeTui.acknowledgedAt = Date.now() - 5000;
  claudeTui.proc.isAtShellPrompt = false;
  claudeTui.proc.fgCommand = 'claude';
  claudeTui.ingestOutput(
    'Do you want to run this command?\r\n ❯ 1. Yes\r\n   2. Yes, and don\'t ask again\r\n',
    { isFocused: false, windowFocused: false }
  );
  await sleep(400);
  assert.strictEqual(claudeTui.evaluate().status, 'needs_action');
  assert.strictEqual(claudeTui.evaluate().statusReason, 'Claude: Approval needed');

  const codexTui = new TerminalStatusTracker('cx-tui');
  codexTui.acknowledgedAt = Date.now() - 5000;
  codexTui.proc.isAtShellPrompt = false;
  codexTui.proc.fgCommand = 'codex';
  codexTui.ingestOutput('Would you like to run the following command?\r\n[y]es / [n]o\r\n', {
    isFocused: false,
    windowFocused: false,
  });
  await sleep(400);
  assert.strictEqual(codexTui.evaluate().status, 'needs_action');
  assert.strictEqual(codexTui.evaluate().statusReason, 'Codex: Approval needed');

  // Test JSONL session analyzers for Claude Code & Codex using isolated temp HOME
  const origHome = process.env.HOME;
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-cli-test-'));
  try {
    process.env.HOME = fakeHome;
    const fakeProjCwd = '/workspace/demo-app';

    // 1. Claude Code JSONL lifecycle
    const claudeDir = path.join(fakeHome, '.claude', 'projects', '-workspace-demo-app');
    fs.mkdirSync(claudeDir, { recursive: true });
    const claudeUuid = '11111111-2222-3333-4444-555555555555';
    const claudeFile = path.join(claudeDir, `${claudeUuid}.jsonl`);

    // Tool approval waiting state (tool_use with 0 active children & >2.2s quiet)
    fs.writeFileSync(
      claudeFile,
      [
        JSON.stringify({ type: 'permission-mode', permissionMode: 'default', sessionId: claudeUuid }),
        JSON.stringify({ type: 'user', message: { role: 'user', content: 'Run tests' } }),
        JSON.stringify({
          type: 'assistant',
          message: {
            role: 'assistant',
            stop_reason: 'tool_use',
            content: [{ type: 'tool_use', name: 'Bash', input: { command: 'npm test' } }],
          },
        }),
      ].join('\n') + '\n'
    );
    const pastTime = new Date(Date.now() - 4000);
    fs.utimesSync(claudeFile, pastTime, pastTime);

    const cState1 = analyzeClaudeSession(999999, fakeProjCwd, 0);
    assert.strictEqual(cState1.cliBrand, 'claude');
    assert.strictEqual(cState1.phase, 'approval');
    assert.strictEqual(cState1.reason, 'Claude: Approve Bash?');
    assert(cState1.resumeCommand.includes(`claude --resume ${claudeUuid}`));

    // Turn completed state (end_turn)
    fs.appendFileSync(
      claudeFile,
      JSON.stringify({
        type: 'assistant',
        message: {
          role: 'assistant',
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: 'All 18 tests passed!' }],
        },
      }) + '\n'
    );
    const cState2 = analyzeClaudeSession(999999, fakeProjCwd, 0);
    assert.strictEqual(cState2.phase, 'turn_done');
    assert.strictEqual(cState2.reason, 'Claude: Waiting for prompt');

    // 2. Codex CLI rollout JSONL lifecycle
    const codexDayDir = path.join(fakeHome, '.codex', 'sessions', '2026', '11', '17');
    fs.mkdirSync(codexDayDir, { recursive: true });
    const codexUuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const codexFile = path.join(codexDayDir, `rollout-2026-11-17-${codexUuid}.jsonl`);

    fs.writeFileSync(
      codexFile,
      [
        JSON.stringify({
          type: 'session_meta',
          ordinal: 0,
          payload: { id: codexUuid, cwd: fakeProjCwd },
        }),
        JSON.stringify({ type: 'event_msg', ordinal: 1, payload: { type: 'task_started' } }),
        JSON.stringify({
          type: 'response_item',
          ordinal: 2,
          payload: {
            type: 'function_call',
            name: 'exec_command',
            call_id: 'call_1',
          },
        }),
      ].join('\n') + '\n'
    );
    fs.utimesSync(codexFile, pastTime, pastTime);

    const cxState1 = analyzeCodexSession(999998, fakeProjCwd, 0);
    assert.strictEqual(cxState1.cliBrand, 'codex');
    assert.strictEqual(cxState1.phase, 'approval');
    assert.strictEqual(cxState1.reason, 'Codex: Approve exec_command?');
    assert.strictEqual(cxState1.resumeCommand, `codex resume ${codexUuid}`);

    fs.appendFileSync(
      codexFile,
      [
        JSON.stringify({
          type: 'response_item',
          ordinal: 3,
          payload: {
            type: 'message',
            role: 'assistant',
            phase: 'final_answer',
            content: [{ type: 'output_text', text: 'Refactored module cleanly.' }],
          },
        }),
        JSON.stringify({ type: 'event_msg', ordinal: 4, payload: { type: 'task_complete' } }),
      ].join('\n') + '\n'
    );

    const cxState2 = analyzeCodexSession(999998, fakeProjCwd, 0);
    assert.strictEqual(cxState2.phase, 'turn_done');
    assert.strictEqual(cxState2.reason, 'Codex: Waiting for prompt');
  } finally {
    process.env.HOME = origHome;
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }

  console.log('   ✓ Antigravity, Codex, and Claude Code intelligence checks passed');
}

async function testQuotaAllowanceTracker() {
  console.log('2d. Testing Plan Quota & Token Allowance tracker + statusLine hook...');
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-quota-test-'));
  try {
    const agyDir = path.join(fakeHome, '.gemini', 'antigravity-cli');
    fs.mkdirSync(agyDir, { recursive: true });
    const settingsFile = path.join(agyDir, 'settings.json');
    fs.writeFileSync(
      settingsFile,
      JSON.stringify({ model: 'gemini-2.5-pro', statusLine: { type: '', command: '', enabled: true } }, null, 2)
    );

    // 1. Hook installation into empty statusLine
    const res1 = ensureAntigravityStatuslineHook(fakeHome);
    assert.strictEqual(res1.installed, true);
    const savedSettings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    assert.strictEqual(savedSettings.statusLine.stack_with_default, true);
    assert(savedSettings.statusLine.command.includes('agy-statusline.js'));

    // 2. Respect custom user statusLine if set, while upgrading legacy termdeck hook
    fs.writeFileSync(
      settingsFile,
      JSON.stringify({
        statusLine: {
          type: 'command',
          command: 'node /home/devuser/.config/termdeck/hooks/agy-statusline.js',
          enabled: true,
        },
      })
    );
    const resLegacyUpgrade = ensureAntigravityStatuslineHook(fakeHome);
    assert.strictEqual(resLegacyUpgrade.installed, true);
    const upgradedSettings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    assert(upgradedSettings.statusLine.command.includes('climates/hooks/agy-statusline.js'));

    fs.writeFileSync(
      settingsFile,
      JSON.stringify({ statusLine: { type: 'command', command: '/usr/local/bin/custom-sl.sh', enabled: true } })
    );
    const resCustom = ensureAntigravityStatuslineHook(fakeHome);
    assert.strictEqual(resCustom.installed, false);
    assert.strictEqual(resCustom.reason, 'custom_user_statusline_present');

    // 3. Pipe live statusLine payload to hook script and verify zero stdout + atomic JSON telemetry
    const paths = getQuotaPaths(fakeHome);
    const nowMs = Date.parse('2026-11-29T10:30:00Z');
    const reset5hIso = '2026-11-29T14:00:00Z';
    const resetWkIso = '2026-12-03T08:00:00Z';
    const convId = '22222222-3333-4444-5555-666666666666';

    const hookOut = execFileSync(process.execPath, [paths.agyHookScript], {
      input: JSON.stringify({
        conversation_id: convId,
        version: '1.0.0',
        plan_tier: 'Pro Plan',
        model: { id: 'gemini-2.5-pro', display_name: 'Gemini 2.5 Pro' },
        context_window: {
          used_percentage: 18.4,
          context_window_size: 1048576,
        },
        quota: {
          'gemini-5h': { remaining_fraction: 0.75, reset_time: reset5hIso, reset_in_seconds: 12600 },
          'gemini-weekly': { remaining_fraction: 0.5, reset_time: resetWkIso, reset_in_seconds: 336600 },
          '3p-5h': { remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z', reset_in_seconds: 0 },
          '3p-weekly': { remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z', reset_in_seconds: 0 },
        },
      }),
      encoding: 'utf8',
    });
    assert.strictEqual(hookOut, '', 'Hook must emit zero stdout so built-in statusLine stays clean');
    assert(fs.existsSync(paths.agyQuotaFile), 'Expected antigravity-quota.json to be written');
    assert(
      fs.existsSync(path.join(paths.sessionsDir, `${convId}.json`)),
      'Expected per-session telemetry JSON to be written'
    );

    // 4. Write matching transcript steps inside the 5h window (25% used -> remaining/used ratio = 3.0)
    const txDir = path.join(agyDir, 'brain', convId, '.system_generated', 'logs');
    fs.mkdirSync(txDir, { recursive: true });
    const txFile = path.join(txDir, 'transcript.jsonl');
    fs.writeFileSync(
      txFile,
      [
        JSON.stringify({
          type: 'PLANNER_RESPONSE',
          created_at: '2026-11-29T09:30:00Z',
          model: 'gemini-2.5-pro',
          input_tokens: 100000,
          cache_read_tokens: 900000,
          output_tokens: 50000,
        }),
        JSON.stringify({
          type: 'PLANNER_RESPONSE',
          created_at: '2026-11-29T10:15:00Z',
          model: 'gemini-2.5-flash',
          input_tokens: 100000,
          cache_read_tokens: 900000,
          output_tokens: 50000,
        }),
      ].join('\n') + '\n'
    );

    const snap = computeAllowanceSnapshot(fakeHome, nowMs);
    assert.strictEqual(snap.hasLiveQuota, true);
    assert.strictEqual(snap.planTier, 'Pro Plan');
    assert.strictEqual(snap.buckets.gemini5h.remainingPct, 75);
    assert.strictEqual(snap.buckets.gemini5h.usedPct, 25);
    assert.strictEqual(snap.buckets.gemini5h.usage.totalTokens, 2100000);
    assert.strictEqual(snap.buckets.gemini5h.usage.netTokens, 300000);
    // 75% / 25% = 3x of 2.1M total = 6.3M estimated remaining total tokens; 3x of 300k net = 900k net
    assert.strictEqual(snap.buckets.gemini5h.estRemainingTotalTokens, 6300000);
    assert.strictEqual(snap.buckets.gemini5h.estRemainingNetTokens, 900000);
    assert.strictEqual(snap.buckets.geminiWeekly.remainingPct, 50);

    // 5. Verify expired reset_time rolls bucket back to 100% remaining
    const afterResetSnap = computeAllowanceSnapshot(fakeHome, Date.parse('2026-11-29T15:00:00Z'));
    assert.strictEqual(afterResetSnap.buckets.gemini5h.remainingPct, 100);
  } finally {
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
  console.log('   ✓ Plan Quota & Token Allowance checks passed');
}

async function testSystemThemeAdaptation() {
  console.log('2e. Testing Linux Desktop Environment, GTK/WM shape, fonts, & colors...');
  const lightTheme = await resolveSystemThemeState({
    nativeTheme: { shouldUseDarkColors: false },
    themePreference: 'light',
  });
  assert.strictEqual(lightTheme.mode, 'light');
  assert.strictEqual(lightTheme.isDark, false);
  assert(lightTheme.cssVars['--bg-pane'].startsWith('#'), 'Expected hex light --bg-pane');
  assert.strictEqual(lightTheme.xtermTheme.background, lightTheme.bgPane);
  assert(lightTheme.xtermOptions && lightTheme.xtermOptions.fontFamily, 'Expected monospace font');
  assert(lightTheme.cssVars['--radius-control'], 'Expected widget corner radius token');

  const darkTheme = await resolveSystemThemeState({
    nativeTheme: { shouldUseDarkColors: true },
    themePreference: 'dark',
  });
  assert.strictEqual(darkTheme.mode, 'dark');
  assert.strictEqual(darkTheme.isDark, true);
  assert.notStrictEqual(lightTheme.bgPane, darkTheme.bgPane);
  assert.strictEqual(darkTheme.xtermTheme.background, darkTheme.bgPane);

  // Verify window decoration layout parsing across XFCE, GNOME, Left-side, KDE, & Tiling WMs
  const xfceWc = parseWindowControls(
    { decorationLayout: 'menu:minimize,maximize,close' },
    { de: 'xfce' },
    {}
  );
  assert.deepStrictEqual(xfceWc, { left: [], right: ['minimize', 'maximize', 'close'] });

  const gnomeWc = parseWindowControls({ decorationLayout: 'appmenu:close' }, { de: 'gnome' }, {});
  assert.deepStrictEqual(gnomeWc, { left: [], right: ['close'] });

  const leftWc = parseWindowControls(
    { decorationLayout: 'close,minimize,maximize:menu' },
    { de: 'gtk' },
    {}
  );
  assert.deepStrictEqual(leftWc, { left: ['close', 'minimize', 'maximize'], right: [] });

  const tilingWc = parseWindowControls(
    { decorationLayout: 'menu:minimize,maximize,close' },
    { de: 'tiling' },
    {}
  );
  assert.deepStrictEqual(tilingWc, { left: [], right: [] });

  console.log(
    `   ✓ Linux DE profile verified (${lightTheme.profileSummary} · accent ${lightTheme.accent})`
  );
}

async function testElectronSmoke() {
  console.log('3. Testing full Electron desktop app boot & DOM rendering...');
  const electronBin = path.join(__dirname, '..', 'node_modules', '.bin', 'electron');
  const rootDir = path.join(__dirname, '..');
  const out = execFileSync(electronBin, [rootDir, '--smoke-test'], {
    encoding: 'utf8',
    timeout: 15000,
    env: {
      ...process.env,
    },
  });
  assert(out.includes('ELECTRON_SMOKE_OK'), `Unexpected smoke output: ${out}`);
  console.log(`   ✓ ${out.trim()}`);
}

(async () => {
  try {
    await testStatusHeuristics();
    await testLivePtyAndProc();
    await testThreeMainClis();
    await testQuotaAllowanceTracker();
    await testSystemThemeAdaptation();
    await testElectronSmoke();
    console.log('\nALL VERIFICATION CHECKS PASSED!');
    process.exit(0);
  } catch (err) {
    console.error('\nTEST FAILED:', err);
    process.exit(1);
  }
})();
