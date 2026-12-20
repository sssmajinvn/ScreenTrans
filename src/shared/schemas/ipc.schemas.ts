import { z } from 'zod';

export const RectSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().min(1),
  height: z.number().finite().min(1)
});

export const RegionRectSchema = z.object({
  displayId: z.number().int(),
  scaleFactor: z.number().positive(),
  dipBounds: RectSchema,
  pixelBounds: RectSchema
});

export const SelectorCommitPayloadSchema = z.object({
  displayId: z.number().int(),
  dipBounds: RectSchema.refine((r) => r.width >= 8 && r.height >= 8, {
    message: 'Region must be at least 8x8 pixels'
  })
});

export const OverlayRoleSchema = z.enum(['translation', 'history']);
export const HistoryDockSideSchema = z.enum(['top', 'bottom', 'left', 'right']);

export const OverlaySaveBoundsSchema = z.object({
  role: OverlayRoleSchema,
  bounds: RectSchema
});

export const OverlaySaveZoomSchema = z.object({
  role: OverlayRoleSchema,
  zoom: z.number().min(0.6).max(2.0)
});

export const OverlayStylePartialSchema = z.object({
  bounds: RectSchema.optional(),
  historyBounds: RectSchema.optional(),
  historyDockSide: HistoryDockSideSchema.optional(),
  translationZoom: z.number().min(0.6).max(2.0).optional(),
  historyZoom: z.number().min(0.6).max(2.0).optional(),
  fontSize: z.number().int().min(12).max(48).optional(),
  textColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  bgOpacity: z.number().min(0.1).max(0.95).optional()
});

export const ShortcutsPartialSchema = z.object({
  selectRegion: z.string().min(1).max(40).optional(),
  toggleTranslation: z.string().min(1).max(40).optional(),
  captureOnce: z.string().min(1).max(40).optional(),
  toggleAppVisibility: z.string().min(1).max(40).optional(),
  toggleHistory: z.string().min(1).max(40).optional(),
  toggleOverlayLock: z.string().min(1).max(40).optional()
});

export const LocalLlmConfigSchema = z.object({
  enabled: z.boolean(),
  serverBinaryPath: z.string().min(1).max(512),
  modelPath: z.string().min(1).max(512),
  port: z.number().int().min(1024).max(65535),
  gpuLayers: z.number().int().min(0).max(200),
  contextSize: z.number().int().min(512).max(8192),
  enableStreaming: z.boolean(),
  promptCaching: z.boolean(),
  systemPrompt: z.string().min(1).max(2000)
});

export const LocalLlmPartialSchema = LocalLlmConfigSchema.partial();

const RoutingModeSchema = z.enum([
  'round-robin',
  'google-only',
  'azure-only',
  'local-only',
  'local-with-cloud-fallback'
]);

export const AppConfigUpdateSchema = z.object({
  ocrLanguage: z.string().min(2).max(20).optional(),
  sourceLang: z.string().min(2).max(20).optional(),
  targetLang: z.string().min(2).max(20).optional(),
  routingMode: RoutingModeSchema.optional(),
  autoWatchEnabled: z.boolean().optional(),
  autoWatchIntervalMs: z.number().int().min(300).max(5000).optional(),
  stripOverlappingLinesOnAutoWatch: z.boolean().optional(),
  recentOverlapWindowSize: z.number().int().min(3).max(50).optional(),
  clearOverlayOnEmpty: z.boolean().optional(),
  persistCache: z.boolean().optional(),
  maxHistoryItems: z.number().int().min(10).max(300).optional(),
  azureRegion: z.string().trim().max(40).optional(),
  localLlm: LocalLlmPartialSchema.optional(),
  shortcuts: ShortcutsPartialSchema.optional(),
  overlayStyle: OverlayStylePartialSchema.optional()
});

export const AppConfigPersistedSchema = z.object({
  roi: RegionRectSchema.nullable(),
  ocrLanguage: z.string().min(2).max(20),
  sourceLang: z.string().min(2).max(20),
  targetLang: z.string().min(2).max(20),
  routingMode: RoutingModeSchema,
  autoWatchEnabled: z.boolean(),
  autoWatchIntervalMs: z.number().int().min(300).max(5000),
  stripOverlappingLinesOnAutoWatch: z.boolean().default(true),
  recentOverlapWindowSize: z.number().int().min(3).max(50).default(12),
  clearOverlayOnEmpty: z.boolean().default(true),
  persistCache: z.boolean(),
  maxHistoryItems: z.number().int().min(10).max(300),
  azureRegion: z.string().max(40),
  localLlm: LocalLlmConfigSchema,
  shortcuts: z.object({
    selectRegion: z.string().min(1),
    toggleTranslation: z.string().min(1),
    captureOnce: z.string().min(1),
    toggleAppVisibility: z.string().min(1),
    toggleHistory: z.string().min(1),
    toggleOverlayLock: z.string().min(1)
  }),
  overlayStyle: z.object({
    bounds: RectSchema,
    historyBounds: RectSchema,
    historyDockSide: HistoryDockSideSchema.default('top'),
    translationZoom: z.number().min(0.6).max(2.0).default(1),
    historyZoom: z.number().min(0.6).max(2.0).default(1),
    fontSize: z.number().int().min(12).max(48),
    textColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    bgOpacity: z.number().min(0.1).max(0.95)
  })
});

export const SaveAzureKeySchema = z.string().max(256);
export const ProviderIdSchema = z.enum(['google', 'azure', 'local-llm']);
export const MouseIgnoreSchema = z.boolean();
