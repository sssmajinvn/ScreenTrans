import { globalShortcut } from 'electron';
import type { ShortcutsConfig } from '@shared/types/config';

export interface ShortcutActions {
  onSelectRegion: () => void;
  onToggleTranslation: () => void;
  onCaptureOnce: () => void;
  onToggleAppVisibility: () => void;
  onToggleHistory: () => void;
  onToggleOverlayLock: () => void;
}

export class ShortcutManager {
  private readonly actions: ShortcutActions;
  private failedBindings: string[] = [];

  constructor(actions: ShortcutActions) {
    this.actions = actions;
  }

  registerAll(config: ShortcutsConfig): string[] {
    this.unregisterAll();
    this.failedBindings = [];

    const pairs: Array<[keyof ShortcutsConfig, string, () => void]> = [
      ['selectRegion', config.selectRegion, this.actions.onSelectRegion],
      ['toggleTranslation', config.toggleTranslation, this.actions.onToggleTranslation],
      ['captureOnce', config.captureOnce, this.actions.onCaptureOnce],
      ['toggleAppVisibility', config.toggleAppVisibility, this.actions.onToggleAppVisibility],
      ['toggleHistory', config.toggleHistory, this.actions.onToggleHistory],
      ['toggleOverlayLock', config.toggleOverlayLock, this.actions.onToggleOverlayLock]
    ];

    for (const [name, accelerator, handler] of pairs) {
      const trimmed = accelerator.trim();
      if (!trimmed) continue;

      try {
        const ok = globalShortcut.register(trimmed, handler);
        if (!ok) {
          console.warn(`[ShortcutManager] Failed to register ${name} (${trimmed})`);
          this.failedBindings.push(`${name}: ${trimmed}`);
        }
      } catch (err) {
        console.error(`[ShortcutManager] Error registering ${name} (${trimmed}):`, err);
        this.failedBindings.push(`${name}: ${trimmed}`);
      }
    }

    return [...this.failedBindings];
  }

  getFailedBindings(): string[] {
    return [...this.failedBindings];
  }

  unregisterAll(): void {
    globalShortcut.unregisterAll();
  }
}
