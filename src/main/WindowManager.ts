import { BrowserWindow, screen } from 'electron';
import { join } from 'node:path';
import { IPC_CHANNELS } from '@shared/ipc/channels';
import type { SettingsSnapshot } from '@shared/types/config';
import type { Rect, RegionRect, SelectorDisplayInit } from '@shared/types/geometry';
import type { OverlayStatePayload, OverlayStreamChunk } from '@shared/types/overlay';

export class WindowManager {
  private overlayWin: BrowserWindow | null = null;
  private settingsWin: BrowserWindow | null = null;
  private selectorWins: BrowserWindow[] = [];
  private isQuitting = false;

  setQuitting(quitting: boolean): void {
    this.isQuitting = quitting;
  }

  createOverlayWindow(initialBounds: Rect): BrowserWindow {
    if (this.overlayWin && !this.overlayWin.isDestroyed()) {
      return this.overlayWin;
    }

    const clamped = this.clampBoundsToNearestDisplay(initialBounds);

    const win = new BrowserWindow({
      x: clamped.x,
      y: clamped.y,
      width: clamped.width,
      height: clamped.height,
      transparent: true,
      frame: false,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      focusable: false,
      alwaysOnTop: true,
      show: false,
      webPreferences: {
        preload: join(__dirname, '../preload/overlay.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });

    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.setIgnoreMouseEvents(true, { forward: true });

    this.hardenWindowNavigation(win);
    this.loadRendererEntry(win, 'overlay');
    win.once('ready-to-show', () => {
      win.showInactive();
    });

    win.on('closed', () => {
      this.overlayWin = null;
    });

    this.overlayWin = win;
    return win;
  }

  getOverlayWindow(): BrowserWindow | null {
    return this.overlayWin && !this.overlayWin.isDestroyed() ? this.overlayWin : null;
  }

  setOverlayBounds(bounds: Rect): Rect {
    const clamped = this.clampBoundsToNearestDisplay(bounds);
    const win = this.getOverlayWindow();
    if (win) {
      win.setBounds(clamped);
    }
    return clamped;
  }

  setOverlayVisible(visible: boolean): void {
    const win = this.getOverlayWindow();
    if (!win) return;
    if (visible) {
      win.setAlwaysOnTop(true, 'screen-saver');
      win.showInactive();
    } else {
      win.hide();
    }
  }

  setOverlayLocked(locked: boolean): void {
    const win = this.getOverlayWindow();
    if (!win) return;
    if (locked) {
      win.setIgnoreMouseEvents(true, { forward: true });
      win.setFocusable(false);
    } else {
      win.setIgnoreMouseEvents(false);
      win.setFocusable(true);
    }
  }

  setOverlayMouseIgnore(ignore: boolean): void {
    const win = this.getOverlayWindow();
    if (!win) return;
    if (ignore) {
      win.setIgnoreMouseEvents(true, { forward: true });
    } else {
      win.setIgnoreMouseEvents(false);
    }
  }

  sendOverlayState(payload: OverlayStatePayload): void {
    const win = this.getOverlayWindow();
    if (win && !win.webContents.isLoading()) {
      win.webContents.send(IPC_CHANNELS.OVERLAY_STATE, payload);
    }
  }

  sendOverlayStreamChunk(chunk: OverlayStreamChunk): void {
    const win = this.getOverlayWindow();
    if (win && !win.webContents.isLoading()) {
      win.webContents.send(IPC_CHANNELS.OVERLAY_STREAM_CHUNK, chunk);
    }
  }

  openRegionSelectors(existingRoi: RegionRect | null): void {
    this.closeRegionSelectors();

    const displays = screen.getAllDisplays();
    for (const display of displays) {
      const win = new BrowserWindow({
        x: display.bounds.x,
        y: display.bounds.y,
        width: display.bounds.width,
        height: display.bounds.height,
        transparent: true,
        frame: false,
        resizable: false,
        movable: false,
        skipTaskbar: true,
        hasShadow: false,
        enableLargerThanScreen: true,
        alwaysOnTop: true,
        show: false,
        webPreferences: {
          preload: join(__dirname, '../preload/selector.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true
        }
      });

      win.setAlwaysOnTop(true, 'screen-saver');
      this.hardenWindowNavigation(win);
      this.loadRendererEntry(win, 'selector');

      const initPayload: SelectorDisplayInit = {
        displayId: display.id,
        scaleFactor: display.scaleFactor,
        bounds: { ...display.bounds },
        existingRoi
      };

      win.webContents.once('did-finish-load', () => {
        if (!win.isDestroyed()) {
          win.webContents.send(IPC_CHANNELS.SELECTOR_INIT_DISPLAY, initPayload);
          win.show();
          win.focus();
        }
      });

      win.on('closed', () => {
        this.selectorWins = this.selectorWins.filter((w) => w !== win);
      });

      this.selectorWins.push(win);
    }
  }

  closeRegionSelectors(): void {
    const windows = [...this.selectorWins];
    this.selectorWins = [];
    for (const win of windows) {
      if (!win.isDestroyed()) {
        win.close();
      }
    }
  }

  openSettingsWindow(): BrowserWindow {
    if (this.settingsWin && !this.settingsWin.isDestroyed()) {
      if (this.settingsWin.isMinimized()) {
        this.settingsWin.restore();
      }
      this.settingsWin.show();
      this.settingsWin.focus();
      return this.settingsWin;
    }

    const win = new BrowserWindow({
      width: 820,
      height: 680,
      minWidth: 700,
      minHeight: 560,
      title: 'GameLens Translator - Settings',
      autoHideMenuBar: true,
      backgroundColor: '#0f172a',
      show: false,
      webPreferences: {
        preload: join(__dirname, '../preload/settings.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });

    this.hardenWindowNavigation(win);
    this.loadRendererEntry(win, 'settings');
    win.once('ready-to-show', () => {
      win.show();
    });

    win.on('close', (event) => {
      if (!this.isQuitting) {
        event.preventDefault();
        win.hide();
      }
    });

    win.on('closed', () => {
      this.settingsWin = null;
    });

    this.settingsWin = win;
    return win;
  }

  sendSettingsSnapshot(snapshot: SettingsSnapshot): void {
    if (this.settingsWin && !this.settingsWin.isDestroyed() && !this.settingsWin.webContents.isLoading()) {
      this.settingsWin.webContents.send(IPC_CHANNELS.SETTINGS_SNAPSHOT_CHANGED, snapshot);
    }
  }

  closeAll(): void {
    this.setQuitting(true);
    this.closeRegionSelectors();
    if (this.settingsWin && !this.settingsWin.isDestroyed()) {
      this.settingsWin.destroy();
      this.settingsWin = null;
    }
    if (this.overlayWin && !this.overlayWin.isDestroyed()) {
      this.overlayWin.destroy();
      this.overlayWin = null;
    }
  }

  private clampBoundsToNearestDisplay(bounds: Rect): Rect {
    const display = screen.getDisplayMatching({
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.max(240, Math.round(bounds.width)),
      height: Math.max(96, Math.round(bounds.height))
    });
    const workArea = display.workArea;
    const width = Math.min(Math.max(260, Math.round(bounds.width)), workArea.width);
    const height = Math.min(Math.max(100, Math.round(bounds.height)), workArea.height);
    const x = Math.max(workArea.x, Math.min(Math.round(bounds.x), workArea.x + workArea.width - width));
    const y = Math.max(workArea.y, Math.min(Math.round(bounds.y), workArea.y + workArea.height - height));
    return { x, y, width, height };
  }

  private hardenWindowNavigation(win: BrowserWindow): void {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event, targetUrl) => {
      const devUrl = process.env['ELECTRON_RENDERER_URL'];
      if (devUrl && targetUrl.startsWith(devUrl)) {
        return;
      }
      if (targetUrl.startsWith('file://')) {
        return;
      }
      event.preventDefault();
    });
  }

  private loadRendererEntry(win: BrowserWindow, entry: 'overlay' | 'selector' | 'settings'): void {
    const devUrl = process.env['ELECTRON_RENDERER_URL'];
    if (devUrl) {
      void win.loadURL(`${devUrl}/${entry}/index.html`);
    } else {
      void win.loadFile(join(__dirname, `../renderer/${entry}/index.html`));
    }
  }
}
