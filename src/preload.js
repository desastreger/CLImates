'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('climates', {
  loadWorkspace: () => ipcRenderer.invoke('workspace:load'),
  saveWorkspace: (partial) => ipcRenderer.invoke('workspace:save', partial),
  pickDirectory: (defaultPath) => ipcRenderer.invoke('dialog:pick-directory', defaultPath),
  pickFiles: () => ipcRenderer.invoke('dialog:pick-files'),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),

  // System Theme Adaptation
  getThemeState: () => ipcRenderer.invoke('theme:get'),
  setThemePreference: (pref) => ipcRenderer.invoke('theme:set-preference', pref),
  onThemeUpdate: (cb) => subscribe('theme:updated', cb),

  // External OS Terminal Ingestion & Control
  scanExternalTerminals: () => ipcRenderer.invoke('external:scan'),
  spawnExternalTerminal: (opts) => ipcRenderer.invoke('external:spawn', opts),
  getQuotaAllowance: () => ipcRenderer.invoke('quota:get'),
  refreshQuotaAllowance: () => ipcRenderer.invoke('quota:refresh'),
  focusExternalWindow: (id) => ipcRenderer.send('external:focus-window', { id }),
  sendExternalLiveInput: (id, payload) =>
    ipcRenderer.send('external:live-input', { id, ...payload }),
  sendExternalInput: (id, opts) => ipcRenderer.invoke('external:send-input', { id, ...opts }),
  tileExternalWindows: (ids) => ipcRenderer.invoke('external:tile-windows', { ids }),
  adoptExternalTerminal: (id) => ipcRenderer.invoke('external:adopt', { id }),
  closeExternalTerminal: (id) => ipcRenderer.invoke('external:close', { id }),

  // Window & Left-Dock Widget Controls
  setWindowMode: (mode) => ipcRenderer.invoke('window:set-mode', mode),
  updateDockPrefs: (prefs) => ipcRenderer.invoke('window:update-dock-prefs', prefs),
  getWindowBounds: () => ipcRenderer.invoke('window:get-bounds'),
  setWindowBounds: (bounds) => ipcRenderer.send('window:set-bounds', bounds),
  windowControl: (action) => ipcRenderer.send('window:control', action),

  // Native Terminal PTY & Status Controls
  createTerminal: (opts) => ipcRenderer.invoke('terminals:create', opts),
  writeTerminal: (id, data) => ipcRenderer.send('terminals:write', { id, data }),
  resizeTerminal: (id, cols, rows) => ipcRenderer.send('terminals:resize', { id, cols, rows }),
  signalTerminal: (id, signal) => ipcRenderer.send('terminals:signal', { id, signal }),
  killTerminal: (id) => ipcRenderer.send('terminals:kill', { id }),
  setFocusedTerminal: (id) => ipcRenderer.send('terminals:set-focus', { id }),
  acknowledgeTerminal: (id) => ipcRenderer.send('terminals:acknowledge', { id }),
  acknowledgeAll: () => ipcRenderer.send('terminals:acknowledge-all'),
  updateTerminalMeta: (id, meta) => ipcRenderer.send('terminals:update-meta', { id, ...meta }),

  // Sandboxed Clipboard Access via Main Process
  copyText: (text) => ipcRenderer.send('clipboard:write', String(text || '')),
  readClipboard: () => ipcRenderer.invoke('clipboard:read'),
  readClipboardMedia: () => ipcRenderer.invoke('clipboard:read-media'),

  // Allowlisted Session Studio, Artifact, Image Asset,Attachment, & Model Selection Handlers
  listCliModels: (cliBrand, opts) =>
    ipcRenderer.invoke('models:list', { cliBrand, ...(opts || {}) }),
  setSessionModel: (id, payload) =>
    ipcRenderer.invoke('session:set-model', { id, ...(payload || {}) }),
  stageSessionAttachment: (id, payload) =>
    ipcRenderer.invoke('session:stage-attachment', { id, ...payload }),
  readSessionTranscript: (id) => ipcRenderer.invoke('session:read-transcript', { id }),
  readSessionArtifact: (id, filePath) =>
    ipcRenderer.invoke('session:read-artifact', { id, filePath }),
  readSessionAsset: (id, filePath) => ipcRenderer.invoke('session:read-asset', { id, filePath }),
  readSessionFleetItem: (id, opts) =>
    ipcRenderer.invoke('session:read-fleet-item', { id, ...(opts || {}) }),
  listConversations: (opts) => ipcRenderer.invoke('fleet:list-conversations', opts || {}),
  readConversationReader: (opts) => ipcRenderer.invoke('fleet:read-conversation', opts || {}),
  readConversationReaderMedia: (opts) =>
    ipcRenderer.invoke('fleet:read-conversation-media', opts || {}),

  // Tailscale Remote Add-on Controls
  getRemoteStatus: () => ipcRenderer.invoke('remote:get-status'),
  setRemoteEnabled: (opts) => ipcRenderer.invoke('remote:set-enabled', opts),
  rotateRemoteToken: () => ipcRenderer.invoke('remote:rotate-token'),
  refreshRemoteTailscale: () => ipcRenderer.invoke('remote:refresh-tailscale'),
  openSyncWindow: () => ipcRenderer.invoke('remote:open-sync-window'),
  setSyncWindowPin: (pinned) => ipcRenderer.invoke('remote:set-sync-window-pin', Boolean(pinned)),
  onRemoteState: (cb) => subscribe('remote:state', cb),
  onRemoteCreated: (cb) => subscribe('terminals:remote-created', cb),
  onRemoteMeta: (cb) => subscribe('terminals:remote-meta', cb),

  onWindowState: (cb) => subscribe('window:state', cb),
  onExternalSync: (cb) => subscribe('external:sync', cb),
  onQuotaUpdate: (cb) => subscribe('quota:update', cb),
  onQuotaAlert: (cb) => subscribe('quota:alert', cb),
  onSpawned: (cb) => subscribe('terminals:spawned', cb),
  onData: (cb) => subscribe('terminals:data', cb),
  onExit: (cb) => subscribe('terminals:exit', cb),
  onStatusBatch: (cb) => subscribe('terminals:status-batch', cb),
  onAttentionAlert: (cb) => subscribe('terminals:attention-alert', cb),
  onFocusRequest: (cb) => subscribe('terminals:focus-request', cb),
  onJumpAttentionRequest: (cb) => subscribe('terminals:jump-attention-request', cb),
  onError: (cb) => subscribe('terminals:error', cb),
});
