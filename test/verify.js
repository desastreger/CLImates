'use strict';

const assert = require('assert');
const { spawn, execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { TerminalStatusTracker } = require('../src/status-engine');
const { inspectTerminalProcess, inspectProcessFromGraph } = require('../src/proc-inspector');
const { pollExternalTerminals } = require('../src/external-ingestor');
const { computeAdaptiveTileBoxes } = require('../src/platform');
const {
  analyzeAntigravitySession,
  analyzeClaudeSession,
  analyzeCodexSession,
  parseAntigravityConversation,
  discoverAntigravityArtifacts,
  resolveAuthorizedSessionFile,
  stageSessionAttachment,
  sniffBufferMediaFormat,
  convertBmpBufferToPng,
  shellQuote,
} = require('../src/cli-intelligence');
const RichTranscript = require('../src/renderer/rich-transcript');
const CliCommands = require('../src/renderer/cli-commands');
const AppSettings = require('../src/renderer/app-settings');
const ModelCatalog = require('../src/model-catalog');
const { resolveSystemThemeState, parseWindowControls } = require('../src/system-theme');
const {
  getPaths: getQuotaPaths,
  ensureAntigravityStatuslineHook,
  computeAllowanceSnapshot,
  evaluateQuotaAlerts,
} = require('../src/quota-tracker');
const {
  TailscaleRemoteServer,
  ScrollbackBuffer,
  isAllowedClientIp,
  isTailscaleIpv4,
  deriveShortPairingCode,
  matchesAccessTokenOrShortCode,
} = require('../src/tailscale-remote');
const { encodeQrMatrix, renderQrSvg, renderQrTerminal } = require('../src/qr-svg');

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
    const afterResetMs = Date.parse('2026-11-29T15:00:00Z');
    const afterResetSnap = computeAllowanceSnapshot(fakeHome, afterResetMs);
    assert.strictEqual(afterResetSnap.buckets.gemini5h.remainingPct, 100);

    // 6. Verify Quota Alert Evaluator:
    //    - Initial probe records usage on 5h bucket without false-firing <24h unused alert on 5h window
    const eval1 = evaluateQuotaAlerts(null, snap, nowMs);
    assert.strictEqual(
      eval1.triggeredAlerts.length,
      0,
      '5h window must not false-trigger <24h unused alert on initial active window'
    );

    //    - Next hourly probe after 5h window reset fires limit_reset notification once
    const evalReset = evaluateQuotaAlerts(eval1.nextState, afterResetSnap, afterResetMs);
    assert.strictEqual(evalReset.triggeredAlerts.length, 1);
    assert.strictEqual(evalReset.triggeredAlerts[0].kind, 'limit_reset');
    assert.strictEqual(evalReset.triggeredAlerts[0].bucketId, 'gemini-5h');

    //    - Re-running hourly probe on the same reset state must deduplicate (0 new alerts)
    const evalResetRepeat = evaluateQuotaAlerts(
      evalReset.nextState,
      afterResetSnap,
      afterResetMs + 3600 * 1000
    );
    assert.strictEqual(evalResetRepeat.triggeredAlerts.length, 0);

    //    - Multi-day / Weekly limits within 24h of reset with >=35% untouched tokens fire expiring_unused once
    const nearWeeklyMs = Date.parse('2026-12-02T14:00:00Z'); // 18h before 2026-12-03T08:00:00Z, 50% remaining
    const nearWeeklySnap = computeAllowanceSnapshot(fakeHome, nearWeeklyMs);
    nearWeeklySnap.codex = {
      provider: 'codex',
      label: 'Codex',
      planTier: 'OpenAI PRO',
      windowLabel: 'Weekly Window',
      windowDurationMs: 7 * 86400 * 1000,
      remainingPct: 82,
      usedPct: 18,
      resetsAtMs: nearWeeklyMs + 10 * 3600 * 1000,
      resetsInSec: 10 * 3600,
    };
    const evalExpiring = evaluateQuotaAlerts(evalResetRepeat.nextState, nearWeeklySnap, nearWeeklyMs);
    const expKinds = evalExpiring.triggeredAlerts.map((a) => `${a.service}:${a.kind}`).sort();
    assert.deepStrictEqual(expKinds, [
      'Antigravity:expiring_unused',
      'OpenAI Codex:expiring_unused',
    ]);

    //    - Subsequent hourly probe with +-5s reset jitter must NOT duplicate expiring_unused alerts
    nearWeeklySnap.codex.resetsAtMs += 4000;
    const evalExpiringJitter = evaluateQuotaAlerts(
      evalExpiring.nextState,
      nearWeeklySnap,
      nearWeeklyMs + 3600 * 1000
    );
    assert.strictEqual(evalExpiringJitter.triggeredAlerts.length, 0);

    // 7. Verify ask_question A1/A2 answer highlighting extraction in Antigravity transcripts
    const qConvId = '77777777-8888-4999-aaaa-bbbbbbbbbbbb';
    const qLogsDir = path.join(agyDir, 'brain', qConvId, '.system_generated', 'logs');
    fs.mkdirSync(qLogsDir, { recursive: true });
    const qTxFile = path.join(qLogsDir, 'transcript.jsonl');
    fs.writeFileSync(
      qTxFile,
      [
        JSON.stringify({
          step_index: 1,
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          content: 'Choose cleanup strategy:',
          tool_calls: [
            {
              name: 'ask_question',
              args: {
                questions: JSON.stringify([
                  {
                    question: 'How should we proceed?',
                    options: ['(Recommended) Safe cleanup', 'Full wipe'],
                  },
                ]),
              },
            },
          ],
        }),
        JSON.stringify({
          step_index: 2,
          type: 'GENERIC',
          status: 'DONE',
          content: 'Created At: 2026-12-07T11:16:31Z\nCompleted At: 2026-12-07T11:17:28Z\nA1: (Recommended) Safe cleanup',
        }),
      ].join('\n') + '\n'
    );
    const parsedQ = parseAntigravityConversation(qConvId, { homeDir: fakeHome, useCache: false });
    const qFeedItem = parsedQ.feed.find((f) => f.kind === 'question');
    assert(qFeedItem && qFeedItem.tools && qFeedItem.tools[0].answered === true);
    assert.deepStrictEqual(qFeedItem.tools[0].questions[0].selectedOptionIndices, [0]);

    // 8. Verify autonomous scheduled wakeups (SYSTEM_MESSAGE -> PLANNER_RESPONSE) do not false-trigger turn_done / Needs prompt
    const schedConvId = '88888888-9999-4aaa-bbbb-cccccccccccc';
    const schedLogsDir = path.join(agyDir, 'brain', schedConvId, '.system_generated', 'logs');
    fs.mkdirSync(schedLogsDir, { recursive: true });
    fs.writeFileSync(
      path.join(schedLogsDir, 'transcript.jsonl'),
      [
        JSON.stringify({
          step_index: 1,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          status: 'DONE',
          content: '<USER_REQUEST>\nMonitor every hour\n</USER_REQUEST>',
        }),
        JSON.stringify({
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          content: 'Scheduled.',
          tool_calls: [{ name: 'schedule', args: { CronExpression: '"0 * * * *"', Prompt: '"Check"' } }],
        }),
        JSON.stringify({
          step_index: 3,
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          content: 'Armed.',
        }),
        JSON.stringify({
          step_index: 4,
          source: 'SYSTEM',
          type: 'SYSTEM_MESSAGE',
          status: 'DONE',
          content: 'Scheduled check trigger',
        }),
        JSON.stringify({
          step_index: 5,
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          content: 'Routine scheduled check complete — nothing to report.',
        }),
      ].join('\n') + '\n'
    );
    const parsedSched = parseAntigravityConversation(schedConvId, {
      homeDir: fakeHome,
      useCache: false,
    });
    assert.strictEqual(parsedSched.phase, 'scheduled');
    const schedTracker = new TerminalStatusTracker('sched-1');
    schedTracker.proc.isAtShellPrompt = false;
    schedTracker.proc.fgCommand = 'agy';
    schedTracker.updateCliIntelligence(parsedSched, { isFocused: false, windowFocused: false });
    assert.strictEqual(schedTracker.getSummary().needsAttention, false);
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

function makeMaskedWsFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const mask = crypto.randomBytes(4);
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, 0x80 | len]);
  } else {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  }
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, masked]);
}

function httpJsonRequest({ port, method = 'GET', reqPath = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method,
        path: reqPath,
        headers: {
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(raw);
          } catch {
            // non-json response
          }
          resolve({ statusCode: res.statusCode, headers: res.headers, raw, json });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function openRawWebSocket({ port, headers = {} }) {
  return new Promise((resolve, reject) => {
    const wsKey = crypto.randomBytes(16).toString('base64');
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      method: 'GET',
      path: '/ws',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': wsKey,
        ...headers,
      },
    });
    req.on('error', reject);
    req.on('response', (res) => {
      reject(new Error(`WS upgrade rejected with HTTP ${res.statusCode}`));
    });
    req.on('upgrade', (_res, socket, head) => {
      let buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
      const messages = [];
      const listeners = [];
      let closeCode = null;

      const parseFrames = () => {
        while (buf.length >= 2) {
          const opcode = buf[0] & 0x0f;
          let len = buf[1] & 0x7f;
          let offset = 2;
          if (len === 126) {
            if (buf.length < 4) return;
            len = buf.readUInt16BE(2);
            offset = 4;
          } else if (len === 127) {
            if (buf.length < 10) return;
            len = Number(buf.readBigUInt64BE(2));
            offset = 10;
          }
          if (buf.length < offset + len) return;
          const framePayload = buf.subarray(offset, offset + len);
          buf = Buffer.from(buf.subarray(offset + len));
          if (opcode === 0x01) {
            const parsed = JSON.parse(framePayload.toString('utf8'));
            messages.push(parsed);
            for (const fn of listeners) fn(parsed);
          } else if (opcode === 0x08 && framePayload.length >= 2) {
            closeCode = framePayload.readUInt16BE(0);
          }
        }
      };

      parseFrames();
      socket.on('data', (chunk) => {
        buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
        parseFrames();
      });

      resolve({
        socket,
        messages,
        getCloseCode: () => closeCode,
        sendJson: (obj) => socket.write(makeMaskedWsFrame(JSON.stringify(obj))),
        waitFor: (pred, timeoutMs = 4000) => {
          const existing = messages.find(pred);
          if (existing) return Promise.resolve(existing);
          return new Promise((resWait, rejWait) => {
            const timer = setTimeout(() => rejWait(new Error('WS waitFor timed out')), timeoutMs);
            listeners.push((m) => {
              if (pred(m)) {
                clearTimeout(timer);
                resWait(m);
              }
            });
          });
        },
        close: () => socket.destroy(),
      });
    });
    req.end();
  });
}

async function testTailscaleRemoteAddOn() {
  console.log('2f. Testing Tailscale Remote Add-on (IP allowlist, QR, Auth, CSRF, WS, & Headless CLI)...');

  // 1. Strict Tailscale CGNAT & Loopback IP Allowlist
  assert.strictEqual(isTailscaleIpv4('100.64.65.42'), true);
  assert.strictEqual(isTailscaleIpv4('100.127.255.254'), true);
  assert.strictEqual(isTailscaleIpv4('100.63.255.255'), false);
  assert.strictEqual(isTailscaleIpv4('100.128.0.1'), false);
  assert.strictEqual(isAllowedClientIp('127.0.0.1'), true);
  assert.strictEqual(isAllowedClientIp('::ffff:100.64.65.42'), true);
  assert.strictEqual(isAllowedClientIp('fd7a:115c:a1e0::cf01:41d8'), true);
  assert.strictEqual(isAllowedClientIp('192.168.1.40'), false);
  assert.strictEqual(isAllowedClientIp('10.0.0.12'), false);
  assert.strictEqual(isAllowedClientIp('8.8.8.8'), false);

  // 2. QR Code Matrix, SVG, & Terminal Half-Block Renderer
  const testPairUrl = 'http://nachoserver.tail513d74.ts.net:7780/pair?token=clm_test_token_1234567890abcdef';
  const qrMat = encodeQrMatrix(testPairUrl);
  assert(qrMat.size >= 29 && qrMat.modules.length === qrMat.size, 'Expected valid QR matrix');
  assert.strictEqual(qrMat.modules[qrMat.size - 8][8], 1, 'Expected QR dark module at (8, size-8)');
  const svg = renderQrSvg(testPairUrl);
  assert(svg.startsWith('<svg') && svg.includes('<path d="M'), 'Expected valid SVG QR output');
  const termQr = renderQrTerminal(testPairUrl);
  assert(termQr.includes('\x1b[47;30m'), 'Expected ANSI-styled terminal QR output');

  // 3. Scrollback Ring Buffer
  const sb = new ScrollbackBuffer(32);
  sb.append('line1-aaaa\nline2-bbbb\nline3-cccc\nline4-dddd\n');
  assert(sb.get().length <= 32, 'Scrollback must cap length at maxChars');
  assert(sb.get().includes('line4-dddd'), 'Scrollback must retain newest output');

  // 4. Live TailscaleRemoteServer HTTP/WS + Auth + CSRF + Token Rotation
  const tempCfg = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-remote-test-'));
  const mockScrollback = new ScrollbackBuffer();
  mockScrollback.append('Welcome to CLImates Shell\r\n');
  const mockTerminals = new Map([
    [
      't-init',
      {
        id: 't-init',
        isExternal: false,
        title: 'Main Shell',
        customTitle: 'Main Shell',
        color: 'system',
        note: '',
        summary: {
          id: 't-init',
          cwd: '/tmp',
          status: 'needs_action',
          statusReason: 'AGY: Question waiting',
          needsAttention: true,
          fgCommand: 'agy',
          cliBrand: 'antigravity',
          cliShort: 'AGY',
          feed: [{ kind: 'assistant', label: 'AGY', text: 'Ready to deploy?' }],
        },
      },
    ],
  ]);
  const writtenInputs = [];

  const server = new TailscaleRemoteServer({
    configDir: tempCfg,
    homeDir: '/tmp',
    mode: 'integrated',
    getNativeTerminals: () => Array.from(mockTerminals.values()),
    getExternalTerminals: () => [],
    getScrollback: () => mockScrollback.get(),
    getPresets: () => [{ id: 'p1', name: 'Shell', command: '' }],
    getQuota: () => ({ planTier: 'Pro', buckets: {} }),
    refreshQuota: async () => ({ planTier: 'Pro', buckets: {} }),
    scanExternal: async () => [],
    createTerminal: async (opts) => {
      const created = {
        id: 't-new',
        isExternal: false,
        title: opts.title || 'Created',
        customTitle: opts.title || 'Created',
        color: 'system',
        note: '',
        summary: { id: 't-new', cwd: opts.cwd || '/tmp', status: 'idle', statusReason: 'Idle' },
      };
      mockTerminals.set('t-new', created);
      server.broadcastTerminalCreated(created);
      return created;
    },
    writeTerminal: (id, data) => {
      writtenInputs.push({ id, data });
      server.broadcastPtyData(id, `ECHO:${data}`);
    },
    resizeTerminal: () => {},
    signalTerminal: () => {},
    killTerminal: (id) => mockTerminals.delete(id),
    updateTerminalMeta: (id, meta) => {
      const rec = mockTerminals.get(id);
      if (rec && meta.title) rec.customTitle = meta.title;
      return rec;
    },
    acknowledgeTerminal: (id) => {
      const rec = mockTerminals.get(id);
      if (rec) rec.summary.needsAttention = false;
    },
    acknowledgeAll: () => {},
    sendExternalInput: async () => true,
    adoptExternal: async () => null,
    captureExternalWindowFrame: async (extId) =>
      extId === 'ext-pts-1' ? 'data:image/jpeg;base64,FAKEJPEG123' : null,
  });

  try {
    const st = await server.start({ port: 0, bindLoopbackOnly: true });
    const port = st.port;
    assert(port > 0, 'Expected bound ephemeral port');

    // Static UI & local xterm vendor asset check
    const htmlRes = await httpJsonRequest({ port, reqPath: '/' });
    assert.strictEqual(htmlRes.statusCode, 200);
    assert(htmlRes.raw.includes('CLImates Remote'));
    assert(htmlRes.headers['content-security-policy'].includes("default-src 'self'"));

    const xtermAsset = await httpJsonRequest({ port, reqPath: '/vendor/xterm/xterm.js' });
    assert.strictEqual(xtermAsset.statusCode, 200);
    assert(xtermAsset.raw.length > 10000, 'Expected local xterm.js bundle to be served');

    // Unauthenticated API must be blocked
    const unauth = await httpJsonRequest({ port, reqPath: '/api/v1/state' });
    assert.strictEqual(unauth.statusCode, 401);

    // One-click Pairing URL -> sets HttpOnly cookie & 302 redirects to /
    const pairRes = await httpJsonRequest({
      port,
      reqPath: `/pair?token=${encodeURIComponent(st.accessToken)}`,
    });
    assert.strictEqual(pairRes.statusCode, 302);
    assert.strictEqual(pairRes.headers.location, '/');
    const setCookie = (pairRes.headers['set-cookie'] || [])[0] || '';
    assert(setCookie.includes('HttpOnly') && setCookie.includes('SameSite=Strict'));
    const cookiePair = setCookie.split(';')[0];

    // CSRF protection: Cookie POST without matching Origin must be rejected (403)
    const csrfBlocked = await httpJsonRequest({
      port,
      method: 'POST',
      reqPath: '/api/v1/terminals',
      headers: { Cookie: cookiePair, Origin: 'http://evil.example.com' },
      body: { title: 'Spoof' },
    });
    assert.strictEqual(csrfBlocked.statusCode, 403);

    // Valid Cookie POST with matching Origin succeeds
    const createOk = await httpJsonRequest({
      port,
      method: 'POST',
      reqPath: '/api/v1/terminals',
      headers: { Cookie: cookiePair, Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}` },
      body: { title: 'Mobile Term', cwd: '/tmp' },
    });
    assert.strictEqual(createOk.statusCode, 201);
    assert.strictEqual(createOk.json.terminal.id, 't-new');

    // Android APK Bearer Token mode: WebSocket upgrade + scrollback replay + live write/data
    const wsClient = await openRawWebSocket({
      port,
      headers: { Authorization: `Bearer ${st.accessToken}` },
    });
    const initMsg = await wsClient.waitFor((m) => m.type === 'init');
    assert.strictEqual(initMsg.terminals.length, 2);
    assert.strictEqual(initMsg.terminals[0].summary.feed[0].text, 'Ready to deploy?');

    wsClient.sendJson({ type: 'pty:subscribe', id: 't-init', replay: true });
    const sbMsg = await wsClient.waitFor((m) => m.type === 'pty:scrollback' && m.id === 't-init');
    assert(sbMsg.data.includes('Welcome to CLImates Shell'));

    wsClient.sendJson({ type: 'pty:write', id: 't-init', data: 'y\r' });
    const echoMsg = await wsClient.waitFor((m) => m.type === 'pty:data' && m.id === 't-init');
    assert.strictEqual(echoMsg.data, 'ECHO:y\r');
    assert.strictEqual(writtenInputs.length, 1);

    // Live OS Window Preview streaming over WebSocket (without closing/adopting OS window)
    wsClient.sendJson({ type: 'external:watch', id: 'ext-pts-1' });
    const frameMsg = await wsClient.waitFor((m) => m.type === 'external:frame' && m.id === 'ext-pts-1');
    assert.strictEqual(frameMsg.dataUrl, 'data:image/jpeg;base64,FAKEJPEG123');
    wsClient.sendJson({ type: 'external:watch', id: null });

    // Abrupt mobile TCP RST (ECONNRESET) on preconnect socket & active WebSocket must never throw uncaught error
    await new Promise((resolve) => {
      const preSock = net.connect(port, '127.0.0.1', () => {
        preSock.resetAndDestroy();
        resolve();
      });
    });
    const rstWs = await openRawWebSocket({
      port,
      headers: { Authorization: `Bearer ${st.accessToken}` },
    });
    await rstWs.waitFor((m) => m.type === 'init');
    rstWs.socket.resetAndDestroy();
    await sleep(80);
    assert.strictEqual(server.wsClients.size, 1, 'Abruptly reset WS client must be cleaned up cleanly');

    // Token rotation invalidates active sessions & closes WebSockets with 4001
    server.rotateToken();
    await sleep(120);
    assert.strictEqual(wsClient.getCloseCode(), 4001);
    wsClient.close();

    const oldTokenCheck = await httpJsonRequest({
      port,
      reqPath: '/api/v1/state',
      headers: { Authorization: `Bearer ${st.accessToken}` },
    });
    assert.strictEqual(oldTokenCheck.statusCode, 401);

    // Bookmark Session Persistence across full server restarts
    const freshStatus = server.getServerStatus({ includeSecrets: true });
    const loginRes = await httpJsonRequest({
      port,
      method: 'POST',
      reqPath: '/api/v1/auth/login',
      body: { token: freshStatus.accessToken },
    });
    assert.strictEqual(loginRes.statusCode, 200);
    const savedSid = loginRes.json.sessionToken;
    const savedCookie = ((loginRes.headers['set-cookie'] || [])[0] || '').split(';')[0];
    await server.stop();

    const restartedServer = new TailscaleRemoteServer({
      configDir: tempCfg,
      homeDir: '/tmp',
      mode: 'integrated',
      getNativeTerminals: () => [],
      getExternalTerminals: () => [],
      getScrollback: () => '',
      getPresets: () => [],
      getQuota: () => null,
      refreshQuota: async () => null,
      scanExternal: async () => [],
      createTerminal: async () => null,
      writeTerminal: () => {},
      resizeTerminal: () => {},
      signalTerminal: () => {},
      killTerminal: () => {},
      updateTerminalMeta: () => null,
      acknowledgeTerminal: () => {},
      acknowledgeAll: () => {},
      sendExternalInput: async () => false,
      adoptExternal: async () => null,
    });
    const st2 = await restartedServer.start({ port: 0, bindLoopbackOnly: true });
    const cookieSurvives = await httpJsonRequest({
      port: st2.port,
      reqPath: '/api/v1/state',
      headers: { Cookie: savedCookie },
    });
    assert.strictEqual(cookieSurvives.statusCode, 200, 'Bookmarked session cookie must survive restart');
    const restoreSurvives = await httpJsonRequest({
      port: st2.port,
      method: 'POST',
      reqPath: '/api/v1/auth/restore',
      headers: { Authorization: `Bearer ${savedSid}` },
    });
    assert.strictEqual(restoreSurvives.statusCode, 200, 'Session token restore must survive restart');
    await restartedServer.stop();
  } finally {
    await server.stop();
    fs.rmSync(tempCfg, { recursive: true, force: true });
  }

  // 5. Headless Daemon CLI (src/remote-headless.js) E2E Smoke Check
  const headlessTempCfg = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-headless-test-'));
  const headlessScript = path.join(__dirname, '..', 'src', 'remote-headless.js');
  const randomPort = 38000 + Math.floor(Math.random() * 15000);
  const daemon = spawn(
    process.execPath,
    [headlessScript, '--local-only', '--port', String(randomPort), '--no-qr', '--json'],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CLIMATES_CONFIG_DIR: headlessTempCfg },
    }
  );

  try {
    const bootStatus = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Headless daemon boot timed out')), 7000);
      let out = '';
      daemon.stdout.on('data', (d) => {
        out += d.toString('utf8');
        const nl = out.indexOf('\n');
        if (nl !== -1) {
          clearTimeout(timer);
          resolve(JSON.parse(out.slice(0, nl)));
        }
      });
      daemon.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Headless daemon exited prematurely (${code})`));
      });
    });

    assert.strictEqual(bootStatus.running, true);
    assert.strictEqual(bootStatus.mode, 'headless');
    const stateRes = await httpJsonRequest({
      port: bootStatus.port,
      reqPath: '/api/v1/state',
      headers: { Authorization: `Bearer ${bootStatus.accessToken}` },
    });
    assert.strictEqual(stateRes.statusCode, 200);
    assert(
      stateRes.json.terminals.length >= 1 || stateRes.json.externalTerminals.length >= 1,
      'Expected headless server to expose active session(s)'
    );
  } finally {
    daemon.kill('SIGTERM');
    await sleep(200);
    fs.rmSync(headlessTempCfg, { recursive: true, force: true });
  }

  console.log('   ✓ Tailscale Remote Add-on (HTTP, WS, Auth, CSRF, QR, & Headless CLI) passed');
}

async function testRichTranscriptArtifactsAndSecurity() {
  console.log('2f. Testing untruncated transcripts, rich Markdown AST, artifacts, & path security...');

  // 1. Markdown AST & XSS/scheme safety tests
  const mdSample = [
    '# System Report',
    '',
    '> [!TIP]',
    '> Check `my_snake_case_var` and [cli-intelligence.js](file:///home/user/src/cli-intelligence.js#L10-L25).',
    '',
    '| Metric | Status | Value |',
    '| :--- | :---: | ---: |',
    '| Latency | `OK` | 12ms |',
    '',
    '````carousel',
    '![Slide One](/tmp/demo1.png)',
    'Caption 1',
    '<!-- slide -->',
    '```diff',
    '- old line',
    '+ new line',
    '```',
    '````',
    '',
    '- [x] Completed task',
    '- [ ] Pending task with [evil](javascript:alert(1)) and <script>alert("xss")</script>',
  ].join('\n');

  const blocks = RichTranscript.parseMarkdownBlocks(mdSample);
  assert(blocks.some((b) => b.type === 'heading' && b.level === 1), 'Expected H1 block');
  assert(
    blocks.some((b) => b.type === 'alert' && b.alertKind === 'TIP'),
    'Expected GitHub [!TIP] alert block'
  );
  const tbl = blocks.find((b) => b.type === 'table');
  assert(tbl && tbl.headers.length === 3 && tbl.rows.length === 1, 'Expected parsed GFM table');
  assert.deepStrictEqual(tbl.aligns, ['left', 'center', 'right']);
  const carousel = blocks.find((b) => b.type === 'carousel');
  assert(carousel && carousel.slides.length === 2, 'Expected 2-slide carousel block');
  const list = blocks.find((b) => b.type === 'list');
  assert(list && list.items[0].checked === true && list.items[1].checked === false);

  // Snake_case preservation & inline token checks
  const snakeTokens = RichTranscript.tokenizeInline('Keep foo_bar_baz intact while _italic_ works');
  assert(
    !snakeTokens.some((t) => t.type === 'italic' && JSON.stringify(t).includes('bar')),
    'snake_case identifiers must not be mangled into italics'
  );
  assert(
    snakeTokens.some((t) => t.type === 'italic'),
    'Word-boundary _italic_ must still tokenize'
  );

  // 2. Untruncated Antigravity transcript_full.jsonl + brain artifacts + allowlisted HTTP serving
  const origHome = process.env.HOME;
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-rich-test-'));
  const tempCfg = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-rich-cfg-'));

  try {
    process.env.HOME = fakeHome;
    const convId = 'f1111111-2222-3333-4444-555555555555';
    const brainDir = path.join(fakeHome, '.gemini', 'antigravity-cli', 'brain', convId);
    const logsDir = path.join(brainDir, '.system_generated', 'logs');
    const upDir = path.join(brainDir, '.user_uploaded');
    fs.mkdirSync(logsDir, { recursive: true });
    fs.mkdirSync(upDir, { recursive: true });

    // Real 1x1 PNG header bytes
    const pngBytes = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const uploadedPng = path.join(upDir, 'shot_1.png');
    const brainChartPng = path.join(brainDir, 'architecture_chart.png');
    fs.writeFileSync(uploadedPng, pngBytes);
    fs.writeFileSync(brainChartPng, pngBytes);

    const artifactMdPath = path.join(brainDir, 'rollout_walkthrough.md');
    const artifactMdBody = `# Rollout Walkthrough\n\n![Architecture](${brainChartPng})\n\nFull details here.`;
    fs.writeFileSync(artifactMdPath, artifactMdBody);
    fs.writeFileSync(
      `${artifactMdPath}.metadata.json`,
      JSON.stringify({
        summary: 'Complete visual rollout walkthrough with architecture diagram.',
        userFacing: true,
        requestFeedback: false,
      })
    );

    // Sensitive files outside brain that must NEVER be readable
    const sshDir = path.join(fakeHome, '.ssh');
    fs.mkdirSync(sshDir, { recursive: true });
    const fakeSshKey = path.join(sshDir, 'id_ed25519');
    fs.writeFileSync(fakeSshKey, 'PRIVATE KEY SECRET');
    const outsideTxt = path.join(fakeHome, 'unrelated_notes.md');
    fs.writeFileSync(outsideTxt, 'UNRELATED PRIVATE NOTES');

    const longParagraph = 'Detailed technical verification paragraph with **bold** and `code`. '.repeat(45); // > 3,000 chars
    const stepsJsonl = [
      JSON.stringify({
        step_index: 1,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        status: 'DONE',
        content: `<USER_REQUEST>\nPlease review this screenshot:\n- Line A\n- Line B\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe user has uploaded 1 image(s):\n- ${uploadedPng}\n</ADDITIONAL_METADATA>`,
      }),
      JSON.stringify({
        step_index: 2,
        source: 'SYSTEM',
        type: 'CHECKPOINT',
        status: 'DONE',
        input_tokens: 480000,
        output_tokens: 5200,
        content: '# Resuming from a compaction\n\nSummary of earlier turns.',
      }),
      JSON.stringify({
        step_index: 3,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        model: 'gemini-2.5-pro',
        thinking: 'Inspecting layout constraints and preparing artifact.',
        content: `## Full Untruncated Analysis\n\n${longParagraph}`,
        tool_calls: [
          {
            name: 'update_steps',
            args: {
              steps: [
                { title: 'Inspect screenshot', status: 'done' },
                { title: 'Publish artifact', status: 'in_progress' },
              ],
            },
          },
          {
            name: 'ask_question',
            args: {
              questions: [
                {
                  question: 'Which deployment mode do you prefer?',
                  options: ['(Recommended) Tailscale Direct', 'Local Loopback Only'],
                },
              ],
            },
          },
        ],
      }),
    ].join('\n') + '\n';

    // Write truncated compact transcript AND full untruncated transcript_full.jsonl
    fs.writeFileSync(
      path.join(logsDir, 'transcript.jsonl'),
      JSON.stringify({
        step_index: 1,
        type: 'USER_INPUT',
        content: '<USER_REQUEST>short</USER_REQUEST>',
        truncated_fields: ['content'],
      }) + '\n'
    );
    fs.writeFileSync(path.join(logsDir, 'transcript_full.jsonl'), stepsJsonl);

    const parsed = parseAntigravityConversation(convId, { useCache: false });
    assert.strictEqual(parsed.feed.length, 3);
    assert(
      parsed.feed[0].text.includes('- Line A\n- Line B'),
      'Multi-line user prompt newlines must be preserved'
    );
    assert(
      parsed.feed[0].attachments && parsed.feed[0].attachments[0].path.endsWith('shot_1.png'),
      'Uploaded image from <ADDITIONAL_METADATA> must be attached'
    );
    assert.strictEqual(parsed.feed[1].kind, 'compaction', 'CHECKPOINT must render as compaction block');
    assert(parsed.feed[1].summaryMeta.includes('→'), 'Compaction token ratio badge expected');
    assert(
      parsed.feed[2].text.length > 2800,
      `Assistant response must NOT be truncated (got ${parsed.feed[2].text.length} chars)`
    );
    assert.strictEqual(parsed.feed[2].kind, 'question');
    assert(parsed.artifacts.length === 3, `Expected 3 session artifacts/images, got ${parsed.artifacts.length}`);
    assert.strictEqual(
      parsed.artifacts.filter((a) => a.category === 'artifact').length,
      1,
      'Expected 1 markdown artifact category item'
    );
    assert.strictEqual(
      parsed.artifacts.filter((a) => a.category === 'picture').length,
      2,
      'Expected 2 picture category items'
    );

    // Verify Claude Code compaction + uploads + inline base64 image materialization
    const claudeSid = 'c1111111-2222-3333-4444-555555555555';
    const claudeProjDir = path.join(fakeHome, '.claude', 'projects', '-workspace-claude-rich');
    const claudeUpDir = path.join(fakeHome, '.claude', 'uploads', claudeSid);
    fs.mkdirSync(claudeProjDir, { recursive: true });
    fs.mkdirSync(claudeUpDir, { recursive: true });
    const claudeUpImg = path.join(claudeUpDir, 'uploaded-wireframe.png');
    fs.writeFileSync(claudeUpImg, pngBytes);
    const claudeJsonl = path.join(claudeProjDir, `${claudeSid}.jsonl`);
    fs.writeFileSync(
      claudeJsonl,
      [
        JSON.stringify({
          type: 'system',
          subtype: 'compact_boundary',
          compactMetadata: { trigger: 'auto', preTokens: 920000, postTokens: 14000 },
        }),
        JSON.stringify({
          type: 'user',
          isCompactSummary: true,
          message: { role: 'user', content: 'Compacted summary of earlier Claude work.' },
        }),
        JSON.stringify({
          type: 'user',
          message: {
            role: 'user',
            content: [
              { type: 'text', text: 'Here is a pasted image:' },
              {
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: 'image/png',
                  data: pngBytes.toString('base64'),
                },
              },
            ],
          },
        }),
        JSON.stringify({
          type: 'assistant',
          message: {
            role: 'assistant',
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: 'Reviewed wireframe and pasted image.' }],
          },
        }),
      ].join('\n') + '\n'
    );
    const claudeParsed = analyzeClaudeSession(0, '/workspace/claude-rich', 0, {
      filePathOverride: claudeJsonl,
      useCache: false,
    });
    assert(
      claudeParsed.feed.some((f) => f.kind === 'compaction' && f.summaryMeta.includes('920k')),
      'Claude compact_boundary + isCompactSummary must produce compaction card'
    );
    assert(
      claudeParsed.artifacts.filter((a) => a.category === 'picture').length === 2,
      'Claude uploads + materialized base64 image must appear in picture drawer'
    );
    assert.strictEqual(resolveAuthorizedSessionFile(claudeParsed, claudeUpImg).ok, true);

    // Verify Codex compaction + generated_images discovery
    const codexSid = 'd1111111-2222-3333-4444-555555555555';
    const codexGenDir = path.join(fakeHome, '.codex', 'generated_images', codexSid);
    const codexSessDir = path.join(fakeHome, '.codex', 'sessions', '2026', '12', '07');
    fs.mkdirSync(codexGenDir, { recursive: true });
    fs.mkdirSync(codexSessDir, { recursive: true });
    const codexGenImg = path.join(codexGenDir, 'exec-chart.png');
    fs.writeFileSync(codexGenImg, pngBytes);
    const codexJsonl = path.join(codexSessDir, `rollout-${codexSid}.jsonl`);
    fs.writeFileSync(
      codexJsonl,
      [
        JSON.stringify({
          type: 'session_meta',
          payload: { id: codexSid, cwd: '/workspace/codex-rich' },
        }),
        JSON.stringify({
          type: 'compacted',
          payload: { message: 'Codex compacted summary of initial architecture scan.' },
        }),
        JSON.stringify({
          type: 'response_item',
          payload: {
            type: 'message',
            role: 'assistant',
            phase: 'final_answer',
            content: [{ type: 'output_text', text: 'Generated chart complete.' }],
          },
        }),
      ].join('\n') + '\n'
    );
    const codexParsed = analyzeCodexSession(0, '/workspace/codex-rich', 0, {
      filePathOverride: codexJsonl,
      useCache: false,
    });
    assert(
      codexParsed.feed.some((f) => f.kind === 'compaction'),
      'Codex compacted record must produce compaction card'
    );
    assert(
      codexParsed.artifacts.some((a) => a.path.endsWith('exec-chart.png') && a.category === 'picture'),
      'Codex generated_images must appear in picture drawer'
    );
    assert.strictEqual(resolveAuthorizedSessionFile(codexParsed, codexGenImg).ok, true);

    // Direct allowlist unit checks
    assert.strictEqual(resolveAuthorizedSessionFile(parsed, artifactMdPath).ok, true);
    assert.strictEqual(resolveAuthorizedSessionFile(parsed, uploadedPng).ok, true);
    assert.strictEqual(resolveAuthorizedSessionFile(parsed, fakeSshKey).ok, false);
    assert.strictEqual(resolveAuthorizedSessionFile(parsed, outsideTxt).ok, false);
    assert.strictEqual(resolveAuthorizedSessionFile(parsed, '/etc/passwd').ok, false);
    assert.strictEqual(
      resolveAuthorizedSessionFile(parsed, path.join(logsDir, 'transcript.jsonl')).ok,
      false,
      '.system_generated/logs must remain blocked from asset endpoint'
    );

    // HTTP endpoint integration tests via TailscaleRemoteServer
    const sessionSummary = { id: 'ext-agy-1', ...parsed };
    const srv = new TailscaleRemoteServer({
      configDir: tempCfg,
      homeDir: fakeHome,
      mode: 'integrated',
      getNativeTerminals: () => [],
      getExternalTerminals: () => [sessionSummary],
      getScrollback: () => '',
      getPresets: () => [],
      getQuota: () => null,
      refreshQuota: async () => null,
      scanExternal: async () => [sessionSummary],
      createTerminal: async () => null,
      writeTerminal: () => {},
      resizeTerminal: () => {},
      signalTerminal: () => {},
      killTerminal: () => {},
      updateTerminalMeta: () => null,
      acknowledgeTerminal: () => {},
      acknowledgeAll: () => {},
      sendExternalInput: async () => true,
      adoptExternal: async () => null,
    });

    const started = await srv.start({ port: 0, bindLoopbackOnly: true });
    try {
      const authHdr = { Authorization: `Bearer ${started.accessToken}` };

      const artRes = await httpJsonRequest({
        port: started.port,
        reqPath: `/api/v1/sessions/ext-agy-1/artifact?path=${encodeURIComponent(artifactMdPath)}`,
        headers: authHdr,
      });
      assert.strictEqual(artRes.statusCode, 200);
      assert(artRes.json && artRes.json.content.includes('# Rollout Walkthrough'));

      const imgRes = await httpJsonRequest({
        port: started.port,
        reqPath: `/api/v1/sessions/ext-agy-1/asset?path=${encodeURIComponent(uploadedPng)}`,
        headers: authHdr,
      });
      assert.strictEqual(imgRes.statusCode, 200);
      assert.strictEqual(imgRes.headers['content-type'], 'image/png');
      assert(
        String(imgRes.headers['content-security-policy'] || '').includes('sandbox'),
        'Asset response must include sandboxed CSP'
      );

      const fullTransRes = await httpJsonRequest({
        port: started.port,
        reqPath: '/api/v1/sessions/ext-agy-1/transcript',
        headers: authHdr,
      });
      assert.strictEqual(fullTransRes.statusCode, 200);
      assert.strictEqual(fullTransRes.json.feed.length, 3);

      const forbiddenPasswd = await httpJsonRequest({
        port: started.port,
        reqPath: `/api/v1/sessions/ext-agy-1/asset?path=${encodeURIComponent('/etc/passwd')}`,
        headers: authHdr,
      });
      assert.strictEqual(forbiddenPasswd.statusCode, 403);

      const forbiddenAuthFile = await httpJsonRequest({
        port: started.port,
        reqPath: `/api/v1/sessions/ext-agy-1/artifact?path=${encodeURIComponent(
          path.join(tempCfg, 'remote-auth.json')
        )}`,
        headers: authHdr,
      });
      assert.strictEqual(forbiddenAuthFile.statusCode, 403);

      const forbiddenUnrelated = await httpJsonRequest({
        port: started.port,
        reqPath: `/api/v1/sessions/ext-agy-1/artifact?path=${encodeURIComponent(outsideTxt)}`,
        headers: authHdr,
      });
      assert.strictEqual(forbiddenUnrelated.statusCode, 403);
    } finally {
      await srv.stop();
    }
  } finally {
    process.env.HOME = origHome;
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(tempCfg, { recursive: true, force: true });
  }

  console.log('   ✓ Untruncated transcripts, rich Markdown AST, artifacts, & path security passed');
}

async function testStudioCommandsAttachmentsAndCrossPlatform() {
  console.log('2h. Testing Studio /commands, file/image attachments, tool-retry error hiding & cross-platform adapters...');

  // 1. CLI Profile Detection & Slash Command Autocomplete
  assert.strictEqual(CliCommands.detectCliProfile({ cliBrand: 'antigravity' }), 'antigravity');
  assert.strictEqual(CliCommands.detectCliProfile({ fgCommand: 'claude' }), 'claude');
  assert.strictEqual(CliCommands.detectCliProfile({ cliBrand: 'codex' }), 'codex');
  assert.strictEqual(CliCommands.detectCliProfile({ fgCommand: 'zsh' }), 'shell');
  assert.strictEqual(CliCommands.supportsModeCycle({ cliBrand: 'antigravity' }), true);
  assert.strictEqual(CliCommands.supportsModeCycle({ cliBrand: 'claude' }), true);
  assert.strictEqual(CliCommands.supportsModeCycle({ cliBrand: 'codex' }), false);

  const agyMatches = CliCommands.matchSlashAutocomplete({ cliBrand: 'antigravity' }, '/co');
  assert(Array.isArray(agyMatches) && agyMatches.some((m) => m.cmd === '/compact'));
  // Must NOT trigger slash autocomplete on filesystem paths or once arguments start
  assert.strictEqual(
    CliCommands.matchSlashAutocomplete({ cliBrand: 'antigravity' }, '/home/user/notes.md'),
    null
  );
  assert.strictEqual(
    CliCommands.matchSlashAutocomplete({ cliBrand: 'antigravity' }, '/Users/alice/code'),
    null
  );
  assert.strictEqual(
    CliCommands.matchSlashAutocomplete({ cliBrand: 'antigravity' }, '/plan build studio'),
    null
  );

  // 2. Attachment Submission Payload Builder (Linux X11 native image paste vs cross-platform @mention)
  const sampleAtts = [
    { filePath: '/tmp/shot.png', kind: 'image', ext: '.png' },
    { filePath: '/tmp/my spec.md', kind: 'document', ext: '.md' },
  ];
  const linuxX11Sub = CliCommands.buildSubmissionWithAttachments(
    { cliBrand: 'antigravity', isExternal: true, xid: 420001 },
    sampleAtts,
    'Please inspect this UI',
    {
      preferNativeImagePaste: (s) => Boolean(s && s.isExternal && s.xid > 0 && !s.platformApp),
    }
  );
  assert.deepStrictEqual(linuxX11Sub.imagePaths, ['/tmp/shot.png']);
  assert.strictEqual(linuxX11Sub.text, '@"/tmp/my spec.md"\nPlease inspect this UI');

  const macSub = CliCommands.buildSubmissionWithAttachments(
    { cliBrand: 'antigravity', isExternal: true, xid: 12, platformApp: 'iTerm2' },
    sampleAtts,
    'Check layout',
    {
      preferNativeImagePaste: (s) => Boolean(s && s.isExternal && s.xid > 0 && !s.platformApp),
    }
  );
  assert.deepStrictEqual(macSub.imagePaths, []);
  assert.strictEqual(macSub.text, '@/tmp/shot.png @"/tmp/my spec.md"\nCheck layout');

  // 3. Adaptive Tile Geometry & Cross-Platform Process Graph Inspector
  const bounds = { x: 0, y: 0, width: 1200, height: 800 };
  assert.strictEqual(computeAdaptiveTileBoxes(1, bounds, 8).length, 1);
  assert.strictEqual(computeAdaptiveTileBoxes(2, bounds, 8).length, 2);
  const hero3 = computeAdaptiveTileBoxes(3, bounds, 8);
  assert.strictEqual(hero3.length, 3);
  assert(hero3[0].h > hero3[1].h && hero3[1].y < hero3[2].y, '3-window layout must use 1 hero + 2 stacked');
  assert.strictEqual(computeAdaptiveTileBoxes(4, bounds, 8).length, 4);

  const winProcs = new Map([
    [100, { pid: 100, ppid: 1, comm: 'pwsh', cmdline: 'pwsh.exe' }],
    [200, { pid: 200, ppid: 100, comm: 'agy', cmdline: 'C:\\Users\\dev\\agy.exe --auto' }],
  ]);
  const winChildren = new Map([[100, [200]]]);
  const graphSnap = inspectProcessFromGraph(100, winProcs, winChildren, 'C:\\Users\\dev\\proj');
  assert.strictEqual(graphSnap.isAtShellPrompt, false);
  assert.strictEqual(graphSnap.category, 'ai');
  assert.strictEqual(graphSnap.fgComm, 'agy');

  // 4. Internal GENERIC Tool-Retry Error Must Stay Inside Tool Drawer (No Red Top-Level Error Card)
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-studio-test-'));
  const tempCfg = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-studio-cfg-'));
  const origHome = process.env.HOME;
  process.env.HOME = fakeHome;

  try {
    const convId = 'b1111111-2222-3333-4444-555555555555';
    const brainConv = path.join(fakeHome, '.gemini', 'antigravity-cli', 'brain', convId);
    const logsDir = path.join(brainConv, '.system_generated', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const transcriptFile = path.join(logsDir, 'transcript.jsonl');
    fs.writeFileSync(
      transcriptFile,
      [
        JSON.stringify({
          step_index: 0,
          type: 'USER_INPUT',
          content: '<USER_REQUEST>Refactor file.js</USER_REQUEST>',
        }),
        JSON.stringify({
          step_index: 1,
          type: 'PLANNER_RESPONSE',
          content: '',
          tool_calls: [{ id: 'tc1', name: 'edit_file', args: { Path: '/workspace/file.js' } }],
        }),
        JSON.stringify({
          step_index: 2,
          type: 'GENERIC',
          status: 'ERROR',
          content:
            'Encountered error in step execution: no edits were applied; edit 2: target content not found',
        }),
        JSON.stringify({
          step_index: 3,
          type: 'PLANNER_RESPONSE',
          content: 'Read lines first and applied the edit cleanly!',
        }),
      ].join('\n') + '\n'
    );

    const retryParsed = parseAntigravityConversation(convId);
    assert(retryParsed, 'Expected parsed conversation');
    assert.strictEqual(
      retryParsed.feed.some((item) => item.kind === 'error'),
      false,
      'Internal GENERIC tool-retry failure must NOT emit a top-level red error card'
    );
    const toolFeedItem = retryParsed.feed.find((item) => Array.isArray(item.tools) && item.tools.length > 0);
    assert(toolFeedItem && toolFeedItem.tools.length === 1);
    assert.strictEqual(toolFeedItem.tools[0].isError, true);
    assert(String(toolFeedItem.tools[0].output || '').includes('target content not found'));

    // 4b. Question Skip (`User Skipped`) & Custom Write-in Answer Parsing + Composer Intercept
    assert.deepStrictEqual(RichTranscript.computeWriteInLeadPayload(4), {
      leadChoice: '5',
      leadKeys: [],
    });
    assert.strictEqual(RichTranscript.computeWriteInLeadPayload(9).leadKeys.length, 10);

    const mockWaitingSummary = {
      id: 'ext-q-wait',
      cliBrand: 'antigravity',
      phase: 'question',
      statusReason: 'AGY: Question waiting',
      feed: [
        {
          kind: 'question',
          tools: [
            {
              kind: 'question',
              questions: [
                { question: 'Pick database', options: ['Postgres', 'SQLite'], multiSelect: false },
                { question: 'Pick cache', options: ['Redis', 'In-memory'], multiSelect: false },
              ],
            },
          ],
        },
      ],
    };
    const interceptQ1WriteIn = RichTranscript.resolvePendingQuestionComposerIntercept(
      'ext-q-wait',
      mockWaitingSummary,
      'Use DuckDB embedded'
    );
    assert(interceptQ1WriteIn && interceptQ1WriteIn.handled);
    assert.strictEqual(interceptQ1WriteIn.leadChoice, '3');
    assert.strictEqual(interceptQ1WriteIn.text, 'Use DuckDB embedded');
    assert.strictEqual(interceptQ1WriteIn.isIntermediateQuestion, true);
    assert.strictEqual(interceptQ1WriteIn.triggersTurnResume, false);

    const interceptQ2Skip = RichTranscript.resolvePendingQuestionComposerIntercept(
      'ext-q-wait',
      mockWaitingSummary,
      'skip'
    );
    assert(interceptQ2Skip && interceptQ2Skip.handled);
    assert.strictEqual(interceptQ2Skip.rawKey, 'Escape');
    assert.strictEqual(interceptQ2Skip.isIntermediateQuestion, false);
    assert.strictEqual(interceptQ2Skip.triggersTurnResume, true);

    const skipConvId = 'c2222222-3333-4444-5555-666666666666';
    const skipLogsDir = path.join(
      fakeHome,
      '.gemini',
      'antigravity-cli',
      'brain',
      skipConvId,
      '.system_generated',
      'logs'
    );
    fs.mkdirSync(skipLogsDir, { recursive: true });
    fs.writeFileSync(
      path.join(skipLogsDir, 'transcript.jsonl'),
      [
        JSON.stringify({
          step_index: 0,
          type: 'PLANNER_RESPONSE',
          content: 'Two quick questions:',
          tool_calls: [
            {
              name: 'ask_question',
              args: {
                questions: [
                  { question: 'First?', options: ['Opt A', 'Opt B'], is_multi_select: false },
                  { question: 'Second?', options: ['Opt C', 'Opt D'], is_multi_select: false },
                ],
              },
            },
          ],
        }),
        JSON.stringify({
          step_index: 1,
          type: 'GENERIC',
          status: 'DONE',
          content: 'A1: User Skipped\nA2: Custom write-in choice',
        }),
      ].join('\n') + '\n'
    );
    const skipParsed = parseAntigravityConversation(skipConvId);
    const parsedQTool = skipParsed.feed[0].tools.find((t) => t.kind === 'question');
    assert(parsedQTool, 'Expected parsed question tool');
    assert.strictEqual(parsedQTool.questions[0].skipped, true);
    assert.strictEqual(parsedQTool.questions[0].selectedOptionIndices.length, 0);
    assert.strictEqual(parsedQTool.questions[1].skipped, false);
    assert.strictEqual(parsedQTool.questions[1].answerText, 'Custom write-in choice');

    // 5. Attachment Staging + Sensitive File Denial + Tailscale /attach & /studio HTTP Round-Trip
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
      'base64'
    );
    const sessionSummary = { id: 'ext-agy-studio', ...retryParsed };
    const stagedDirect = stageSessionAttachment(sessionSummary, {
      fileName: 'ui-wireframe.png',
      dataBase64: pngBytes.toString('base64'),
    });
    assert.strictEqual(stagedDirect.ok, true);
    assert.strictEqual(stagedDirect.kind, 'image');
    assert.strictEqual(resolveAuthorizedSessionFile(sessionSummary, stagedDirect.filePath).ok, true);
    assert(
      !stagedDirect.filePath.includes(`${path.sep}.user_uploaded${path.sep}`),
      'Antigravity pre-send uploads must stage outside .user_uploaded to avoid duplicate Pictures'
    );
    assert.strictEqual(
      discoverAntigravityArtifacts(sessionSummary.sessionId).some(
        (a) => a.path === stagedDirect.filePath
      ),
      false,
      'Pre-send staging copy must not pollute discovered brain Pictures before CLI ingestion'
    );

    // 5b. XRDP 32-bit XRGB `image/bmp` -> valid opaque PNG conversion & JPEG-named-.png magic-byte fix
    const bmpWidth = 2;
    const bmpHeight = 2;
    const bmpBuf = Buffer.alloc(54 + bmpWidth * bmpHeight * 4);
    bmpBuf.write('BM', 0, 'ascii');
    bmpBuf.writeUInt32LE(bmpBuf.length, 2);
    bmpBuf.writeUInt32LE(54, 10); // pixel data offset
    bmpBuf.writeUInt32LE(40, 14); // BITMAPINFOHEADER
    bmpBuf.writeInt32LE(bmpWidth, 18);
    bmpBuf.writeInt32LE(bmpHeight, 22);
    bmpBuf.writeUInt16LE(1, 26); // planes
    bmpBuf.writeUInt16LE(32, 28); // 32-bit XRGB (rgbReserved = 0x00 like xrdp-chansrv)
    bmpBuf.writeUInt32LE(0, 30); // BI_RGB
    // Pixel 0: Blue=200, Green=120, Red=40, Reserved=0
    bmpBuf[54] = 200;
    bmpBuf[55] = 120;
    bmpBuf[56] = 40;
    bmpBuf[57] = 0;

    const sniffedBmp = sniffBufferMediaFormat(bmpBuf);
    assert(sniffedBmp && sniffedBmp.ext === '.bmp', 'Expected BMP magic detection');
    const convertedPng = convertBmpBufferToPng(bmpBuf);
    assert(Buffer.isBuffer(convertedPng) && convertedPng.length > 32, 'Expected valid PNG output');
    assert.strictEqual(convertedPng[25], 2, '32-bit XRGB BMP with 0x00 reserved byte must stay opaque RGB (colorType 2)');

    const stagedFromXrdpBmp = stageSessionAttachment(sessionSummary, {
      fileName: 'pasted.png',
      dataBase64: bmpBuf.toString('base64'),
    });
    assert.strictEqual(stagedFromXrdpBmp.ok, true);
    assert.strictEqual(stagedFromXrdpBmp.ext, '.png');
    assert.strictEqual(stagedFromXrdpBmp.mimeType, 'image/png');
    const diskBytes = fs.readFileSync(stagedFromXrdpBmp.filePath);
    assert.strictEqual(
      sniffBufferMediaFormat(diskBytes).ext,
      '.png',
      'Staged XRDP BMP must be written to disk as genuine PNG bytes'
    );

    const fakeJpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    const stagedMismatchedJpeg = stageSessionAttachment(sessionSummary, {
      fileName: 'pasted-clipboard.png',
      dataBase64: fakeJpegBytes.toString('base64'),
    });
    assert.strictEqual(stagedMismatchedJpeg.ok, true);
    assert.strictEqual(
      stagedMismatchedJpeg.ext,
      '.jpg',
      'JPEG bytes named .png must be corrected to .jpg'
    );

    // 5c. Native Ctrl+V X11 image paste payload for Antigravity, Claude Code, AND Codex
    for (const brand of ['antigravity', 'claude', 'codex']) {
      const sub = CliCommands.buildSubmissionWithAttachments(
        { cliBrand: brand, isExternal: true, xid: 12345 },
        [{ kind: 'image', ext: '.png', filePath: stagedFromXrdpBmp.filePath }],
        'Inspect this screenshot',
        { preferNativeImagePaste: true }
      );
      assert.deepStrictEqual(sub.imagePaths, [stagedFromXrdpBmp.filePath]);
      assert.strictEqual(sub.text, 'Inspect this screenshot');
    }

    const secretEnvFile = path.join(fakeHome, '.env');
    fs.writeFileSync(secretEnvFile, 'SECRET_KEY=topsecret\n');
    const deniedSecret = stageSessionAttachment(sessionSummary, { sourcePath: secretEnvFile });
    assert.strictEqual(deniedSecret.ok, false, 'Sensitive .env file must be rejected');

    const srv = new TailscaleRemoteServer({
      configDir: tempCfg,
      homeDir: fakeHome,
      mode: 'integrated',
      getNativeTerminals: () => [],
      getExternalTerminals: () => [sessionSummary],
      getScrollback: () => '',
      getPresets: () => [],
      getQuota: () => null,
      refreshQuota: async () => null,
      scanExternal: async () => [sessionSummary],
      createTerminal: async () => null,
      writeTerminal: () => {},
      resizeTerminal: () => {},
      signalTerminal: () => {},
      killTerminal: () => {},
      updateTerminalMeta: () => null,
      acknowledgeTerminal: () => {},
      acknowledgeAll: () => {},
      sendExternalInput: async () => true,
      adoptExternal: async () => null,
    });

    const started = await srv.start({ port: 0, bindLoopbackOnly: true });
    try {
      const authHdr = { Authorization: `Bearer ${started.accessToken}` };

      const cliCmdJs = await httpJsonRequest({
        port: started.port,
        reqPath: '/cli-commands.js',
      });
      assert.strictEqual(cliCmdJs.statusCode, 200);
      assert(cliCmdJs.raw.includes('mountStudioComposerController'));

      const appSettingsJs = await httpJsonRequest({
        port: started.port,
        reqPath: '/app-settings.js',
      });
      assert.strictEqual(appSettingsJs.statusCode, 200);
      assert(appSettingsJs.raw.includes('mountSettingsModal'));

      const attachRes = await httpJsonRequest({
        port: started.port,
        method: 'POST',
        reqPath: '/api/v1/sessions/ext-agy-studio/attach',
        headers: authHdr,
        body: {
          fileName: 'mobile-photo.png',
          dataBase64: pngBytes.toString('base64'),
        },
      });
      assert.strictEqual(attachRes.statusCode, 200);
      assert.strictEqual(attachRes.json.ok, true);
      assert(attachRes.json.assetUrl.includes('/api/v1/sessions/ext-agy-studio/asset?path='));

      const uploadedAssetRes = await httpJsonRequest({
        port: started.port,
        reqPath: attachRes.json.assetUrl,
        headers: authHdr,
      });
      assert.strictEqual(uploadedAssetRes.statusCode, 200);
      assert.strictEqual(uploadedAssetRes.headers['content-type'], 'image/png');

      const studioAliasRes = await httpJsonRequest({
        port: started.port,
        reqPath: '/api/v1/sessions/ext-agy-studio/studio',
        headers: authHdr,
      });
      assert.strictEqual(studioAliasRes.statusCode, 200);
      assert.strictEqual(studioAliasRes.json.ok, true);
    } finally {
      await srv.stop();
    }
  } finally {
    process.env.HOME = origHome;
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(tempCfg, { recursive: true, force: true });
  }

  console.log('   ✓ Studio /commands, attachments, tool-retry error hiding & cross-platform adapters passed');
}

async function testSettingsAndAccessibilitySuite() {
  console.log('2i. Testing unified Settings, Color Schemes, Font Scaling, & Colorblind Accessibility...');

  // 1. Sanitization & bounds clamping
  const clamped = AppSettings.sanitizeSettings(
    {
      themeMode: 'invalid-mode',
      colorScheme: 'bogus-scheme',
      uiFontSize: 99,
      termFontSize: 3,
      colorblindMode: 'red-green',
      dyslexiaSpacing: true,
      reduceMotion: true,
      agyEnterBehavior: 'return',
    },
    'desktop'
  );
  assert.strictEqual(clamped.themeMode, 'system');
  assert.strictEqual(clamped.colorScheme, 'default');
  assert.strictEqual(clamped.uiFontSize, 20);
  assert.strictEqual(clamped.termFontSize, 10);
  assert.strictEqual(clamped.colorblindMode, 'red-green');
  assert.strictEqual(clamped.dyslexiaSpacing, true);
  assert.strictEqual(clamped.reduceMotion, true);
  assert.strictEqual(clamped.agyEnterBehavior, 'return');

  // 2. OLED Midnight dark-locked scheme + custom accent
  const oledResolved = AppSettings.computeResolvedAppearance(
    {
      themeMode: 'light', // OLED locks to dark
      colorScheme: 'oled',
      accentColor: 'violet',
      uiFontSize: 16,
      termFontSize: 15,
      cursorStyle: 'bar',
      cursorBlink: false,
    },
    { platform: 'remote' }
  );
  assert.strictEqual(oledResolved.effectiveMode, 'dark');
  assert.strictEqual(oledResolved.cssVars['--bg-app'], '#000000');
  assert.strictEqual(oledResolved.cssVars['--accent'], '#a78bfa');
  assert.strictEqual(oledResolved.cssVars['--ui-font-size'], '16px');
  assert.strictEqual(oledResolved.xtermTheme.background, '#000000');
  assert.strictEqual(oledResolved.xtermTheme.cursor, '#a78bfa');
  assert.strictEqual(oledResolved.xtermOptions.fontSize, 15);
  assert.strictEqual(oledResolved.xtermOptions.cursorStyle, 'bar');
  assert.strictEqual(oledResolved.xtermOptions.cursorBlink, false);

  // 3. Dual-variant scheme (Solarized Dark vs Light)
  const solDark = AppSettings.computeResolvedAppearance({
    themeMode: 'dark',
    colorScheme: 'solarized',
  });
  const solLight = AppSettings.computeResolvedAppearance({
    themeMode: 'light',
    colorScheme: 'solarized',
  });
  assert.strictEqual(solDark.cssVars['--bg-pane'], '#002b36');
  assert.strictEqual(solLight.cssVars['--bg-pane'], '#fdf6e3');

  // 4. Colorblind-safe Okabe-Ito semantic palette + Dyslexia font preset
  const cbResolved = AppSettings.computeResolvedAppearance({
    themeMode: 'light',
    colorblindMode: 'red-green',
    fontPreset: 'dyslexia',
  });
  assert.strictEqual(cbResolved.cssVars['--status-ok'], '#0072b2');
  assert.strictEqual(cbResolved.cssVars['--rt-ok'], '#0072b2');
  assert.strictEqual(cbResolved.cssVars['--status-err'], '#b83280');
  assert(cbResolved.cssVars['--font-sans'].includes('OpenDyslexic'));

  // 5. Always-available Sync Session Info (Code, QR, & URLs when stopped AND via /api/v1/sync-info)
  const syncCfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-sync-settings-'));
  try {
    const srv = new TailscaleRemoteServer({
      configDir: syncCfgDir,
      homeDir: os.homedir(),
      mode: 'integrated',
      getNativeTerminals: () => [],
      getExternalTerminals: () => [],
      getScrollback: () => '',
      getPresets: () => [],
      getQuota: () => null,
      refreshQuota: async () => null,
      scanExternal: async () => [],
      createTerminal: async () => null,
      writeTerminal: () => {},
      resizeTerminal: () => {},
      signalTerminal: () => {},
      killTerminal: () => {},
      updateTerminalMeta: () => null,
      acknowledgeTerminal: () => {},
      acknowledgeAll: () => {},
      sendExternalInput: async () => true,
      adoptExternal: async () => null,
    });
    // Simulate stopped server with detected Tailscale IP
    srv.tailscaleInfo = { ipv4: '100.64.65.42', dnsName: '' };
    const stoppedStatus = srv.getServerStatus({ includeSecrets: true });
    assert.strictEqual(stoppedStatus.running, false);
    assert.strictEqual(
      stoppedStatus.baseUrl,
      'http://100.64.65.42:7780',
      'Stopped server status must still populate true Tailscale sync URL for Settings'
    );
    assert(stoppedStatus.accessToken && stoppedStatus.accessToken.length >= 32);
    assert(
      /^[2-9A-HJ-KM-NP-Z]{4}-[2-9A-HJ-KM-NP-Z]{4}-[2-9A-HJ-KM-NP-Z]{4}$/.test(
        stoppedStatus.shortCode
      ),
      `Expected unambiguous 12-char Easy Sync Code without 0/O/1/I/L, got: ${stoppedStatus.shortCode}`
    );
    assert.strictEqual(
      stoppedStatus.shortCode,
      deriveShortPairingCode(stoppedStatus.accessToken)
    );
    assert.strictEqual(
      matchesAccessTokenOrShortCode(
        stoppedStatus.shortCode.toLowerCase().replace(/-/g, ' '),
        stoppedStatus.accessToken
      ),
      true,
      'Easy Sync Code matcher must accept lowercase and spaces/no-dashes'
    );
    assert.strictEqual(
      matchesAccessTokenOrShortCode('WRNG-CODE-9999', stoppedStatus.accessToken),
      false
    );
    assert(stoppedStatus.pairUrl.includes(encodeURIComponent(stoppedStatus.accessToken)));
    assert(stoppedStatus.shortPairUrl.includes('/pair?code='));
    assert(stoppedStatus.qrSvg.includes('<svg'));
    assert.strictEqual(typeof AppSettings.buildTranscriptionBlocks, 'function');
    assert.strictEqual(typeof AppSettings.buildTranscribableUrlEl, 'function');
    assert(
      fs.existsSync(path.join(__dirname, '..', 'src', 'renderer', 'sync-window.html')),
      'Dedicated Sync Popup Window HTML must exist'
    );
    assert(
      fs.existsSync(path.join(__dirname, '..', 'src', 'renderer', 'sync-window.js')),
      'Dedicated Sync Popup Window JS must exist'
    );

    const started = await srv.start({ port: 0, bindLoopbackOnly: true });
    try {
      const unauthSync = await httpJsonRequest({
        port: started.port,
        reqPath: '/api/v1/sync-info',
      });
      assert.strictEqual(unauthSync.statusCode, 401, 'Unauthenticated /api/v1/sync-info must return 401');

      const authedSync = await httpJsonRequest({
        port: started.port,
        reqPath: '/api/v1/sync-info',
        headers: { Authorization: `Bearer ${started.accessToken}` },
      });
      assert.strictEqual(authedSync.statusCode, 200);
      assert.strictEqual(authedSync.json.ok, true);
      assert.strictEqual(authedSync.json.sync.accessToken, started.accessToken);
      assert.strictEqual(authedSync.json.sync.shortCode, started.shortCode);
      assert(authedSync.json.sync.pairUrl.includes('/pair?token='));
      assert(authedSync.json.sync.qrSvg.includes('<svg'));

      // Verify manual transcription login using Easy Sync Code (lowercase, without dashes!)
      const shortLoginRes = await httpJsonRequest({
        port: started.port,
        method: 'POST',
        reqPath: '/api/v1/auth/login',
        body: { token: started.shortCode.toLowerCase().replace(/-/g, '') },
      });
      assert.strictEqual(shortLoginRes.statusCode, 200);
      assert.strictEqual(shortLoginRes.json.ok, true);
      assert(shortLoginRes.json.sessionToken.startsWith('sid_'));

      // Verify `/pair?code=...` one-step URL redirect sets session cookie
      const shortPairRes = await httpJsonRequest({
        port: started.port,
        reqPath: `/pair?code=${encodeURIComponent(started.shortCode)}`,
      });
      assert.strictEqual(shortPairRes.statusCode, 302);
      assert(
        String(shortPairRes.headers['set-cookie'] || '').includes('climates_sid='),
        'Short pairing code URL must establish an authenticated session cookie'
      );

      const settingsBundle = await httpJsonRequest({
        port: started.port,
        reqPath: '/app-settings.js',
      });
      assert.strictEqual(settingsBundle.statusCode, 200);
      assert(settingsBundle.raw.includes('clm-sync-quickbar'));
      assert(settingsBundle.raw.includes('buildTranscriptionBlocks'));
    } finally {
      await srv.stop();
    }
  } finally {
    fs.rmSync(syncCfgDir, { recursive: true, force: true });
  }

  console.log('   ✓ Settings, Color Schemes, Font Scaling, Sync Info, & Colorblind Accessibility passed');
}

async function testAntigravityModelSelectionAndPendingSend() {
  console.log('2i. Testing Antigravity Model & Effort Catalog, Switching, Pending Sending, & Compact Thinking...');

  // 1. Spinner + ANSI carriage-return stripping in `agy models` parser
  const sampleAgyStdout = [
    '\r⠋ Fetching available models...\r⠙ Fetching available models...\rgemini-4-neon-high             Gemini 4 Neon (High)',
    'gemini-4-neon-xhigh            Gemini 4 Neon (XHigh)',
    'gemini-4-neon-medium           Gemini 4 Neon (Medium)',
    'gemini-4-neon-low              Gemini 4 Neon (Low)',
    'gemini-4-carbon-high           Gemini 4 Carbon (High)',
    'gemini-pro-orchestrator-neon   Orchestrator (Neon)',
    'gemini-pro-orchestrator        Orchestrator (Carbon)',
    'claude-opus-5-5-high           Claude Opus 5.5 (High)',
    'claude-sonnet-5-5-medium       Claude Sonnet 5.5 (Medium)',
  ].join('\r\n');

  const parsedModels = ModelCatalog.parseAgyModelsOutput(sampleAgyStdout);
  assert.strictEqual(parsedModels.length, 9, 'Expected 9 parsed models after stripping spinner CR');
  assert.strictEqual(parsedModels[0].id, 'gemini-4-neon-high');
  assert.strictEqual(parsedModels[0].shortLabel, 'Neon · High');
  assert.strictEqual(parsedModels[0].effort, 'high');
  assert.strictEqual(parsedModels[1].shortLabel, 'Neon · XHigh');
  assert.strictEqual(parsedModels[1].effort, 'xhigh');
  assert.strictEqual(parsedModels[5].shortLabel, 'Orch · Neon');
  assert.strictEqual(parsedModels[5].isOrchestrator, true);
  assert.strictEqual(parsedModels[7].shortLabel, 'Opus 5.5 · High');
  assert.strictEqual(parsedModels[7].quotaGroup, '3p');

  const grouped = ModelCatalog.groupModelsIntoFamilies(parsedModels);
  assert.strictEqual(grouped[0].familyId, 'gemini-pro-orchestrator');
  const neonFam = grouped.find((f) => f.familyId === 'gemini-4-neon');
  assert.deepStrictEqual(neonFam.supportedEfforts, ['low', 'medium', 'high', 'xhigh']);

  // 2. Atomic model + effort command resolution & security allowlist
  const swAtomic = ModelCatalog.resolveModelSwitchCommand({
    cliBrand: 'antigravity',
    modelId: 'gemini-4-neon',
    effort: 'xhigh',
    catalogModels: parsedModels,
  });
  assert.strictEqual(swAtomic.ok, true);
  assert.strictEqual(swAtomic.command, '/model gemini-4-neon-xhigh');
  assert.strictEqual(swAtomic.targetMeta.shortLabel, 'Neon · XHigh');

  const swOrchEffort = ModelCatalog.resolveModelSwitchCommand({
    cliBrand: 'antigravity',
    effort: 'low',
    currentModel: 'Orchestrator (Carbon)',
    catalogModels: parsedModels,
  });
  assert.strictEqual(swOrchEffort.ok, false, 'Orchestrator must reject standalone effort adjustment');

  const swInject = ModelCatalog.resolveModelSwitchCommand({
    cliBrand: 'antigravity',
    modelId: 'gemini-4-neon-high; rm -rf /',
    catalogModels: parsedModels,
  });
  assert.strictEqual(swInject.ok, false, 'Injection characters in modelId must be rejected');

  // 3. Slash autocomplete (`/model <query>`, `/effort <query>`) & bare `/model` TUI-trap guard
  const agySummary = { cliBrand: 'antigravity', fgCommand: 'agy', modelName: 'Gemini 4 Carbon (High)' };
  const acModel = CliCommands.matchSlashAutocomplete(agySummary, '/model neon xh');
  assert(acModel && acModel.length === 1 && acModel[0].selectModelId === 'gemini-4-neon-xhigh');

  const acEffort = CliCommands.matchSlashAutocomplete(agySummary, '/effort xh');
  assert(acEffort && acEffort.length === 1 && acEffort[0].selectEffort === 'xhigh');

  const bareModelGuard = CliCommands.classifyModelSlashInput(agySummary, '/model');
  assert.deepStrictEqual(bareModelGuard, { kind: 'open-picker', focusEffort: false });

  const bareEffortGuard = CliCommands.classifyModelSlashInput(agySummary, '/effort');
  assert.deepStrictEqual(bareEffortGuard, { kind: 'open-picker', focusEffort: true });

  const directSlug = CliCommands.classifyModelSlashInput(agySummary, '/model gemini-4-neon-xhigh');
  assert.deepStrictEqual(directSlug, {
    kind: 'switch-model',
    modelId: 'gemini-4-neon-xhigh',
    effort: '',
  });

  const oneShotPrompt = CliCommands.classifyModelSlashInput(
    agySummary,
    '/model gemini-4-neon-xhigh Explain why this race happens'
  );
  assert.strictEqual(oneShotPrompt, null, 'One-shot `/model <slug> <prompt>` must pass through as a prompt');

  // 4. Tailscale Remote `/api/v1/models` and `/api/v1/sessions/:id/model` E2E verification
  const tempCfg = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-models-api-'));
  const deliveredExt = [];
  const srv = new TailscaleRemoteServer({
    configDir: tempCfg,
    homeDir: os.homedir(),
    mode: 'integrated',
    getNativeTerminals: () => [],
    getExternalTerminals: () => [
      {
        id: 'ext-agy-1',
        isExternal: true,
        summary: {
          id: 'ext-agy-1',
          isExternal: true,
          cliBrand: 'antigravity',
          fgCommand: 'agy',
          sessionId: '11111111-2222-3333-4444-555555555555',
          modelName: 'Gemini 4 Carbon (High)',
          isMidTurn: false,
          status: 'idle',
        },
      },
    ],
    getScrollback: () => '',
    getPresets: () => [],
    getQuota: () => null,
    refreshQuota: async () => null,
    scanExternal: async () => [],
    createTerminal: async () => null,
    writeTerminal: () => {},
    resizeTerminal: () => {},
    signalTerminal: () => {},
    killTerminal: () => {},
    updateTerminalMeta: () => null,
    acknowledgeTerminal: () => {},
    acknowledgeAll: () => {},
    sendExternalInput: async (id, payload) => {
      deliveredExt.push({ id, ...payload });
      return true;
    },
    adoptExternal: async () => null,
  });

  try {
    const st = await srv.start({ port: 0, bindLoopbackOnly: true });
    const authHeaders = { Authorization: `Bearer ${st.accessToken}` };

    const listRes = await httpJsonRequest({
      port: st.port,
      reqPath: '/api/v1/models?brand=antigravity',
      headers: authHeaders,
    });
    assert.strictEqual(listRes.statusCode, 200);
    assert.strictEqual(listRes.json.ok, true);
    assert(listRes.json.models.length >= 10, 'Expected Antigravity models catalog');
    assert(Array.isArray(listRes.json.families) && listRes.json.families.length >= 4);

    const switchRes = await httpJsonRequest({
      port: st.port,
      method: 'POST',
      reqPath: '/api/v1/sessions/ext-agy-1/model',
      headers: authHeaders,
      body: { modelId: 'gemini-4-neon-xhigh' },
    });
    assert.strictEqual(switchRes.statusCode, 200);
    assert.strictEqual(switchRes.json.ok, true);
    assert.strictEqual(switchRes.json.command, '/model gemini-4-neon-xhigh');
    assert.strictEqual(switchRes.json.model.shortLabel, 'Neon · XHigh');
    assert.strictEqual(deliveredExt.length, 1);
    assert.strictEqual(deliveredExt[0].text, '/model gemini-4-neon-xhigh');
    assert.strictEqual(deliveredExt[0].submitKey, 'Return');
    assert.deepStrictEqual(deliveredExt[0].leadKeys, ['Escape', 'ctrl+u']);
  } finally {
    await srv.stop();
    fs.rmSync(tempCfg, { recursive: true, force: true });
  }

  // 5. Pending Outbound ("Sending…") Lifecycle & Compact Thinking Indicator Check
  const initialFeed = [{ kind: 'user', label: 'You', text: 'First prompt' }];
  const pendingList = [];
  const pEntry = RichTranscript.createPendingSendEntry({
    text: '@/tmp/img.png\nFix the layout bug',
    rawUserText: 'Fix the layout bug',
    feedItems: initialFeed,
    summary: { cliBrand: 'antigravity', feedTotalCount: 1, stepCursor: 2 },
  });
  assert(pEntry && pEntry.pendingState === 'sending');
  pendingList.push(pEntry);

  // Utility command `/compact` must NOT create a lingering chat bubble
  const utilEntry = RichTranscript.createPendingSendEntry({
    text: '/compact',
    rawUserText: '/compact',
    feedItems: initialFeed,
    summary: { cliBrand: 'antigravity' },
  });
  assert.strictEqual(utilEntry, null);

  // Before transcript updates, pending entry remains in-flight
  RichTranscript.reconcilePendingMessages(pendingList, initialFeed, {
    cliBrand: 'antigravity',
    feedTotalCount: 1,
  });
  assert.strictEqual(pendingList.length, 1, 'Pending message must remain visible as Sending…');

  // Once transcript records the new user turn, pending entry graduates and disappears automatically
  const updatedFeed = [
    ...initialFeed,
    { kind: 'user', label: 'You', text: 'Fix the layout bug' },
  ];
  RichTranscript.reconcilePendingMessages(pendingList, updatedFeed, {
    cliBrand: 'antigravity',
    feedTotalCount: 2,
  });
  assert.strictEqual(pendingList.length, 0, 'Pending message must clear once real user turn lands');

  // Verify "work in progress…" was removed from lower-left Working/Thinking dialog
  const rtSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'renderer', 'rich-transcript.js'),
    'utf8'
  );
  assert(
    !rtSrc.includes('work in progress'),
    'Expected lower-left Thinking/Working indicator not to include "work in progress"'
  );

  console.log('   ✓ Antigravity Model & Effort Selection, Pending Sending…, & Compact Thinking passed');
}

async function testRealtimeWorkingAndUnstuckStateMachine() {
  console.log('2j. Testing real-time Thinking/Working unsticking, statusLine idle/confirm, & PTY mid-turn state...');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-unstuck-test-'));
  const prevCfg = process.env.CLIMATES_CONFIG_DIR;
  process.env.CLIMATES_CONFIG_DIR = path.join(tmpRoot, 'climates-cfg');

  try {
    const convId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const logsDir = path.join(
      tmpRoot,
      '.gemini',
      'antigravity-cli',
      'brain',
      convId,
      '.system_generated',
      'logs'
    );
    const sessionsDir = path.join(process.env.CLIMATES_CONFIG_DIR, 'telemetry', 'sessions');
    fs.mkdirSync(logsDir, { recursive: true });
    fs.mkdirSync(sessionsDir, { recursive: true });

    const transcriptFile = path.join(logsDir, 'transcript.jsonl');
    const slFile = path.join(sessionsDir, `${convId}.json`);

    // Case 1: User ran `/compact` or cancelled turn (`CHECKPOINT` / `USER_INPUT` is last step),
    // and statusLine reports `agentState: "idle"` -> must NOT stay stuck in `thinking`!
    fs.writeFileSync(
      transcriptFile,
      [
        JSON.stringify({ step_index: 1, type: 'USER_INPUT', content: 'Hello' }),
        JSON.stringify({ step_index: 2, type: 'CHECKPOINT', content: 'Compacted summary' }),
      ].join('\n') + '\n'
    );
    const tStat1 = fs.statSync(transcriptFile);
    fs.writeFileSync(
      slFile,
      JSON.stringify({
        updatedAtMs: Math.round(tStat1.mtimeMs) + 50,
        conversationId: convId,
        agentState: 'idle',
        model: { id: 'Gemini 4 Neon (High)', display_name: 'Gemini 4 Neon (High)', effort: 'high' },
      })
    );

    const afterCompact = analyzeAntigravitySession(0, {
      convIdOverride: convId,
      homeDir: tmpRoot,
      useCache: false,
    });
    assert.strictEqual(
      afterCompact.phase,
      'turn_done',
      `Expected idle statusLine to clear CHECKPOINT thinking, got ${afterCompact.phase}`
    );

    // Case 2: Final PLANNER_RESPONSE (`turn_done`) landed 150ms AFTER the last `working` statusLine tick ->
    // must remain `turn_done` and NEVER be overridden backwards to `thinking`!
    fs.writeFileSync(
      transcriptFile,
      [
        JSON.stringify({ step_index: 1, type: 'USER_INPUT', content: 'Hello' }),
        JSON.stringify({
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          content: 'All done!',
          tool_calls: [],
        }),
      ].join('\n') + '\n'
    );
    const tStat2 = fs.statSync(transcriptFile);
    fs.writeFileSync(
      slFile,
      JSON.stringify({
        updatedAtMs: Math.round(tStat2.mtimeMs) - 150,
        conversationId: convId,
        agentState: 'working',
      })
    );

    const newerTurnDone = analyzeAntigravitySession(0, {
      convIdOverride: convId,
      homeDir: tmpRoot,
      useCache: false,
    });
    assert.strictEqual(
      newerTurnDone.phase,
      'turn_done',
      `Newer completed PLANNER_RESPONSE must not be overridden by older working tick, got ${newerTurnDone.phase}`
    );

    // Case 3: Tool confirmation dialog open (`toolConfirmationPending: true`) -> must be `approval`, not `tool_running`!
    fs.writeFileSync(
      transcriptFile,
      [
        JSON.stringify({ step_index: 1, type: 'USER_INPUT', content: 'Run deploy' }),
        JSON.stringify({
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          content: '',
          tool_calls: [{ name: 'run_command', args: { CommandLine: 'deploy.sh' } }],
        }),
      ].join('\n') + '\n'
    );
    const tStat3 = fs.statSync(transcriptFile);
    fs.writeFileSync(
      slFile,
      JSON.stringify({
        updatedAtMs: Math.round(tStat3.mtimeMs) + 60,
        conversationId: convId,
        agentState: 'working',
        toolConfirmationPending: true,
      })
    );

    const awaitingConfirm = analyzeAntigravitySession(0, {
      convIdOverride: convId,
      homeDir: tmpRoot,
      useCache: false,
    });
    assert.strictEqual(awaitingConfirm.phase, 'approval');

    // Case 4: Native PTY running an idle AI CLI (`status: "running"`, `cliBrand: "antigravity"`, `phase: "turn_done"`)
    // must expose `isMidTurn: false` and `computeIsSessionWorking` must return `false`!
    const tracker = new TerminalStatusTracker('t-agy-idle', { cwd: tmpRoot });
    tracker.updateProcSnapshot(
      {
        fgCommand: 'agy',
        fgComm: 'agy',
        isAtShellPrompt: false,
        category: 'ai',
      },
      { isFocused: true, windowFocused: true }
    );
    tracker.updateCliIntelligence(
      {
        cliBrand: 'antigravity',
        cliShort: 'AGY',
        cliLabel: 'Antigravity',
        phase: 'turn_done',
        reason: 'AGY: Waiting for prompt',
        stepCursor: 20,
      },
      { isFocused: true, windowFocused: true }
    );
    const idlePtySummary = tracker.getSummary();
    assert.strictEqual(idlePtySummary.status, 'running');
    assert.strictEqual(idlePtySummary.isMidTurn, false);
    assert.strictEqual(
      RichTranscript.computeIsSessionWorking(idlePtySummary, false),
      false,
      'Idle AI CLI in native PTY must not render as Working'
    );

    tracker.updateCliIntelligence(
      {
        cliBrand: 'antigravity',
        cliShort: 'AGY',
        cliLabel: 'Antigravity',
        phase: 'tool_running',
        reason: 'AGY: run_command',
        stepCursor: 30,
      },
      { isFocused: true, windowFocused: true }
    );
    const busyPtySummary = tracker.getSummary();
    assert.strictEqual(busyPtySummary.isMidTurn, true);
    assert.strictEqual(RichTranscript.computeIsSessionWorking(busyPtySummary, false), true);

    // Case 5: Utility slash commands do not arm optimistic working
    assert.strictEqual(RichTranscript.shouldTriggerOptimisticWorking('/usage'), false);
    assert.strictEqual(RichTranscript.shouldTriggerOptimisticWorking('/model gemini-4-neon-high'), false);
    assert.strictEqual(RichTranscript.shouldTriggerOptimisticWorking('/effort xhigh'), false);
    assert.strictEqual(
      RichTranscript.shouldTriggerOptimisticWorking('/model gemini-4-neon-high Audit auth flow'),
      true
    );
    assert.strictEqual(RichTranscript.shouldTriggerOptimisticWorking('Fix this bug'), true);
  } finally {
    if (prevCfg === undefined) {
      delete process.env.CLIMATES_CONFIG_DIR;
    } else {
      process.env.CLIMATES_CONFIG_DIR = prevCfg;
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  console.log('   ✓ Real-time Thinking/Working unsticking, statusLine idle/confirm, & PTY mid-turn state passed');
}

async function testParkedSendingClearModelSyncAndIpAutolinks() {
  console.log('2k. Testing parked Sending… auto-clear, persistent idle model sync, & clickable IP/localhost links...');

  // 1. Parked / idle session must clear pending "Sending…" promptly once transportDoneAt elapsed
  const parkedSummary = {
    cliBrand: 'antigravity',
    isMidTurn: false,
    cliPhase: 'turn_done',
    status: 'idle',
    pendingInputCount: 0,
    feedTotalCount: 1,
  };
  const existingFeed = [{ kind: 'user', label: 'You', text: 'Earlier message' }];
  const stuckCandidate = RichTranscript.createPendingSendEntry({
    text: 'We need clickable IP links',
    rawUserText: 'We need clickable IP links',
    feedItems: existingFeed,
    summary: parkedSummary,
  });
  stuckCandidate.transportDoneAt = Date.now() - 3200;
  const parkedPending = [stuckCandidate];
  RichTranscript.reconcilePendingMessages(parkedPending, existingFeed, parkedSummary);
  assert.strictEqual(
    parkedPending.length,
    0,
    'Parked/idle session must clear pending Sending… once transportDoneAt + 3s elapsed without turn start'
  );

  // 2. Idle model override must NOT revert after 18s (since agy does not invoke statusLine on idle /model),
  // AND manual `/model` updates in `settings.json` on an active terminal must update `analyzeAntigravitySession`!
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-modelsync-test-'));
  const prevCfg = process.env.CLIMATES_CONFIG_DIR;
  process.env.CLIMATES_CONFIG_DIR = path.join(tmpRoot, 'climates-cfg');
  try {
    const thirtySecAgo = Date.now() - 30000;
    ModelCatalog.setOptimisticSessionModel(
      ['conv-idle-persist'],
      ModelCatalog.parseModelMetadata('Gemini 4 Neon (XHigh)', 'xhigh'),
      thirtySecAgo
    );
    const stillActive = ModelCatalog.getOptimisticSessionModel(
      ['conv-idle-persist'],
      thirtySecAgo - 50000
    );
    assert(stillActive && stillActive.shortLabel === 'Neon · XHigh', 'Idle model switch must not revert after 18s');

    const handedOff = ModelCatalog.getOptimisticSessionModel(
      ['conv-idle-persist'],
      thirtySecAgo + 1000
    );
    assert.strictEqual(handedOff, null, 'Model override must hand off once newer statusLine telemetry arrives');

    // Manual `/model` inside OS terminal updates `~/.gemini/antigravity-cli/settings.json` while statusLine is older
    const convId = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';
    const agyDir = path.join(tmpRoot, '.gemini', 'antigravity-cli');
    const logsDir = path.join(agyDir, 'brain', convId, '.system_generated', 'logs');
    const sessionsDir = path.join(process.env.CLIMATES_CONFIG_DIR, 'telemetry', 'sessions');
    fs.mkdirSync(logsDir, { recursive: true });
    fs.mkdirSync(sessionsDir, { recursive: true });

    fs.writeFileSync(
      path.join(logsDir, 'transcript.jsonl'),
      JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', model: 'gemini-4-carbon-high', content: 'Hi' }) + '\n'
    );
    const oldSlTime = Date.now() - 120000;
    fs.writeFileSync(
      path.join(sessionsDir, `${convId}.json`),
      JSON.stringify({
        updatedAtMs: oldSlTime,
        conversationId: convId,
        agentState: 'idle',
        model: { id: 'Gemini 4 Carbon (High)', display_name: 'Gemini 4 Carbon (High)', effort: 'high' },
      })
    );
    const settingsFile = path.join(agyDir, 'settings.json');
    fs.writeFileSync(settingsFile, JSON.stringify({ model: 'Claude Opus 5.5 (High)' }));
    const settingsMtime = fs.statSync(settingsFile).mtimeMs;

    const syncedInfo = analyzeAntigravitySession(0, {
      convIdOverride: convId,
      homeDir: tmpRoot,
      ptsMtimeMs: settingsMtime,
      isOsWindowFocused: true,
      useCache: false,
    });
    assert.strictEqual(syncedInfo.modelShort, 'Opus 5.5 · High');
  } finally {
    if (prevCfg === undefined) {
      delete process.env.CLIMATES_CONFIG_DIR;
    } else {
      process.env.CLIMATES_CONFIG_DIR = prevCfg;
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // 3. Clickable bare IPv4, `localhost:port`, `0.0.0.0:port`, `.ts.net`, inline backticks, & negative checks
  assert.strictEqual(
    RichTranscript.parseNavigableAddress('100.64.65.42:7780'),
    'http://100.64.65.42:7780'
  );
  assert.strictEqual(
    RichTranscript.parseNavigableAddress('192.168.1.50'),
    'http://192.168.1.50'
  );
  assert.strictEqual(
    RichTranscript.parseNavigableAddress('0.0.0.0:5173'),
    'http://127.0.0.1:5173'
  );
  assert.strictEqual(
    RichTranscript.parseNavigableAddress('localhost:3000/dashboard', { remoteHost: '100.64.65.42' }),
    'http://100.64.65.42:3000/dashboard'
  );
  assert.strictEqual(
    RichTranscript.parseNavigableAddress('nachoserver.tail1234.ts.net:7780'),
    'http://nachoserver.tail1234.ts.net:7780'
  );
  assert.strictEqual(
    RichTranscript.parseNavigableAddress('app.js:123'),
    '',
    'Source file:line references must not be treated as URLs'
  );
  assert.strictEqual(RichTranscript.parseNavigableAddress('999.0.0.1:8080'), '');
  assert.strictEqual(RichTranscript.parseNavigableAddress('javascript:alert(1)'), '');

  const inlineToks = RichTranscript.tokenizeInline(
    'Server listening at 100.64.65.42:7780 and localhost:3000/api (see app.js:42).'
  );
  const autoLinks = inlineToks.filter((t) => t.type === 'autolink');
  assert.strictEqual(autoLinks.length, 2, `Expected 2 autolinks, got ${JSON.stringify(autoLinks)}`);
  assert.strictEqual(autoLinks[0].href, '100.64.65.42:7780');
  assert.strictEqual(autoLinks[1].href, 'localhost:3000/api');

  console.log('   ✓ Parked Sending… auto-clear, persistent idle model sync, & clickable IP/localhost links passed');
}

async function testSameFolderSessionsRenameAndSafeMultilinePaste() {
  console.log('2j. Testing multi-session same-folder isolation, session rename, & newline-safe paste...');
  const SessionMeta = require('../src/renderer/session-meta');

  const sharedCwd = '/home/nachoserver/Documents/StafferDesk';
  const s1 = {
    id: 'ext-pts-1-101',
    sessionId: 'sess-alpha-111',
    cwd: sharedCwd,
    cliBrand: 'antigravity',
    fgCommand: 'agy',
  };
  const s2PreConv = {
    id: 'ext-pts-2-202',
    sessionId: '',
    cwd: sharedCwd,
    cliBrand: 'antigravity',
    fgCommand: 'agy',
  };

  // 1. Legacy bare-cwd metadata auto-migrates to single unambiguous session and deletes bare-cwd key
  const legacyMap = {
    [sharedCwd]: { customTitle: 'Legacy API', color: 'emerald', colorPinned: true, note: 'PR #12' },
  };
  const migratedS1 = SessionMeta.lookupExternalSessionMeta(legacyMap, s1, {
    allSummaries: [s1],
    mutate: true,
  });
  assert.strictEqual(migratedS1.customTitle, 'Legacy API');
  assert.strictEqual(legacyMap[sharedCwd], undefined, 'Legacy bare-cwd key should be removed');
  assert(legacyMap['session:sess-alpha-111'], 'Migrated entry must live under session:<id>');

  // 2. Opening a 2nd session in the exact same folder starts completely clean with zero collision
  const initialS2 = SessionMeta.lookupExternalSessionMeta(legacyMap, s2PreConv, {
    allSummaries: [s1, s2PreConv],
    mutate: true,
  });
  assert.strictEqual(initialS2.customTitle, '');
  assert.strictEqual(initialS2.note, '');

  // 3. Renaming Session 2 before it has a sessionId keys by id:<extId> and never overwrites Session 1
  let nextMap = SessionMeta.writeExternalSessionMeta(
    legacyMap,
    s2PreConv,
    { customTitle: 'StafferDesk · Frontend', note: 'UI polish', color: 'cyan' },
    { allSummaries: [s1, s2PreConv] }
  ).metaMap;
  assert.strictEqual(
    SessionMeta.lookupExternalSessionMeta(nextMap, s1, { allSummaries: [s1, s2PreConv] }).customTitle,
    'Legacy API'
  );
  assert.strictEqual(
    SessionMeta.lookupExternalSessionMeta(nextMap, s2PreConv, { allSummaries: [s1, s2PreConv] })
      .customTitle,
    'StafferDesk · Frontend'
  );

  // 4. Once Session 2 acquires a conversation sessionId, its custom title promotes to session:<uuid>
  const s2WithConv = { ...s2PreConv, sessionId: 'sess-beta-222' };
  const promotedS2 = SessionMeta.lookupExternalSessionMeta(nextMap, s2WithConv, {
    allSummaries: [s1, s2WithConv],
    mutate: true,
  });
  assert.strictEqual(promotedS2.customTitle, 'StafferDesk · Frontend');
  assert.strictEqual(nextMap['id:ext-pts-2-202'], undefined);
  assert.strictEqual(nextMap['session:sess-beta-222'].customTitle, 'StafferDesk · Frontend');

  // 5. Resetting customTitle & note cleans up empty entries cleanly
  nextMap = SessionMeta.writeExternalSessionMeta(
    nextMap,
    s2WithConv,
    { customTitle: '', note: '', color: 'system' },
    { allSummaries: [s1, s2WithConv] }
  ).metaMap;
  assert.strictEqual(nextMap['session:sess-beta-222'], undefined);

  // 6. Auto-numbering for un-renamed duplicate-folder sessions
  const r1 = { id: 'a', customTitle: '', summary: { cwd: sharedCwd, cliBrand: 'antigravity' } };
  const r2 = { id: 'b', customTitle: '', summary: { cwd: sharedCwd, cliBrand: 'antigravity' } };
  const r3 = {
    id: 'c',
    customTitle: 'Custom Third',
    summary: { cwd: sharedCwd, cliBrand: 'antigravity' },
  };
  const baseFn = () => 'StafferDesk';
  assert.strictEqual(SessionMeta.computeAutoTitleOrdinal(r1, [r1, r2, r3], baseFn), 1);
  assert.strictEqual(SessionMeta.computeAutoTitleOrdinal(r2, [r1, r2, r3], baseFn), 2);
  assert.strictEqual(SessionMeta.computeAutoTitleOrdinal(r3, [r1, r2, r3], baseFn), 1);

  // 7. Same-folder launch spec launches a fresh independent CLI (never --resume)
  const agySpec = SessionMeta.buildSameFolderLaunchSpec(s1);
  assert.strictEqual(agySpec.cwd, sharedCwd);
  assert.strictEqual(agySpec.initialCommand, 'agy');
  const shellSpec = SessionMeta.buildSameFolderLaunchSpec(s1, 'shell');
  assert.strictEqual(shellSpec.cwd, sharedCwd);
  assert.strictEqual(shellSpec.initialCommand, '');

  // 8. Verify x11-input-bridge.py uses newline-free per-line clipboard paste + ctrl+j + xclip -l 1 handshake
  const bridgePy = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'x11-input-bridge.py'),
    'utf8'
  );
  assert(
    bridgePy.includes("def _paste_single_line_with_handshake") &&
      bridgePy.includes("replace('\\r', '').replace('\\n', '')") &&
      bridgePy.includes("newline_key = 'ctrl+j' if is_ai_cli else 'Return'"),
    'x11-input-bridge.py must use newline-free per-line paste with ctrl+j for AI CLIs'
  );

  // 9. Verify TailscaleRemoteServer serves /session-meta.js and renames external sessions independently via PATCH
  const { TailscaleRemoteServer } = require('../src/tailscale-remote');
  const tmpCfg = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-samefolder-'));
  let extMetaStore = {};
  const extList = [
    { id: 'ext-pts-1-101', sessionId: 'sess-1', cwd: sharedCwd, cliBrand: 'antigravity' },
    { id: 'ext-pts-2-202', sessionId: 'sess-2', cwd: sharedCwd, cliBrand: 'antigravity' },
  ];
  const enrichExt = (item) => {
    const m = SessionMeta.lookupExternalSessionMeta(extMetaStore, item, {
      allSummaries: extList,
    });
    return { ...item, customTitle: m.customTitle || '' };
  };
  const srv = new TailscaleRemoteServer({
    configDir: tmpCfg,
    homeDir: os.homedir(),
    mode: 'integrated',
    getNativeTerminals: () => [],
    getExternalTerminals: () => extList.map(enrichExt),
    getScrollback: () => '',
    getPresets: () => [],
    getQuota: () => null,
    refreshQuota: async () => null,
    scanExternal: async () => extList.map(enrichExt),
    updateTerminalMeta: (id, body) => {
      const target = extList.find((x) => x.id === id);
      if (!target) return null;
      extMetaStore = SessionMeta.writeExternalSessionMeta(
        extMetaStore,
        target,
        { customTitle: body.customTitle ?? body.title ?? '' },
        { allSummaries: extList }
      ).metaMap;
      return enrichExt(target);
    },
  });
  const st = await srv.start({ port: 0, bindLoopbackOnly: true });
  try {
    const port = st.port;
    const tok = st.accessToken;
    const assetRes = await fetch(`http://127.0.0.1:${port}/session-meta.js`);
    assert.strictEqual(assetRes.status, 200);
    const patchRes = await httpJsonRequest({
      port,
      method: 'PATCH',
      reqPath: '/api/v1/terminals/ext-pts-2-202',
      headers: { Authorization: `Bearer ${tok}` },
      body: { title: 'Second Staffer Session' },
    });
    assert.strictEqual(patchRes.statusCode, 200);
    assert.strictEqual(patchRes.json.ok, true);
    assert.strictEqual(patchRes.json.terminal.customTitle, 'Second Staffer Session');
    const stateRes = await httpJsonRequest({
      port,
      reqPath: '/api/v1/state',
      headers: { Authorization: `Bearer ${tok}` },
    });
    const [e1, e2] = stateRes.json.externalTerminals;
    assert.strictEqual(e1.customTitle, '', 'First session in same folder must keep empty customTitle');
    assert.strictEqual(e2.customTitle, 'Second Staffer Session');
  } finally {
    await srv.stop();
    fs.rmSync(tmpCfg, { recursive: true, force: true });
  }

  // 10. Verify dedicated full-width composer textarea row on Mobile/Remote and Desktop Studio
  const remoteCss = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'remote-web', 'styles.css'),
    'utf8'
  );
  const desktopCss = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'renderer', 'styles.css'),
    'utf8'
  );
  assert(
    /\.composer-bar\s+textarea\s*\{[\s\S]*?order:\s*-1;[\s\S]*?flex:\s*1\s+1\s+100%;/m.test(
      remoteCss
    ),
    'Remote/mobile composer textarea must sit on its own full-width row'
  );
  assert(
    /\.ext-send-bar\s+textarea\s*\{[\s\S]*?order:\s*-1;[\s\S]*?flex:\s*1\s+1\s+100%;/m.test(
      desktopCss
    ),
    'Desktop Studio composer textarea must sit on its own full-width row'
  );

  // 11. Verify Artifact Markdown pagination & fence-safety for arrow-key / arrow-icon page flipping
  const RichTranscript = require('../src/renderer/rich-transcript');
  assert.strictEqual(typeof RichTranscript.splitMarkdownIntoPages, 'function');

  // Explicit <!-- page --> markers split cleanly while preserving <!-- slide --> inside ````carousel
  const carouselInsidePage = [
    '# Page One',
    '````carousel',
    'Slide A',
    '<!-- slide -->',
    'Slide B',
    '````',
    '<!-- page -->',
    '# Page Two',
    '```python',
    '# comment inside code fence must not split',
    '---',
    'print("ok")',
    '```',
  ].join('\n');
  const explicitPages = RichTranscript.splitMarkdownIntoPages(carouselInsidePage);
  assert.strictEqual(explicitPages.length, 2, `Expected 2 explicit pages, got ${explicitPages.length}`);
  assert(explicitPages[0].includes('````carousel') && explicitPages[0].includes('Slide B'));
  assert(explicitPages[1].includes('# Page Two') && explicitPages[1].includes('print("ok")'));

  // Multi-section ## headings split into logical pages (merging short # Title intro into Page 1)
  const longPlanMd = [
    '# Implementation Plan',
    'Short summary of the overall plan.',
    '',
    '## 1. Architecture & Data Model',
    'Detailed architecture notes. '.repeat(20),
    '',
    '## 2. Frontend & Keyboard Controls',
    'Detailed UI notes for arrow keys and arrow buttons. '.repeat(20),
    '',
    '## 3. Verification & Rollout',
    'Detailed verification steps and edge cases. '.repeat(20),
  ].join('\n');
  const sectionPages = RichTranscript.splitMarkdownIntoPages(longPlanMd);
  assert.strictEqual(sectionPages.length, 3, `Expected 3 section pages, got ${sectionPages.length}`);
  assert(
    sectionPages[0].includes('# Implementation Plan') &&
      sectionPages[0].includes('## 1. Architecture'),
    'Short title intro should merge with Section 1 on Page 1'
  );
  assert(sectionPages[1].startsWith('## 2. Frontend'));
  assert(sectionPages[2].startsWith('## 3. Verification'));

  console.log('   ✓ Same-folder multi-session isolation, rename REST sync, & artifact pagination passed');
}

async function testAgentFleetProcessesAndConversationReader() {
  console.log('2m. Testing Agent Fleet right pane, tracked CLI/OS processes, & Conversation Reader...');
  const { spawn } = require('child_process');
  const FleetInspector = require('../src/fleet-inspector');
  const CliIntel = require('../src/cli-intelligence');
  const FleetPaneUi = require('../src/renderer/fleet-pane');
  const { TailscaleRemoteServer } = require('../src/tailscale-remote');

  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-fleet-test-'));
  const coordId = '11111111-2222-4333-8444-555555555555';
  const subId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const claudeSid = '22222222-3333-4444-8555-666666666666';

  let childProc = null;
  let srv = null;
  try {
    // 1. Seed Antigravity Coordinator + Subagent + Background Task log
    const coordSys = path.join(
      tmpHome,
      '.gemini',
      'antigravity-cli',
      'brain',
      coordId,
      '.system_generated'
    );
    fs.mkdirSync(path.join(coordSys, 'logs'), { recursive: true });
    fs.mkdirSync(path.join(coordSys, 'subagents'), { recursive: true });
    fs.mkdirSync(path.join(coordSys, 'tasks'), { recursive: true });

    const coordLines = [
      JSON.stringify({
        step_index: 0,
        type: 'USER_INPUT',
        content:
          'Active Workspaces:\n- /tmp/fleet-demo\n<USER_REQUEST>Coordinate database migration and run test suite</USER_REQUEST>',
      }),
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        model: 'claude-opus-4-6',
        content: 'Launching Database Migration Engineer subagent and test suite task.',
        tool_calls: [
          {
            id: 'tc-steps',
            name: 'update_steps',
            args: {
              steps: [
                { title: 'Audit current schema', status: 'done' },
                { title: 'Run migration subagent and test suite', status: 'in_progress' },
                { title: 'Verify rollout', status: 'pending' },
              ],
            },
          },
          {
            id: 'tc-sub',
            name: 'invoke_subagent',
            args: {
              TypeName: 'self',
              Role: 'Database Migration Engineer',
              Prompt: 'Write schema.sql migration v14 and verify constraints.',
            },
          },
          {
            id: 'tc-cmd',
            name: 'run_command',
            args: {
              CommandLine: 'npm run test:integration',
              toolSummary: 'Run integration test suite',
              WaitMsBeforeAsync: 500,
            },
          },
        ],
      }),
      JSON.stringify({
        step_index: 2,
        type: 'GENERIC',
        content:
          `Tool is running as a background task with task id: ${coordId}/task-42\n` +
          `Task Description: npm run test:integration\n` +
          `Task logs are available at: file://${path.join(coordSys, 'tasks', 'task-42.log')}`,
      }),
    ];
    fs.writeFileSync(
      path.join(coordSys, 'logs', 'transcript.jsonl'),
      coordLines.join('\n') + '\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(coordSys, 'subagents', `${subId}.json`),
      JSON.stringify({
        conversationId: subId,
        subagentDescriptor: {
          typeName: 'self',
          role: 'Database Migration Engineer',
        },
        state: 'SUBAGENT_STATE_ALIVE',
        spawnStepIndex: 1,
        workspaceUris: ['file:///tmp/fleet-demo'],
      }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(coordSys, 'tasks', 'task-42.log'),
      'Starting integration runner...\nCompiling migration v14...\nRunning 18 specs...\n',
      'utf8'
    );

    const subSys = path.join(
      tmpHome,
      '.gemini',
      'antigravity-cli',
      'brain',
      subId,
      '.system_generated',
      'logs'
    );
    fs.mkdirSync(subSys, { recursive: true });
    const subLines = [
      JSON.stringify({
        step_index: 0,
        type: 'USER_INPUT',
        content: '<USER_REQUEST>Write schema.sql migration v14 and verify constraints.</USER_REQUEST>',
      }),
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        model: 'claude-sonnet-4-6',
        thought: 'Adding foreign key index on users_org_id.',
        content: 'Updating schema.sql with v14 constraints.',
        tool_calls: [
          {
            id: 'sub-edit-1',
            name: 'edit_file',
            args: { Path: '/tmp/fleet-demo/db/schema.sql' },
          },
        ],
      }),
    ];
    fs.writeFileSync(
      path.join(subSys, 'transcript.jsonl'),
      subLines.join('\n') + '\n',
      'utf8'
    );

    // Verify Antigravity fleet inspection
    const agyFleet = FleetInspector.inspectAntigravityFleet(coordId, { homeDir: tmpHome });
    assert.strictEqual(agyFleet.subagents.length, 1, 'Expected 1 Antigravity subagent');
    assert.strictEqual(agyFleet.subagents[0].id, subId);
    assert.strictEqual(agyFleet.subagents[0].role, 'Database Migration Engineer');
    assert.strictEqual(agyFleet.subagents[0].activityState, 'tool_running');
    assert(
      agyFleet.subagents[0].currentAction.includes('schema.sql'),
      `Expected subagent action to reference schema.sql, got: ${agyFleet.subagents[0].currentAction}`
    );
    assert(agyFleet.leadChecklist && agyFleet.leadChecklist.totalCount === 3);
    assert.strictEqual(agyFleet.leadChecklist.doneCount, 1);

    const task42 = agyFleet.trackedTasks.find(
      (t) => t.shortId === 'task-42' || t.id === 'task-42'
    );
    assert(task42, 'Expected tracked background task-42');
    assert.strictEqual(task42.status, 'running');
    assert(
      task42.logLines.some((l) => l.includes('Compiling migration v14')),
      'Expected live log tail lines on task-42'
    );

    const mockSummary = {
      id: 'ext-test-1',
      cliBrand: 'antigravity',
      sessionId: coordId,
      cwd: '/tmp/fleet-demo',
    };
    const logDetail = FleetInspector.readFleetItemDetail(mockSummary, {
      homeDir: tmpHome,
      itemType: 'task',
      itemId: 'task-42',
    });
    assert.strictEqual(logDetail.ok, true);
    assert(logDetail.logText.includes('Running 18 specs...'));

    const blockedTraversal = FleetInspector.readFleetItemDetail(mockSummary, {
      homeDir: tmpHome,
      itemType: 'task',
      itemId: '../../etc/passwd',
    });
    assert.strictEqual(blockedTraversal.ok, false, 'Path traversal in taskId must be rejected');

    // 2. Seed Claude Code session + subagent
    const claudeProj = path.join(tmpHome, '.claude', 'projects', '-tmp-fleet-demo');
    const claudeSubDir = path.join(claudeProj, claudeSid, 'subagents');
    fs.mkdirSync(claudeSubDir, { recursive: true });
    fs.writeFileSync(
      path.join(claudeProj, `${claudeSid}.jsonl`),
      JSON.stringify({
        type: 'user',
        cwd: '/tmp/fleet-demo',
        message: { role: 'user', content: 'Audit API performance across services' },
      }) + '\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(claudeSubDir, 'agent-a9f12b.meta.json'),
      JSON.stringify({
        agentType: 'Explore',
        description: 'Latency Profiler Subagent',
        model: 'claude-opus-4-6',
      }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(claudeSubDir, 'agent-a9f12b.jsonl'),
      [
        JSON.stringify({
          type: 'user',
          message: { role: 'user', content: 'Profile endpoint p99 latencies' },
        }),
        JSON.stringify({
          type: 'assistant',
          message: {
            model: 'claude-opus-4-6',
            role: 'assistant',
            content: [{ type: 'text', text: 'Measured /api/orders at 14ms p99.' }],
          },
        }),
      ].join('\n') + '\n',
      'utf8'
    );

    const cldFleet = FleetInspector.inspectClaudeFleet(claudeSid, {
      homeDir: tmpHome,
      cwd: '/tmp/fleet-demo',
    });
    assert.strictEqual(cldFleet.subagents.length, 1, 'Expected 1 Claude subagent');
    assert.strictEqual(cldFleet.subagents[0].role, 'Latency Profiler Subagent');

    // 3. Live OS child process tracking (`inspectTrackedOsProcesses`)
    if (process.platform === 'linux') {
      childProc = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], {
        stdio: 'ignore',
      });
      await new Promise((r) => setTimeout(r, 80));
      const osProcs = FleetInspector.inspectTrackedOsProcesses({ shellPid: process.pid });
      assert(
        osProcs.some((p) => p.pid === childProc.pid),
        `Expected spawned child PID ${childProc.pid} in tracked OS processes`
      );
      childProc.kill('SIGKILL');
      childProc = null;
    }

    // 4. Conversations Catalog & Rich Conversation Reader (including Fleet Siblings team switcher!)
    const catalog = CliIntel.listConversationsCatalog({ homeDir: tmpHome, limit: 50 });
    assert(
      catalog.some((c) => c.id === coordId && !c.isSubagent && c.subagentCount === 1),
      'Catalog must include Antigravity coordinator with subagentCount=1'
    );
    assert(
      catalog.some((c) => c.id === subId && c.isSubagent && c.parentSessionId === coordId),
      'Catalog must include Antigravity subagent linked to coordinator'
    );
    assert(
      catalog.some((c) => c.id === 'a9f12b' && c.cliBrand === 'claude' && c.isSubagent),
      'Catalog must include Claude subagent'
    );

    const subReader = CliIntel.readConversationForReader({
      homeDir: tmpHome,
      cliBrand: 'antigravity',
      conversationId: subId,
    });
    assert.strictEqual(subReader.ok, true);
    assert.strictEqual(subReader.isSubagent, true);
    assert.strictEqual(subReader.parentSessionId, coordId);
    assert.strictEqual(subReader.role, 'Database Migration Engineer');
    assert(subReader.feed.length >= 2, 'Expected parsed user + assistant feed turns in subagent reader');
    assert.strictEqual(
      subReader.siblings.length,
      2,
      'Expected [Coordinator, Subagent] siblings in Conversation Reader team switcher'
    );

    // 5. Shared UI totals & Tailscale Remote REST API endpoints
    const totals = FleetPaneUi.computeWorkspaceFleetTotals([
      {
        id: 'ext-test-1',
        summary: {
          isMidTurn: true,
          fleet: {
            counts: {
              subagentsTotal: 2,
              subagentsActive: 1,
              tasksRunning: 1,
              osProcesses: 2,
            },
          },
        },
      },
    ]);
    assert.strictEqual(totals.workingAgents, 1);
    assert.strictEqual(totals.activeSubagents, 1);
    assert.strictEqual(totals.activeBadgeCount, 4);

    const tmpRemoteCfg = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-fleet-remote-'));
    try {
      srv = new TailscaleRemoteServer({
        configDir: tmpRemoteCfg,
        homeDir: tmpHome,
        getNativeTerminals: () => [],
        getExternalTerminals: () => [mockSummary],
      });
      const st = await srv.start({ port: 0, bindLoopbackOnly: true });
      const port = st.port;
      const tok = st.accessToken;

      const jsRes = await fetch(`http://127.0.0.1:${port}/fleet-pane.js`);
      assert.strictEqual(jsRes.status, 200, '/fleet-pane.js static asset must be served');

      const unauthCat = await fetch(`http://127.0.0.1:${port}/api/v1/conversations`);
      assert.strictEqual(unauthCat.status, 401, '/api/v1/conversations must enforce auth');

      const authHeaders = { Authorization: `Bearer ${tok}` };
      const catHttp = await fetch(`http://127.0.0.1:${port}/api/v1/conversations?limit=30`, {
        headers: authHeaders,
      }).then((r) => r.json());
      assert.strictEqual(catHttp.ok, true);
      assert(catHttp.conversations.some((c) => c.id === subId));

      const readHttp = await fetch(
        `http://127.0.0.1:${port}/api/v1/conversations/read?brand=antigravity&id=${encodeURIComponent(
          subId
        )}`,
        { headers: authHeaders }
      ).then((r) => r.json());
      assert.strictEqual(readHttp.ok, true);
      assert.strictEqual(readHttp.role, 'Database Migration Engineer');
      assert.strictEqual(readHttp.siblings.length, 2);

      const itemHttp = await fetch(
        `http://127.0.0.1:${port}/api/v1/sessions/ext-test-1/fleet-item?type=task&itemId=task-42`,
        { headers: authHeaders }
      ).then((r) => r.json());
      assert.strictEqual(itemHttp.ok, true);
      assert(itemHttp.logText.includes('Compiling migration v14'));
    } finally {
      if (srv) {
        await srv.stop().catch(() => {});
        srv = null;
      }
      fs.rmSync(tmpRemoteCfg, { recursive: true, force: true });
    }

    console.log('   ✓ Agent Fleet inspector, tracked CLI/OS processes, & Conversation Reader passed');
  } finally {
    if (childProc) {
      try {
        childProc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    if (srv) {
      await srv.stop().catch(() => {});
    }
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
}

async function testInterruptButtonAndCanceledTurnState() {
  console.log('2n. Testing CLI-aware Interrupt button, PTY foreground SIGINT, & canceled turn state...');
  const { spawn } = require('child_process');
  const RichTranscript = require('../src/renderer/rich-transcript');
  const CliIntel = require('../src/cli-intelligence');
  const { inspectTerminalProcess } = require('../src/proc-inspector');

  // 1. CLI-aware interrupt key selection (Esc for AI CLIs, Shift/Ctrl+C for SIGINT or shells)
  for (const cliBrand of ['antigravity', 'claude', 'codex']) {
    const act = RichTranscript.resolveInterruptAction({ cliBrand, fgCommand: cliBrand });
    assert.strictEqual(act.isAiCli, true);
    assert.strictEqual(act.key, 'Escape');
    assert.strictEqual(act.ptyData, '\x1b');
    assert.strictEqual(act.signal, '');

    const forced = RichTranscript.resolveInterruptAction(
      { cliBrand, fgCommand: cliBrand },
      { forceSigint: true }
    );
    assert.strictEqual(forced.key, 'ctrl+c');
    assert.strictEqual(forced.signal, 'SIGINT');
  }

  const shellAct = RichTranscript.resolveInterruptAction({ cliBrand: '', fgCommand: 'npm run dev' });
  assert.strictEqual(shellAct.isAiCli, false);
  assert.strictEqual(shellAct.key, 'ctrl+c');
  assert.strictEqual(shellAct.ptyData, '\x03');
  assert.strictEqual(shellAct.signal, 'SIGINT');

  // 2. Antigravity CANCELED step must transition to turn_done immediately
  const tmpAgyConv = '99999999-8888-4777-8666-555555555555';
  const agyLogsDir = path.join(
    os.homedir(),
    '.gemini',
    'antigravity-cli',
    'brain',
    tmpAgyConv,
    '.system_generated',
    'logs'
  );
  fs.mkdirSync(agyLogsDir, { recursive: true });
  try {
    fs.writeFileSync(
      path.join(agyLogsDir, 'transcript.jsonl'),
      [
        JSON.stringify({
          step_index: 0,
          type: 'USER_INPUT',
          content: '<USER_REQUEST>Run long task</USER_REQUEST>',
        }),
        JSON.stringify({
          step_index: 1,
          type: 'PLANNER_RESPONSE',
          status: 'CANCELED',
          content: 'Cancelled while preparing command',
          tool_calls: [{ name: 'run_command', args: { CommandLine: 'sleep 99' } }],
        }),
        JSON.stringify({
          step_index: 2,
          type: 'GENERIC',
          status: 'CANCELED',
          content: 'Step was canceled',
        }),
      ].join('\n') + '\n',
      'utf8'
    );
    const parsedAgy = CliIntel.parseAntigravityConversation(tmpAgyConv, { useCache: false });
    assert.strictEqual(parsedAgy.phase, 'turn_done', `Expected turn_done, got ${parsedAgy.phase}`);
    assert(parsedAgy.reason.includes('Interrupted'), `Unexpected reason: ${parsedAgy.reason}`);
  } finally {
    fs.rmSync(path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain', tmpAgyConv), {
      recursive: true,
      force: true,
    });
  }

  // 3. Claude Code "[Request interrupted by user]" must transition to turn_done immediately
  const tmpClaudeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-claude-int-'));
  try {
    const claudeFile = path.join(tmpClaudeDir, '33333333-4444-4555-8666-777777777777.jsonl');
    fs.writeFileSync(
      claudeFile,
      [
        JSON.stringify({
          type: 'user',
          message: { role: 'user', content: 'Refactor the parser' },
        }),
        JSON.stringify({
          type: 'user',
          message: {
            role: 'user',
            content: [{ type: 'text', text: '[Request interrupted by user]' }],
          },
        }),
      ].join('\n') + '\n',
      'utf8'
    );
    const parsedClaude = CliIntel.analyzeClaudeSession(0, tmpClaudeDir, 0, {
      filePathOverride: claudeFile,
      useCache: false,
    });
    assert.strictEqual(
      parsedClaude.phase,
      'turn_done',
      `Expected Claude turn_done on interrupt, got ${parsedClaude.phase}`
    );
    assert(
      parsedClaude.reason.includes('Interrupted'),
      `Unexpected Claude reason: ${parsedClaude.reason}`
    );
  } finally {
    fs.rmSync(tmpClaudeDir, { recursive: true, force: true });
  }

  // 4. Live pty-worker.js SIGINT interrupts a foreground job and returns to shell prompt
  const tmpPtyCfg = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-pty-int-'));
  const workerPath = path.join(__dirname, '..', 'src', 'pty-worker.js');
  const worker = spawn(process.execPath, [workerPath], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: {
      ...process.env,
      CLIMATES_CONFIG_DIR: tmpPtyCfg,
      CLIMATES_OSC_SECRET: 'test-interrupt-sec',
    },
  });
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('PTY SIGINT interrupt test timed out')), 9000);
      let shellPid = 0;
      let buf = '';
      let sentSig = false;

      worker.on('exit', (code) => {
        if (!sentSig) {
          clearTimeout(timeout);
          reject(new Error(`pty-worker exited unexpectedly (${code})`));
        }
      });

      worker.on('message', async (msg) => {
        try {
          if (msg.type === 'ready') {
            worker.send({
              type: 'spawn',
              id: 'int1',
              cwd: '/tmp',
              initialCommand: `${process.execPath} -e "console.log('FG_READY'); setTimeout(() => {}, 30000)"`,
            });
          } else if (msg.type === 'spawned') {
            shellPid = msg.pid;
          } else if (msg.type === 'data') {
            buf += msg.data || '';
            if (!sentSig && buf.includes('FG_READY') && shellPid > 0) {
              sentSig = true;
              await sleep(250);
              const before = inspectTerminalProcess(shellPid);
              assert(before && !before.isAtShellPrompt, 'Expected foreground process running before SIGINT');
              worker.send({ type: 'signal', id: 'int1', signal: 'SIGINT' });

              let returnedToPrompt = false;
              for (let attempt = 0; attempt < 25; attempt++) {
                await sleep(120);
                const after = inspectTerminalProcess(shellPid);
                if (after && after.isAtShellPrompt) {
                  returnedToPrompt = true;
                  break;
                }
              }
              assert(returnedToPrompt, 'Expected shell to return to prompt after PTY SIGINT without dying');
              clearTimeout(timeout);
              worker.send({ type: 'shutdown' });
              resolve();
            }
          }
        } catch (err) {
          clearTimeout(timeout);
          try {
            worker.kill();
          } catch {
            // ignore
          }
          reject(err);
        }
      });
    });
  } finally {
    fs.rmSync(tmpPtyCfg, { recursive: true, force: true });
  }

  // 5. Verify UI interrupt markup & CSS hooks across Desktop, Shared Live Pill, & Tailscale Remote
  const desktopAppJs = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'renderer', 'app.js'),
    'utf8'
  );
  const desktopCss = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'renderer', 'styles.css'),
    'utf8'
  );
  const remoteHtml = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'remote-web', 'index.html'),
    'utf8'
  );
  const richCss = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'renderer', 'rich-transcript.css'),
    'utf8'
  );
  assert(desktopAppJs.includes('ext-interrupt-btn'), 'Desktop Studio composer must include interrupt button');
  assert(desktopCss.includes('.ext-interrupt-btn'), 'Desktop CSS must style .ext-interrupt-btn');
  assert(remoteHtml.includes('id="btnComposerInterrupt"'), 'Remote composer must include #btnComposerInterrupt');
  assert(remoteHtml.includes('id="btnInterruptTop"'), 'Remote header must include #btnInterruptTop');
  assert(richCss.includes('.rt-working-interrupt-btn'), 'Rich transcript CSS must style .rt-working-interrupt-btn');

  console.log('   ✓ Interrupt button, PTY foreground SIGINT, & canceled turn state checks passed');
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
    await testTailscaleRemoteAddOn();
    await testRichTranscriptArtifactsAndSecurity();
    await testStudioCommandsAttachmentsAndCrossPlatform();
    await testSettingsAndAccessibilitySuite();
    await testAntigravityModelSelectionAndPendingSend();
    await testRealtimeWorkingAndUnstuckStateMachine();
    await testParkedSendingClearModelSyncAndIpAutolinks();
    await testSameFolderSessionsRenameAndSafeMultilinePaste();
    await testAgentFleetProcessesAndConversationReader();
    await testInterruptButtonAndCanceledTurnState();
    await testElectronSmoke();
    console.log('\nALL VERIFICATION CHECKS PASSED!');
    process.exit(0);
  } catch (err) {
    console.error('\nTEST FAILED:', err);
    process.exit(1);
  }
})();
