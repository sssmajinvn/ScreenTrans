import { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  Crop,
  KeyRound,
  Keyboard,
  Palette,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
  Trash2
} from 'lucide-react';
import {
  DEFAULT_APP_CONFIG,
  DEFAULT_LOCAL_GAME_SYSTEM_PROMPT,
  type AppConfigUpdate,
  type LocalLlmConfig,
  type ProviderTestResult,
  type SettingsSnapshot,
  type ShortcutsConfig
} from '@shared/types/config';
import type { ProviderId, RoutingMode } from '@shared/types/translation';

const COLOR_PRESETS = ['#FFFFFF', '#FDE047', '#67E8F9', '#86EFAC', '#FDBA74'];

const SHORTCUT_LABELS: Array<{ key: keyof ShortcutsConfig; label: string }> = [
  { key: 'selectRegion', label: 'Chọn vùng cần dịch (ROI)' },
  { key: 'toggleTranslation', label: 'Bật / Tắt việc dịch' },
  { key: 'captureOnce', label: 'Dịch ngay 1 lần (Manual)' },
  { key: 'toggleAppVisibility', label: 'Hiện / Ẩn khung Overlay' },
  { key: 'toggleHistory', label: 'Hiện / Ẩn lịch sử dịch phía trên' },
  { key: 'toggleOverlayLock', label: 'Khóa / Mở khóa vị trí khung' }
];

export function SettingsApp() {
  const [snapshot, setSnapshot] = useState<SettingsSnapshot | null>(null);
  const [azureKeyInput, setAzureKeyInput] = useState('');
  const [testResult, setTestResult] = useState<ProviderTestResult | null>(null);
  const [testingProvider, setTestingProvider] = useState<ProviderId | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [shortcutDraft, setShortcutDraft] = useState<ShortcutsConfig | null>(null);
  const [localLlmDraft, setLocalLlmDraft] = useState<LocalLlmConfig | null>(null);
  const [llmBusy, setLlmBusy] = useState(false);

  useEffect(() => {
    let mounted = true;
    void window.settingsApi.getSnapshot().then((data) => {
      if (!mounted) return;
      setSnapshot(data);
      setShortcutDraft(data.config.shortcuts);
      setLocalLlmDraft(data.config.localLlm);
    });
    const unsubscribe = window.settingsApi.onSnapshotChange((next) => {
      setSnapshot(next);
      setShortcutDraft(next.config.shortcuts);
      setLocalLlmDraft(next.config.localLlm);
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const flashNotice = (msg: string): void => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 3000);
  };

  const applyConfig = async (patch: AppConfigUpdate): Promise<void> => {
    const next = await window.settingsApi.updateConfig(patch);
    setSnapshot(next);
    setShortcutDraft(next.config.shortcuts);
    setLocalLlmDraft(next.config.localLlm);
  };

  const handleSaveAzureKey = async (): Promise<void> => {
    const next = await window.settingsApi.saveAzureKey(azureKeyInput);
    setSnapshot(next);
    setAzureKeyInput('');
    flashNotice('Đã lưu Azure API Key an toàn (Windows DPAPI).');
  };

  const handleClearAzureKey = async (): Promise<void> => {
    const next = await window.settingsApi.saveAzureKey('');
    setSnapshot(next);
    flashNotice('Đã xóa Azure API Key.');
  };

  const handleTestProvider = async (provider: ProviderId): Promise<void> => {
    setTestingProvider(provider);
    try {
      const result = await window.settingsApi.testProvider(provider);
      setTestResult(result);
    } finally {
      setTestingProvider(null);
    }
  };

  if (!snapshot || !shortcutDraft || !localLlmDraft) {
    return (
      <div className="h-full flex items-center justify-center text-slate-300 text-sm">
        Đang tải cấu hình...
      </div>
    );
  }

  const {
    config,
    hasAzureKey,
    quota,
    installedOcrLanguages,
    providerHealth,
    localLlmState,
    failedShortcuts
  } = snapshot;
  const quotaPct = Math.min(100, (quota.azureCharsUsed / quota.azureMonthlyLimit) * 100);

  return (
    <div className="min-h-full bg-slate-900 text-slate-100 p-6 space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-white">
            GameLens Translator
          </h1>
          <p className="text-xs text-slate-400">
            Dịch lời thoại game độ trễ thấp · Windows Native OCR + Dual API
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void window.settingsApi.openRegionSelector()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
          >
            <Crop className="w-3.5 h-3.5" />
            Chọn vùng ROI
          </button>
          <button
            type="button"
            onClick={() => void window.settingsApi.triggerCapture()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            Dịch thử ngay
          </button>
          <button
            type="button"
            onClick={async () => {
              await window.settingsApi.clearCache();
              flashNotice('Đã xóa cache dịch cục bộ.');
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Xóa Cache
          </button>
        </div>
      </header>

      {notice && (
        <div className="rounded-lg bg-emerald-500/15 border border-emerald-500/40 px-3.5 py-2 text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {notice}
        </div>
      )}

      {/* Language & Pipeline */}
      <section className="rounded-xl bg-slate-800/60 border border-slate-700/70 p-4 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Activity className="w-4 h-4 text-sky-400" />
            Ngôn ngữ &amp; Điều phối dịch
          </h2>
          <span className="text-[11px] text-slate-400">
            {config.roi
              ? `ROI: ${config.roi.pixelBounds.width}×${config.roi.pixelBounds.height}px (${Math.round(config.roi.scaleFactor * 100)}% DPI)`
              : 'Chưa chọn vùng ROI'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <label className="space-y-1 text-xs">
            <span className="text-slate-300 block">Windows OCR Language</span>
            <select
              value={config.ocrLanguage}
              onChange={(e) => void applyConfig({ ocrLanguage: e.target.value })}
              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-slate-100"
            >
              {installedOcrLanguages.length > 0 ? (
                installedOcrLanguages.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))
              ) : (
                <option value={config.ocrLanguage}>{config.ocrLanguage}</option>
              )}
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="text-slate-300 block">Ngôn ngữ nguồn</span>
            <select
              value={config.sourceLang}
              onChange={(e) => void applyConfig({ sourceLang: e.target.value })}
              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-slate-100"
            >
              <option value="en">English (en)</option>
              <option value="ja">Japanese (ja)</option>
              <option value="zh-Hans">Chinese Simplified (zh-Hans)</option>
              <option value="zh-Hant">Chinese Traditional (zh-Hant)</option>
              <option value="ko">Korean (ko)</option>
              <option value="auto">Auto Detect</option>
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="text-slate-300 block">Ngôn ngữ đích</span>
            <select
              value={config.targetLang}
              onChange={(e) => void applyConfig({ targetLang: e.target.value })}
              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-slate-100"
            >
              <option value="vi">Tiếng Việt (vi)</option>
              <option value="en">English (en)</option>
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="text-slate-300 block">Chế độ luân phiên API</span>
            <select
              value={config.routingMode}
              onChange={(e) =>
                void applyConfig({ routingMode: e.target.value as RoutingMode })
              }
              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-slate-100"
            >
              <option value="local-only">Chỉ Local LLM (Hy-MT2-1.8B)</option>
              <option value="local-with-cloud-fallback">Ưu tiên Local LLM → Dự phòng Cloud</option>
              <option value="round-robin">Round-Robin (Google ↔ Azure)</option>
              <option value="google-only">Chỉ Google (Miễn phí)</option>
              <option value="azure-only">Chỉ Azure F0</option>
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-6 pt-1 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={config.autoWatchEnabled}
              onChange={(e) => void applyConfig({ autoWatchEnabled: e.target.checked })}
              className="accent-sky-500"
            />
            <span>Auto-Watch tự động quét vùng ROI</span>
          </label>

          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={config.stripOverlappingLinesOnAutoWatch}
              onChange={(e) =>
                void applyConfig({ stripOverlappingLinesOnAutoWatch: e.target.checked })
              }
              className="accent-sky-500"
            />
            <span>Cắt bỏ dòng cũ bị chồng chéo khi Auto-Watch</span>
          </label>

          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={config.clearOverlayOnEmpty}
              onChange={(e) =>
                void applyConfig({ clearOverlayOnEmpty: e.target.checked })
              }
              className="accent-sky-500"
            />
            <span>Để trống khung khi vùng thoại trống</span>
          </label>

          <label className="inline-flex items-center gap-2">
            <span className="text-slate-300">Cache so sánh gần đây:</span>
            <input
              type="range"
              min={3}
              max={50}
              step={1}
              value={config.recentOverlapWindowSize}
              onChange={(e) =>
                void applyConfig({ recentOverlapWindowSize: Number(e.target.value) })
              }
              className="accent-sky-500"
            />
            <span className="font-mono w-14">{config.recentOverlapWindowSize} câu</span>
          </label>

          <label className="inline-flex items-center gap-2">
            <span className="text-slate-300">Chu kỳ quét:</span>
            <input
              type="range"
              min={400}
              max={2000}
              step={100}
              value={config.autoWatchIntervalMs}
              onChange={(e) =>
                void applyConfig({ autoWatchIntervalMs: Number(e.target.value) })
              }
              className="accent-sky-500"
            />
            <span className="font-mono w-14">{config.autoWatchIntervalMs}ms</span>
          </label>

          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={config.persistCache}
              onChange={(e) => void applyConfig({ persistCache: e.target.checked })}
              className="accent-sky-500"
            />
            <span>Lưu Cache ra ổ đĩa</span>
          </label>
        </div>
      </section>

      {/* Local LLM (Hy-MT2-1.8B + Prompt Caching + Token Streaming) */}
      <section className="rounded-xl bg-slate-800/60 border border-slate-700/70 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Cpu className="w-4 h-4 text-sky-400" />
            Dịch Local LLM (Hy-MT2-1.8B · Streaming + KV-Cache)
          </h2>
          <div className="flex items-center gap-2 text-[11px]">
            <span
              className={`px-2 py-0.5 rounded-full font-medium ${
                localLlmState.status === 'ready'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : localLlmState.status === 'starting'
                    ? 'bg-sky-500/20 text-sky-300 animate-pulse'
                    : localLlmState.status === 'error'
                      ? 'bg-red-500/20 text-red-300'
                      : 'bg-slate-700 text-slate-300'
              }`}
            >
              {localLlmState.status === 'ready'
                ? `READY :${localLlmState.port}`
                : localLlmState.status.toUpperCase()}
            </span>
            {localLlmState.lastTtftMs !== undefined && (
              <span className="font-mono text-slate-300">
                TTFT: {localLlmState.lastTtftMs}ms
              </span>
            )}
            {localLlmState.lastCacheHitTokens !== undefined && (
              <span className="font-mono text-sky-300">
                KV Cache: {localLlmState.lastCacheHitTokens} tok
              </span>
            )}
          </div>
        </div>

        {localLlmState.lastError && (
          <div className="rounded-lg bg-red-500/15 border border-red-500/40 px-3 py-2 text-xs text-red-200">
            {localLlmState.lastError}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-slate-300 block">Đường dẫn llama-server.exe</span>
            <input
              type="text"
              value={localLlmDraft.serverBinaryPath}
              onChange={(e) =>
                setLocalLlmDraft({ ...localLlmDraft, serverBinaryPath: e.target.value })
              }
              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 font-mono text-[11px] text-slate-100"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-300 block">Đường dẫn file Model (.gguf)</span>
            <input
              type="text"
              value={localLlmDraft.modelPath}
              onChange={(e) =>
                setLocalLlmDraft({ ...localLlmDraft, modelPath: e.target.value })
              }
              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 font-mono text-[11px] text-slate-100"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-slate-300 block">Port (127.0.0.1)</span>
            <input
              type="number"
              value={localLlmDraft.port}
              onChange={(e) =>
                setLocalLlmDraft({ ...localLlmDraft, port: Number(e.target.value) })
              }
              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 font-mono text-slate-100"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-300 block">GPU Layers (-ngl)</span>
            <input
              type="number"
              min={0}
              max={200}
              value={localLlmDraft.gpuLayers}
              onChange={(e) =>
                setLocalLlmDraft({ ...localLlmDraft, gpuLayers: Number(e.target.value) })
              }
              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 font-mono text-slate-100"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-300 block">Context Size</span>
            <select
              value={localLlmDraft.contextSize}
              onChange={(e) =>
                setLocalLlmDraft({ ...localLlmDraft, contextSize: Number(e.target.value) })
              }
              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-slate-100"
            >
              <option value={1024}>1024 (Siêu nhẹ)</option>
              <option value={2048}>2048 (Khuyên dùng)</option>
              <option value={4096}>4096</option>
            </select>
          </label>

          <div className="flex flex-col justify-end gap-1.5">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={localLlmDraft.enableStreaming}
                onChange={(e) =>
                  setLocalLlmDraft({ ...localLlmDraft, enableStreaming: e.target.checked })
                }
                className="accent-sky-500"
              />
              <span>Stream token</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={localLlmDraft.promptCaching}
                onChange={(e) =>
                  setLocalLlmDraft({ ...localLlmDraft, promptCaching: e.target.checked })
                }
                className="accent-sky-500"
              />
              <span>Prompt Caching (KV)</span>
            </label>
          </div>
        </div>

        <div className="space-y-1.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-300">
              System Prompt cố định (giữ bất biến để đạt 100% KV-Cache prefix hit)
            </span>
            <button
              type="button"
              onClick={() =>
                setLocalLlmDraft({
                  ...localLlmDraft,
                  systemPrompt: DEFAULT_LOCAL_GAME_SYSTEM_PROMPT
                })
              }
              className="text-sky-400 hover:text-sky-300 cursor-pointer"
            >
              Khôi phục mặc định
            </button>
          </div>
          <textarea
            rows={3}
            value={localLlmDraft.systemPrompt}
            onChange={(e) =>
              setLocalLlmDraft({ ...localLlmDraft, systemPrompt: e.target.value })
            }
            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-slate-100 leading-relaxed"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            disabled={llmBusy}
            onClick={async () => {
              setLlmBusy(true);
              try {
                await applyConfig({ localLlm: localLlmDraft });
                flashNotice('Đã áp dụng cấu hình Local LLM.');
              } finally {
                setLlmBusy(false);
              }
            }}
            className="rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 px-3 py-1.5 font-medium text-white cursor-pointer"
          >
            Lưu cấu hình Local LLM
          </button>

          {localLlmState.status !== 'ready' ? (
            <button
              type="button"
              disabled={llmBusy || localLlmState.status === 'starting'}
              onClick={async () => {
                setLlmBusy(true);
                try {
                  await applyConfig({ localLlm: { ...localLlmDraft, enabled: true } });
                  const next = await window.settingsApi.startLocalLlm();
                  setSnapshot(next);
                  flashNotice('Local LLM đã sẵn sàng.');
                } finally {
                  setLlmBusy(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 px-3 py-1.5 font-medium text-white cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Khởi động Model
            </button>
          ) : (
            <button
              type="button"
              disabled={llmBusy}
              onClick={async () => {
                setLlmBusy(true);
                try {
                  const next = await window.settingsApi.stopLocalLlm();
                  setSnapshot(next);
                  flashNotice('Đã dừng Local LLM server.');
                } finally {
                  setLlmBusy(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 disabled:opacity-40 px-3 py-1.5 font-medium text-white cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" />
              Tắt Model
            </button>
          )}
        </div>
      </section>

      {/* Overlay Appearance (Black translucent + text color + font size) */}
      <section className="rounded-xl bg-slate-800/60 border border-slate-700/70 p-4 space-y-4">
        <h2 className="text-sm font-semibold text-white flex items-center gap-2">
          <Palette className="w-4 h-4 text-sky-400" />
          Giao diện khung nội dung dịch (Nền đen mờ)
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="space-y-2">
            <span className="text-slate-300 block">Màu chữ hiển thị</span>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={config.overlayStyle.textColor}
                onChange={(e) =>
                  void applyConfig({ overlayStyle: { textColor: e.target.value } })
                }
                className="w-8 h-8 rounded cursor-pointer bg-transparent border-0"
              />
              <div className="flex gap-1.5">
                {COLOR_PRESETS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => void applyConfig({ overlayStyle: { textColor: hex } })}
                    style={{ backgroundColor: hex }}
                    className={`w-5 h-5 rounded-full border cursor-pointer ${
                      config.overlayStyle.textColor.toUpperCase() === hex
                        ? 'border-sky-400 ring-2 ring-sky-400/40'
                        : 'border-white/30'
                    }`}
                    title={hex}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex justify-between">
              <span className="text-slate-300">Cỡ chữ</span>
              <span className="font-mono text-sky-300">{config.overlayStyle.fontSize}px</span>
            </div>
            <input
              type="range"
              min={12}
              max={36}
              step={1}
              value={config.overlayStyle.fontSize}
              onChange={(e) =>
                void applyConfig({ overlayStyle: { fontSize: Number(e.target.value) } })
              }
              className="w-full accent-sky-500"
            />
          </div>

          <div className="space-y-2">
            <div className="flex justify-between">
              <span className="text-slate-300">Độ mờ nền đen</span>
              <span className="font-mono text-sky-300">
                {Math.round(config.overlayStyle.bgOpacity * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.15}
              max={0.95}
              step={0.05}
              value={config.overlayStyle.bgOpacity}
              onChange={(e) =>
                void applyConfig({ overlayStyle: { bgOpacity: Number(e.target.value) } })
              }
              className="w-full accent-sky-500"
            />
          </div>
        </div>

        {/* Independent Zoom Controls for Translation & History Overlays */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs items-end">
          <div className="space-y-2">
            <div className="flex justify-between">
              <span className="text-slate-300">Thu phóng Overlay Dịch</span>
              <span className="font-mono text-sky-300">
                {Math.round(config.overlayStyle.translationZoom * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.6}
              max={2.0}
              step={0.1}
              value={config.overlayStyle.translationZoom}
              onChange={(e) =>
                void applyConfig({
                  overlayStyle: { translationZoom: Number(e.target.value) }
                })
              }
              className="w-full accent-sky-500"
            />
          </div>

          <div className="space-y-2">
            <div className="flex justify-between">
              <span className="text-slate-300">Thu phóng Overlay Lịch sử</span>
              <span className="font-mono text-sky-300">
                {Math.round(config.overlayStyle.historyZoom * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.6}
              max={2.0}
              step={0.1}
              value={config.overlayStyle.historyZoom}
              onChange={(e) =>
                void applyConfig({
                  overlayStyle: { historyZoom: Number(e.target.value) }
                })
              }
              className="w-full accent-sky-500"
            />
          </div>

          <div>
            <button
              type="button"
              onClick={async () => {
                await applyConfig({
                  overlayStyle: {
                    bounds: DEFAULT_APP_CONFIG.overlayStyle.bounds,
                    historyBounds: DEFAULT_APP_CONFIG.overlayStyle.historyBounds,
                    historyDockSide: DEFAULT_APP_CONFIG.overlayStyle.historyDockSide,
                    translationZoom: 1,
                    historyZoom: 1
                  }
                });
                flashNotice('Đã đặt lại vị trí và tỷ lệ thu phóng mặc định cho cả 2 khung.');
              }}
              className="w-full rounded-lg bg-slate-700 hover:bg-slate-600 px-3 py-1.5 font-medium text-white cursor-pointer"
            >
              Đặt lại vị trí &amp; thu phóng mặc định
            </button>
          </div>
        </div>

        {/* Live Preview on simulated game background */}
        <div className="rounded-lg p-3 bg-gradient-to-r from-indigo-950 via-slate-800 to-emerald-950 border border-slate-700">
          <div
            style={{
              backgroundColor: `rgba(0, 0, 0, ${config.overlayStyle.bgOpacity})`,
              color: config.overlayStyle.textColor,
              fontSize: `${config.overlayStyle.fontSize}px`,
              textShadow: '0 1px 3px rgba(0, 0, 0, 0.95)'
            }}
            className="rounded-lg px-4 py-2.5 border border-white/15"
          >
            Xem trước: "Hãy chuẩn bị, trận chiến sắp bắt đầu!"
          </div>
        </div>
      </section>

      {/* Azure Key & Monthly Quota */}
      <section className="rounded-xl bg-slate-800/60 border border-slate-700/70 p-4 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-sky-400" />
            Microsoft Azure Translator (Free F0) &amp; Quota
          </h2>
          <span
            className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full ${
              hasAzureKey
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-slate-700 text-slate-300'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {hasAzureKey ? 'Đã lưu key (DPAPI)' : 'Chưa cấu hình Azure Key'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <label className="md:col-span-2 space-y-1">
            <span className="text-slate-300 block">
              Azure Subscription Key (để trống và bấm Lưu để giữ key cũ)
            </span>
            <div className="flex gap-2">
              <input
                type="password"
                value={azureKeyInput}
                onChange={(e) => setAzureKeyInput(e.target.value)}
                placeholder={hasAzureKey ? '••••••••••••••••••••••••' : 'Nhập Azure Key...'}
                className="flex-1 rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-slate-100"
              />
              <button
                type="button"
                onClick={() => void handleSaveAzureKey()}
                disabled={!azureKeyInput.trim()}
                className="rounded-lg bg-sky-600 disabled:opacity-40 hover:bg-sky-500 px-3 py-1.5 font-medium text-white cursor-pointer"
              >
                Lưu Key
              </button>
              {hasAzureKey && (
                <button
                  type="button"
                  onClick={() => void handleClearAzureKey()}
                  className="rounded-lg bg-red-600/80 hover:bg-red-500 px-3 py-1.5 font-medium text-white cursor-pointer"
                >
                  Xóa
                </button>
              )}
            </div>
          </label>

          <label className="space-y-1">
            <span className="text-slate-300 block">Azure Region</span>
            <input
              type="text"
              value={config.azureRegion}
              onChange={(e) => void applyConfig({ azureRegion: e.target.value })}
              placeholder="eastasia"
              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-slate-100"
            />
          </label>
        </div>

        {/* Monthly Quota Bar */}
        <div className="space-y-1.5 text-xs">
          <div className="flex justify-between text-slate-300">
            <span>Quota Azure tháng {quota.monthKey}</span>
            <span className="font-mono">
              {quota.azureCharsUsed.toLocaleString()} / {quota.azureMonthlyLimit.toLocaleString()} ký tự ({quotaPct.toFixed(1)}%)
            </span>
          </div>
          <div className="h-2 rounded-full bg-slate-900 overflow-hidden">
            <div
              style={{ width: `${quotaPct}%` }}
              className={`h-full transition-all ${
                quotaPct >= 90 ? 'bg-red-500' : quotaPct >= 75 ? 'bg-amber-400' : 'bg-sky-500'
              }`}
            />
          </div>
          <div className="flex flex-wrap gap-4 text-[11px] text-slate-400 pt-1">
            <span>Local LLM requests: {quota.localRequestsCount}</span>
            <span>Google requests: {quota.googleRequestsCount}</span>
            <span>Azure requests: {quota.azureRequestsCount}</span>
            <span>Cache hits: {quota.cacheHitsCount}</span>
          </div>
        </div>

        {/* Provider Health & Test */}
        <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
          {providerHealth.map((p) => (
            <div
              key={p.id}
              className="flex items-center gap-2 rounded-lg bg-slate-900/80 border border-slate-700 px-3 py-1.5"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  p.available ? 'bg-emerald-400' : p.configured ? 'bg-amber-400' : 'bg-slate-500'
                }`}
              />
              <span className="uppercase font-semibold">{p.id}</span>
              <button
                type="button"
                disabled={testingProvider !== null || !p.configured}
                onClick={() => void handleTestProvider(p.id)}
                className="ml-1 inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 disabled:opacity-40 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${testingProvider === p.id ? 'animate-spin' : ''}`} />
                Test
              </button>
            </div>
          ))}
          {testResult && (
            <span
              className={`text-xs ${testResult.ok ? 'text-emerald-300' : 'text-red-300'}`}
            >
              [{testResult.provider.toUpperCase()}] {testResult.ok ? `OK (${testResult.latencyMs}ms): "${testResult.sampleOutput}"` : testResult.error}
            </span>
          )}
        </div>
      </section>

      {/* Global Shortcuts */}
      <section className="rounded-xl bg-slate-800/60 border border-slate-700/70 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-sky-400" />
            Phím tắt toàn cục
          </h2>
          <button
            type="button"
            onClick={async () => {
              await applyConfig({ shortcuts: shortcutDraft });
              flashNotice('Đã cập nhật phím tắt toàn cục.');
            }}
            className="rounded-lg bg-sky-600 hover:bg-sky-500 px-3 py-1 text-xs font-medium text-white cursor-pointer"
          >
            Áp dụng phím tắt
          </button>
        </div>

        {failedShortcuts.length > 0 && (
          <div className="rounded-lg bg-amber-500/15 border border-amber-500/40 px-3 py-2 text-xs text-amber-200">
            Phím tắt bị trùng với ứng dụng khác trên Windows (không đăng ký được):{' '}
            <span className="font-mono font-semibold">{failedShortcuts.join(', ')}</span>. Hãy đổi sang tổ hợp khác.
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {SHORTCUT_LABELS.map(({ key, label }) => (
            <label key={key} className="flex items-center justify-between gap-2 bg-slate-900/70 rounded-lg px-3 py-2 border border-slate-700/60">
              <span className="text-slate-300">{label}</span>
              <input
                type="text"
                value={shortcutDraft[key]}
                onChange={(e) =>
                  setShortcutDraft({ ...shortcutDraft, [key]: e.target.value })
                }
                className="w-28 rounded bg-slate-950 border border-slate-700 px-2 py-1 text-center font-mono text-sky-300"
              />
            </label>
          ))}
        </div>
      </section>
    </div>
  );
}
