import { Menu, Tray, nativeImage } from 'electron';

export interface TrayActions {
  onCaptureOnce: () => void;
  onSelectRegion: () => void;
  onToggleTranslation: () => void;
  onToggleOverlayVisibility: () => void;
  onToggleHistory: () => void;
  onToggleOverlayLock: () => void;
  onOpenSettings: () => void;
  onQuit: () => void;
  getStatusFlags: () => {
    isTranslationEnabled: boolean;
    isOverlayVisible: boolean;
    isHistoryVisible: boolean;
    isLocked: boolean;
  };
}

/**
 * Generates a crisp 16x16 BGRA icon bitmap in memory so the Tray works
 * reliably in both dev and packaged builds without missing external assets.
 */
function createTrayNativeImage(active: boolean): Electron.NativeImage {
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);

  const bgB = active ? 235 : 100;
  const bgG = active ? 160 : 100;
  const bgR = active ? 37 : 100;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const dx = x - 7.5;
      const dy = y - 7.5;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist <= 7.2) {
        const isRing = dist >= 4.4 && dist <= 6.2;
        const isCenter = dist <= 2.3;
        if (isRing || isCenter) {
          buf[idx] = 255;     // B
          buf[idx + 1] = 255; // G
          buf[idx + 2] = 255; // R
          buf[idx + 3] = 255; // A
        } else {
          buf[idx] = bgB;
          buf[idx + 1] = bgG;
          buf[idx + 2] = bgR;
          buf[idx + 3] = 245;
        }
      } else {
        buf[idx + 3] = 0;
      }
    }
  }

  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

export class TrayManager {
  private tray: Tray | null = null;
  private readonly actions: TrayActions;

  constructor(actions: TrayActions) {
    this.actions = actions;
  }

  init(): void {
    if (this.tray) return;
    this.tray = new Tray(createTrayNativeImage(true));
    this.tray.setToolTip('GameLens Translator');
    this.tray.on('double-click', () => {
      this.actions.onOpenSettings();
    });
    this.refreshMenu();
  }

  refreshMenu(): void {
    if (!this.tray) return;
    const flags = this.actions.getStatusFlags();

    this.tray.setImage(createTrayNativeImage(flags.isTranslationEnabled));
    this.tray.setToolTip(
      `GameLens Translator (${flags.isTranslationEnabled ? 'Đang bật dịch' : 'Đã tạm dừng'})`
    );

    const menu = Menu.buildFromTemplate([
      {
        label: 'Dịch ngay vùng đã chọn',
        click: () => this.actions.onCaptureOnce()
      },
      {
        label: 'Chọn vùng cần dịch (ROI)',
        click: () => this.actions.onSelectRegion()
      },
      { type: 'separator' },
      {
        label: 'Bật việc dịch',
        type: 'checkbox',
        checked: flags.isTranslationEnabled,
        click: () => this.actions.onToggleTranslation()
      },
      {
        label: 'Hiện khung Overlay',
        type: 'checkbox',
        checked: flags.isOverlayVisible,
        click: () => this.actions.onToggleOverlayVisibility()
      },
      {
        label: 'Hiện lịch sử dịch phía trên',
        type: 'checkbox',
        checked: flags.isHistoryVisible,
        click: () => this.actions.onToggleHistory()
      },
      {
        label: 'Khóa vị trí khung (Click-through)',
        type: 'checkbox',
        checked: flags.isLocked,
        click: () => this.actions.onToggleOverlayLock()
      },
      { type: 'separator' },
      {
        label: 'Cài đặt (Settings)',
        click: () => this.actions.onOpenSettings()
      },
      {
        label: 'Thoát GameLens',
        click: () => this.actions.onQuit()
      }
    ]);

    this.tray.setContextMenu(menu);
  }

  dispose(): void {
    this.tray?.destroy();
    this.tray = null;
  }
}
