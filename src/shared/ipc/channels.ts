export const IPC_CHANNELS = {
  // Main -> Overlay events
  OVERLAY_STATE: 'overlay:state',
  OVERLAY_STREAM_CHUNK: 'overlay:stream-chunk',

  // Overlay -> Main
  OVERLAY_GET_INITIAL_STATE: 'overlay:get-initial-state',
  OVERLAY_SAVE_BOUNDS: 'overlay:save-bounds',
  OVERLAY_SAVE_ZOOM: 'overlay:save-zoom',
  OVERLAY_SET_HISTORY_DOCK: 'overlay:set-history-dock',
  OVERLAY_SET_MOUSE_IGNORE: 'overlay:set-mouse-ignore',
  OVERLAY_CLEAR_HISTORY: 'overlay:clear-history',

  // Main -> Selector events
  SELECTOR_INIT_DISPLAY: 'selector:init-display',

  // Selector -> Main
  SELECTOR_COMMIT_REGION: 'selector:commit-region',
  SELECTOR_CANCEL: 'selector:cancel',

  // Settings -> Main
  SETTINGS_GET_SNAPSHOT: 'settings:get-snapshot',
  SETTINGS_UPDATE_CONFIG: 'settings:update-config',
  SETTINGS_SAVE_AZURE_KEY: 'settings:save-azure-key',
  SETTINGS_TEST_PROVIDER: 'settings:test-provider',
  SETTINGS_CLEAR_CACHE: 'settings:clear-cache',
  SETTINGS_SELECT_REGION: 'settings:select-region',
  SETTINGS_TRIGGER_CAPTURE: 'settings:trigger-capture',
  SETTINGS_RESET_QUOTA: 'settings:reset-quota',
  SETTINGS_LOCAL_LLM_START: 'settings:local-llm-start',
  SETTINGS_LOCAL_LLM_STOP: 'settings:local-llm-stop',

  // Main -> Settings events
  SETTINGS_SNAPSHOT_CHANGED: 'settings:snapshot-changed'
} as const;
