import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const coreSource = readFileSync(new URL('../chrome-extension/activityTracker.js', import.meta.url), 'utf8');
const protocolSource = readFileSync(new URL('../chrome-extension/timeRecordProtocol.js', import.meta.url), 'utf8');
const backgroundSource = readFileSync(new URL('../chrome-extension/background.js', import.meta.url), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('../chrome-extension/manifest.json', import.meta.url), 'utf8'));

type Listener = (...args: any[]) => any;

function eventHook() {
  const listeners: Listener[] = [];
  return { listeners, addListener(listener: Listener) { listeners.push(listener); } };
}

function createHarness({ initialStored, initialNow = 0, initialUuid = 0, watcherAccess = 'allowed' }: {
  initialStored?: any; initialNow?: number; initialUuid?: number; watcherAccess?: 'allowed' | 'denied';
} = {}) {
  let now = initialNow;
  let uuid = initialUuid;
  const storageValues = new Map<string, any>();
  const injectedTabs: number[] = [];
  const attachedTabs = new Set<number>();
  if (initialStored) {
    storageValues.set('chatgptActiveTimeTrackingV1', JSON.parse(JSON.stringify(initialStored)));
  }
  let alarmExists = false;
  let lastFocusedWindowId = 10;
  const tabs = new Map<number, any>([
    [1, { id: 1, windowId: 10, active: true, url: 'https://chatgpt.com/c/one' }],
    [2, { id: 2, windowId: 20, active: true, url: 'https://chatgpt.com/c/two' }],
  ]);
  const windows = new Map<number, any>([
    [10, { id: 10, focused: true }],
    [20, { id: 20, focused: false }],
  ]);
  const hooks = {
    installed: eventHook(), startup: eventHook(), message: eventHook(), alarm: eventHook(),
    activated: eventHook(), updated: eventHook(), removed: eventHook(), focusChanged: eventHook(),
  };

  class FakeDate extends Date {
    static now() { return now; }
  }

  const chrome = {
    runtime: {
      onInstalled: hooks.installed,
      onStartup: hooks.startup,
      onMessage: hooks.message,
    },
    alarms: {
      get: async () => alarmExists ? { name: 'chatgpt-active-time-tick' } : undefined,
      create: async () => { alarmExists = true; },
      onAlarm: hooks.alarm,
    },
    tabs: {
      onActivated: hooks.activated,
      onUpdated: hooks.updated,
      onRemoved: hooks.removed,
      get: async (id: number) => {
        const tab = tabs.get(id);
        if (!tab) throw new Error('Unknown tab');
        return { ...tab };
      },
      query: async ({ active, windowId }: { active?: boolean; windowId?: number }) => (
        [...tabs.values()].filter(tab => (!active || tab.active) && (windowId === undefined || tab.windowId === windowId))
          .map(tab => ({ ...tab }))
      ),
      sendMessage: async (tabId: number, message: any) => {
        if (message?.type === 'tracking:watcherPing' && attachedTabs.has(tabId)) return { ok: true };
        throw new Error('Could not establish connection. Receiving end does not exist.');
      },
    },
    scripting: {
      executeScript: async ({ target, files }: { target: { tabId: number }; files: string[] }) => {
        assert.equal(JSON.stringify(files), '["activity.js"]');
        if (watcherAccess === 'denied') {
          throw new Error('Cannot access contents of url. Extension manifest must request permission to access this host.');
        }
        injectedTabs.push(target.tabId);
        attachedTabs.add(target.tabId);
        return [];
      },
    },
    windows: {
      WINDOW_ID_NONE: -1,
      onFocusChanged: hooks.focusChanged,
      get: async (id: number) => {
        const window = windows.get(id);
        if (!window) throw new Error('Unknown window');
        return { ...window };
      },
      getLastFocused: async () => ({ ...windows.get(lastFocusedWindowId) }),
    },
    storage: {
      local: {
        get: async (key: string) => ({ [key]: storageValues.get(key) }),
        set: async (value: Record<string, any>) => {
          for (const [key, item] of Object.entries(value)) {
            storageValues.set(key, JSON.parse(JSON.stringify(item)));
          }
        },
      },
    },
  };

  let context: vm.Context;
  const importedSources = new Map([
    ['activityTracker.js', coreSource],
    ['timeRecordProtocol.js', protocolSource],
  ]);
  context = vm.createContext({
    chrome,
    console: { error() {} },
    crypto: { randomUUID: () => `uuid-${++uuid}` },
    Date: FakeDate,
    importScripts(...names: string[]) {
      for (const name of names) {
        const source = importedSources.get(name);
        if (!source) throw new Error(`missing imported service worker script: ${name}`);
        vm.runInContext(source, context, { filename: name });
      }
    },
    URL,
    Intl,
    TextEncoder,
    encodeURIComponent,
    unescape,
  });
  vm.runInContext(backgroundSource, context, { filename: 'background.js' });

  async function send(message: any, tabId?: number) {
    const listener = hooks.message.listeners[0];
    const sender = tabId ? { tab: { ...tabs.get(tabId) } } : {};
    if (message.type === 'tracking:activity' || message.type === 'tracking:pageInactive') {
      listener(message, sender, () => {});
      return;
    }
    return new Promise<any>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('message timeout')), 1000);
      listener(message, sender, (response: any) => {
        clearTimeout(timeout);
        resolve(response);
      });
    });
  }

  async function summary() {
    return send({ type: 'tracking:get' });
  }

  async function activity(tabId: number) {
    await send({ type: 'tracking:activity' }, tabId);
    return summary();
  }

  async function focus(windowId: number) {
    for (const window of windows.values()) window.focused = window.id === windowId;
    if (windowId !== -1) lastFocusedWindowId = windowId;
    hooks.focusChanged.listeners[0](windowId);
    return summary();
  }

  async function alarm() {
    hooks.alarm.listeners[0]({ name: 'chatgpt-active-time-tick' });
    return summary();
  }

  async function startup() {
    hooks.startup.listeners[0]();
    return summary();
  }

  return {
    tabs,
    windows,
    setNow(value: number) { now = value; },
    enable: () => send({ type: 'tracking:setEnabled', enabled: true }),
    disable: () => send({ type: 'tracking:setEnabled', enabled: false }),
    finalizedRecords: (destination = 'production') => send({
      type: 'time-records:getFinalized', destination,
    }),
    acknowledge: (payload: any, destination = 'production') => send({
      type: 'time-records:ackImported', destination, payload,
    }),
    activity,
    focus,
    alarm,
    startup,
    installed: async () => { hooks.installed.listeners[0](); return summary(); },
    summary,
    stored: () => storageValues.get('chatgptActiveTimeTrackingV1'),
    importStatus: () => storageValues.get('chatgptTimeAccountingImportsV1'),
    alarmExists: () => alarmExists,
    injectedTabs: () => [...injectedTabs],
  };
}

test('manifest grants only ChatGPT and the explicit research bridge hosts needed by injection', () => {
  assert.equal(manifest.permissions.includes('scripting'), true);
  assert.equal(manifest.permissions.includes('tabs'), true);
  assert.deepEqual(manifest.host_permissions, [
    'https://chatgpt.com/*',
    'https://chat.openai.com/*',
    'https://accounting-of-ai-git-codex-research-mvp-d25abe-accounting-of-ai.vercel.app/*',
    'https://accounting-of-ai-git-feature-research-mvp-accounting-of-ai.vercel.app/*',
    'http://localhost:5174/*',
    'https://accounting-of-ai.vercel.app/*',
    'http://localhost:8787/*',
    'http://127.0.0.1:8787/*',
  ]);
  assert.equal(manifest.optional_host_permissions, undefined);
  assert.equal(manifest.host_permissions.includes('<all_urls>'), false);
  assert.equal(manifest.content_scripts.some((entry: any) => (
    entry.matches.includes('https://accounting-of-ai-git-codex-research-mvp-d25abe-accounting-of-ai.vercel.app/accounting-of-AI/*')
    && entry.js.includes('timeRecordBridge.js')
  )), true);
  assert.equal(manifest.content_scripts.some((entry: any) => (
    entry.matches.includes('https://accounting-of-ai-git-feature-research-mvp-accounting-of-ai.vercel.app/accounting-of-AI/*')
    && entry.js.includes('timeRecordBridge.js')
  )), true);
  assert.equal(manifest.content_scripts.some((entry: any) => (
    entry.matches.includes('http://localhost:5174/accounting-of-AI/*')
    && entry.js.includes('timeRecordBridge.js')
  )), true);
});

test('enabling tracking attaches the watcher to an already-open ChatGPT tab', async () => {
  const app = createHarness();
  const started = await app.enable();
  assert.equal(started.active, true);
  assert.deepEqual(app.injectedTabs(), [1]);
});

test('a denied site permission is reported in Japanese and does not create unmeasured active time', async () => {
  const app = createHarness({ watcherAccess: 'denied' });
  const started = await app.enable();
  assert.equal(started.enabled, true);
  assert.equal(started.active, false);
  assert.equal(started.totalSeconds, 0);
  assert.equal(started.watcherIssue.code, 'site-access-denied');
  assert.match(started.watcherIssue.message, /現在、ChatGPTへのサイトアクセス権限がありません/);
  assert.match(started.watcherIssue.message, /すべてのサイト.*不要/);
});

test('install and browser restart reattach watchers without resetting saved seconds', async () => {
  const first = createHarness();
  await first.enable();
  first.setNow(28_000);
  assert.equal((await first.alarm()).totalSeconds, 28);
  const saved = first.stored();

  const restarted = createHarness({ initialStored: saved, initialNow: 30_000 });
  const afterStartup = await restarted.startup();
  assert.equal(afterStartup.totalSeconds, 28);
  assert.deepEqual(restarted.injectedTabs().sort(), [1, 2]);

  const updated = createHarness({ initialStored: restarted.stored(), initialNow: 31_000 });
  const afterInstall = await updated.installed();
  assert.equal(afterInstall.totalSeconds, 28);
  assert.deepEqual(updated.injectedTabs().sort(), [1, 2]);
});

test('five-minute allowance stops measuring but keeps the logical session open until twenty minutes', async () => {
  const app = createHarness();
  const started = await app.enable();
  assert.equal(started.active, true);
  assert.equal(started.totalSeconds, 0);
  assert.equal(started.sessionSeconds, 0);
  assert.equal(started.finalizedSeconds, 0);

  app.setNow(360_000);
  const afterSixMinutes = await app.alarm();
  assert.equal(afterSixMinutes.active, false);
  assert.equal(afterSixMinutes.sessionOpen, true);
  assert.equal(afterSixMinutes.totalSeconds, 300);
  assert.equal(afterSixMinutes.sessionSeconds, 300);
  assert.equal(afterSixMinutes.finalizedSeconds, 0);
  assert.equal(app.stored().records.length, 0);
  assert.equal(app.stored().session.segments[0].durationSeconds, 300);

  app.setNow(1_200_000);
  const finalized = await app.alarm();
  assert.equal(finalized.sessionOpen, false);
  assert.equal(finalized.sessionSeconds, 0);
  assert.equal(finalized.finalizedSeconds, 300);
  assert.equal(app.stored().records.length, 1);
  assert.equal(app.stored().records[0].durationSeconds, 300);
});

test('service worker restart restores the active segment and keeps the first five minutes', async () => {
  const firstWorker = createHarness();
  await firstWorker.enable();
  firstWorker.setNow(120_000);
  assert.equal((await firstWorker.alarm()).totalSeconds, 120);
  const persisted = firstWorker.stored();

  const restartedWorker = createHarness({ initialStored: persisted, initialNow: 360_000 });
  const afterDelayedAlarm = await restartedWorker.alarm();
  assert.equal(afterDelayedAlarm.active, false);
  assert.equal(afterDelayedAlarm.sessionOpen, true);
  assert.equal(afterDelayedAlarm.totalSeconds, 300);
  assert.equal(restartedWorker.stored().records.length, 0);
  assert.equal(restartedWorker.stored().session.segments[0].durationSeconds, 300);
  assert.equal(restartedWorker.alarmExists(), true);
});

test('browser restart ends the active segment at the last saved instant without counting closed time', async () => {
  const firstWorker = createHarness();
  await firstWorker.enable();
  firstWorker.setNow(120_000);
  assert.equal((await firstWorker.alarm()).totalSeconds, 120);
  const originalSessionId = firstWorker.stored().session.id;

  const restartedWorker = createHarness({ initialStored: firstWorker.stored(), initialNow: 360_000 });
  const afterStartup = await restartedWorker.startup();
  assert.equal(afterStartup.totalSeconds, 120);
  assert.equal(afterStartup.active, false);
  assert.equal(afterStartup.sessionOpen, true);
  assert.equal(restartedWorker.stored().session.id, originalSessionId);
  assert.equal(restartedWorker.stored().session.segments[0].endedAt, 120_000);

  restartedWorker.setNow(361_000);
  await restartedWorker.activity(1);
  restartedWorker.setNow(366_000);
  const resumed = await restartedWorker.activity(1);
  assert.equal(resumed.currentSessionId, originalSessionId);
  assert.equal(resumed.totalSeconds, 125);
});

test('browser restart after twenty minutes finalizes the saved session and the next activity starts another', async () => {
  const firstWorker = createHarness();
  await firstWorker.enable();
  firstWorker.setNow(120_000);
  await firstWorker.alarm();
  const originalSessionId = firstWorker.stored().session.id;

  const restartedWorker = createHarness({
    initialStored: firstWorker.stored(), initialNow: 1_300_000, initialUuid: 100,
  });
  const afterStartup = await restartedWorker.startup();
  assert.equal(afterStartup.totalSeconds, 120);
  assert.equal(afterStartup.sessionOpen, false);
  assert.equal(restartedWorker.stored().records[0].sessionId, originalSessionId);

  await restartedWorker.activity(1);
  assert.equal(restartedWorker.stored().records.length, 1);
  assert.notEqual(restartedWorker.stored().session.id, originalSessionId);
});

test('Windows app switch stops immediately and returning to Chrome does not backfill time', async () => {
  const app = createHarness();
  await app.enable();
  await app.activity(1);
  app.setNow(12_000);
  const away = await app.focus(-1);
  assert.equal(away.totalSeconds, 12);
  assert.equal(away.active, false);

  app.setNow(112_000);
  const returned = await app.focus(10);
  assert.equal(returned.totalSeconds, 12);
  assert.equal(returned.active, false);

  app.setNow(113_000);
  await app.activity(1);
  app.setNow(118_000);
  const resumed = await app.activity(1);
  assert.equal(resumed.totalSeconds, 17);
  assert.equal(app.stored().records.length, 0);
  assert.equal(app.stored().session.segments.length, 1);
  assert.equal(resumed.currentSessionId, app.stored().session.id);
});

test('periodic focus recheck rejects external-app time when the focus event is missed', async () => {
  const app = createHarness();
  await app.enable();
  await app.activity(1);
  app.setNow(10_000);
  assert.equal((await app.alarm()).totalSeconds, 10);

  app.windows.get(10).focused = false;
  app.setNow(40_000);
  const checkedAway = await app.alarm();
  assert.equal(checkedAway.totalSeconds, 10);
  assert.equal(checkedAway.active, false);

  app.windows.get(10).focused = true;
  app.setNow(100_000);
  await app.focus(10);
  assert.equal((await app.activity(1)).totalSeconds, 10);
});

test('switching between Chrome windows closes one activity before another starts', async () => {
  const app = createHarness();
  await app.enable();
  await app.activity(1);
  app.setNow(8_000);
  const switched = await app.focus(20);
  assert.equal(switched.totalSeconds, 8);
  assert.equal(switched.active, false);

  await app.activity(2);
  app.setNow(13_000);
  await app.activity(2);
  assert.equal((await app.summary()).totalSeconds, 13);
  assert.equal(app.stored().records.length, 0);
  assert.equal(app.stored().session.segments.length, 1);
  assert.equal(app.stored().current.sessionId, app.stored().session.id);
});

test('duplicate focus and status events never count an interval twice', async () => {
  const app = createHarness();
  await app.enable();
  await app.activity(1);
  app.setNow(20_000);
  assert.equal((await app.summary()).totalSeconds, 20);
  assert.equal((await app.summary()).totalSeconds, 20);
  assert.equal((await app.alarm()).totalSeconds, 20);

  app.setNow(25_000);
  assert.equal((await app.focus(-1)).totalSeconds, 25);
  assert.equal((await app.focus(-1)).totalSeconds, 25);
  assert.equal(app.stored().records.length, 0);
  assert.equal(app.stored().session.segments.length, 1);
});

test('exports only finalized daily records with the minimum transfer fields', async () => {
  const app = createHarness();
  await app.enable();
  app.setNow(30_000);
  const whileActive = await app.finalizedRecords();
  assert.equal(whileActive.ok, true);
  assert.equal(whileActive.payload.records.length, 0);

  app.setNow(60_000);
  await app.disable();
  const finalized = await app.finalizedRecords();
  assert.equal(finalized.ok, true);
  assert.equal(finalized.payload.records.length, 1);
  assert.deepEqual(Object.keys(finalized.payload.records[0]), [
    'recordId', 'sessionId', 'provider', 'localDate', 'timeZone',
    'startedAt', 'endedAt', 'durationSeconds',
  ]);
  assert.equal(finalized.payload.records[0].durationSeconds, 60);
  assert.equal(JSON.stringify(finalized.payload).includes('tabId'), false);
});

test('marks records imported only after a matching acknowledgement and per destination', async () => {
  const app = createHarness();
  await app.enable();
  app.setNow(60_000);
  await app.disable();
  const pending = await app.finalizedRecords('production');
  assert.equal(pending.payload.records.length, 1);
  assert.equal((await app.finalizedRecords('production')).payload.records.length, 1);

  const invalidPayload = {
    ...pending.payload,
    records: [{ ...pending.payload.records[0], durationSeconds: 61 }],
  };
  assert.equal((await app.acknowledge(invalidPayload, 'production')).ok, false);
  assert.equal((await app.finalizedRecords('production')).payload.records.length, 1);

  const acknowledged = await app.acknowledge(pending.payload, 'production');
  assert.equal(acknowledged.ok, true);
  assert.equal(acknowledged.acknowledgedCount, 1);
  assert.equal((await app.finalizedRecords('production')).payload.records.length, 0);
  assert.equal((await app.finalizedRecords('preview')).payload.records.length, 1);
  const integrationPreviewPayload = await app.finalizedRecords('integrationPreview');
  assert.equal(integrationPreviewPayload.payload.records.length, 1);
  assert.equal((await app.acknowledge(integrationPreviewPayload.payload, 'integrationPreview')).ok, true);
  assert.equal((await app.finalizedRecords('integrationPreview')).payload.records.length, 0);
  const researchPreviewPayload = await app.finalizedRecords('researchPreview');
  assert.equal(researchPreviewPayload.payload.records.length, 1);
  assert.equal((await app.acknowledge(researchPreviewPayload.payload, 'researchPreview')).ok, true);
  assert.equal((await app.finalizedRecords('researchPreview')).payload.records.length, 0);
  assert.equal((await app.finalizedRecords('research')).payload.records.length, 1);
  const researchPayload = await app.finalizedRecords('research');
  assert.equal((await app.acknowledge(researchPayload.payload, 'research')).ok, true);
  assert.equal((await app.finalizedRecords('research')).payload.records.length, 0);
  assert.ok(app.importStatus().destinations.production[pending.payload.records[0].recordId]);
  assert.ok(app.importStatus().destinations.integrationPreview[pending.payload.records[0].recordId]);
  assert.ok(app.importStatus().destinations.researchPreview[pending.payload.records[0].recordId]);
  assert.ok(app.importStatus().destinations.research[pending.payload.records[0].recordId]);
});
