import { BrowserWindow, screen, type WebContents } from 'electron';
import { join } from 'node:path';
import { IPC_CHANNELS } from '@shared/ipc/channels';
import type { SettingsSnapshot } from '@shared/types/config';
import type { Rect, RegionRect, SelectorDisplayInit } from '@shared/types/geometry';
import type {
  HistoryDockSide,
  OverlayRole,
  OverlayStatePayload,
  OverlayStreamChunk
} from '@shared/types/overlay';
import { computeDockedHistoryBounds } from '@shared/utils/dockLayout';

export class WindowManager {
  private overlayWin: BrowserWindow | null = null;
  private historyWin: BrowserWindow | null = null;
  private settingsWin: BrowserWindow | null = null;
  private selectorWins: BrowserWindow[] = [];
  private isQuitting = false;

  setQuitting(quitting: boolean): void {
    this.isQuitting = quitting;
  }

  createOverlayWindow(
    initialBounds: Rect,
    initialHistoryBounds?: Rect,
    historyDockSide: HistoryDockSide = 'top'
  ): BrowserWindow {
    const clampedTranslation = this.clampBoundsToNearestDisplay(initialBounds);
    if (initialHistoryBounds) {
      const display = screen.getDisplayMatching(clampedTranslation);
      const docked = computeDockedHistoryBounds(
        clampedTranslation,
        initialHistoryBounds,
        historyDockSide,
        display.workArea
      );
      this.createHistoryWindow(docked);
    }

    if (this.overlayWin && !this.overlayWin.isDestroyed()) {
      return this.overlayWin;
    }

    const win = this.createProtectedOverlayWindow(clampedTranslation, 'role=translation');
    win.once('ready-to-show', () => {
      win.setContentProtection(true);
      win.showInactive();
    });

    win.on('closed', () => {
      this.overlayWin = null;
    });

    this.overlayWin = win;
    return win;
  }

  createHistoryWindow(initialBounds: Rect): BrowserWindow {
    if (this.historyWin && !this.historyWin.isDestroyed()) {
      return this.historyWin;
    }

    const win = this.createProtectedOverlayWindow(initialBounds, 'role=history');
    win.on('closed', () => {
      this.historyWin = null;
    });

    this.historyWin = win;
    return win;
  }

  getOverlayWindow(): BrowserWindow | null {
    return this.overlayWin && !this.overlayWin.isDestroyed() ? this.overlayWin : null;
  }

  getHistoryWindow(): BrowserWindow | null {
    return this.historyWin && !this.historyWin.isDestroyed() ? this.historyWin : null;
  }

  setOverlayBounds(bounds: Rect, role: OverlayRole = 'translation'): Rect {
    const clamped = this.clampBoundsToNearestDisplay(bounds);
    const win = role === 'history' ? this.getHistoryWindow() : this.getOverlayWindow();
    if (win) {
      win.setBounds(clamped);
    }
    return clamped;
  }

  syncDockedHistoryBounds(
    translationBounds: Rect,
    historySize: { width: number; height: number },
    dockSide: HistoryDockSide
  ): Rect {
    const clampedTranslation = this.clampBoundsToNearestDisplay(translationBounds);
    const display = screen.getDisplayMatching(clampedTranslation);
    const docked = computeDockedHistoryBounds(
      clampedTranslation,
      historySize,
      dockSide,
      display.workArea
    );
    const historyWin = this.getHistoryWindow();
    if (historyWin) {
      historyWin.setBounds(docked);
    }
    return docked;
  }

  setOverlayVisible(visible: boolean, historyVisible = false): void {
    const win = this.getOverlayWindow();
    if (win) {
      if (visible) {
        win.setContentProtection(true);
        win.setAlwaysOnTop(true, 'screen-saver');
        win.showInactive();
      } else {
        win.hide();
      }
    }
    this.setHistoryVisible(visible && historyVisible);
  }

  setHistoryVisible(visible: boolean): void {
    const win = this.getHistoryWindow();
    if (!win) return;
    if (visible) {
      win.setContentProtection(true);
      win.setAlwaysOnTop(true, 'screen-saver');
      win.showInactive();
    } else {
      win.hide();
    }
  }

  setOverlayLocked(locked: boolean): void {
    const targets = [this.getOverlayWindow(), this.getHistoryWindow()];
    for (const win of targets) {
      if (!win) continue;
      if (locked) {
        win.setIgnoreMouseEvents(true, { forward: true });
        win.setFocusable(false);
      } else {
        win.setIgnoreMouseEvents(false);
        win.setFocusable(true);
      }
    }
  }

  setOverlayMouseIgnore(ignore: boolean, sender?: WebContents): void {
    const targets = sender
      ? [BrowserWindow.fromWebContents(sender)].filter((w): w is BrowserWindow => w !== null)
      : [this.getOverlayWindow(), this.getHistoryWindow()].filter(
          (w): w is BrowserWindow => w !== null
        );

    for (const win of targets) {
      if (win.isDestroyed()) continue;
      if (win !== this.getOverlayWindow() && win !== this.getHistoryWindow()) continue;
      if (ignore) {
        win.setIgnoreMouseEvents(true, { forward: true });
      } else {
        win.setIgnoreMouseEvents(false);
      }
    }
  }

  sendOverlayState(payload: OverlayStatePayload): void {
    const targets = [this.getOverlayWindow(), this.getHistoryWindow()];
    for (const win of targets) {
      if (win && !win.webContents.isLoading()) {
        win.webContents.send(IPC_CHANNELS.OVERLAY_STATE, payload);
      }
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
    if (
      this.settingsWin &&
      !this.settingsWin.isDestroyed() &&
      !this.settingsWin.webContents.isLoading()
    ) {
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
    if (this.historyWin && !this.historyWin.isDestroyed()) {
      this.historyWin.destroy();
      this.historyWin = null;
    }
    if (this.overlayWin && !this.overlayWin.isDestroyed()) {
      this.overlayWin.destroy();
      this.overlayWin = null;
    }
  }

  private createProtectedOverlayWindow(initialBounds: Rect, searchQuery: string): BrowserWindow {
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

    // Exclude overlay from Windows screen capture / OCR (WDA_EXCLUDEFROMCAPTURE)
    win.setContentProtection(true);
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.setIgnoreMouseEvents(true, { forward: true });

    this.hardenWindowNavigation(win);
    this.loadRendererEntry(win, 'overlay', searchQuery);

    return win;
  }

  private clampBoundsToNearestDisplay(bounds: Rect): Rect {
    const display = screen.getDisplayMatching({
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.max(220, Math.round(bounds.width)),
      height: Math.max(80, Math.round(bounds.height))
    });
    const workArea = display.workArea;
    const width = Math.min(Math.max(220, Math.round(bounds.width)), workArea.width);
    const height = Math.min(Math.max(80, Math.round(bounds.height)), workArea.height);
    const x = Math.max(
      workArea.x,
      Math.min(Math.round(bounds.x), workArea.x + workArea.width - width)
    );
    const y = Math.max(
      workArea.y,
      Math.min(Math.round(bounds.y), workArea.y + workArea.height - height)
    );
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

  private loadRendererEntry(
    win: BrowserWindow,
    entry: 'overlay' | 'selector' | 'settings',
    search?: string
  ): void {
    const devUrl = process.env['ELECTRON_RENDERER_URL'];
    if (devUrl) {
      const suffix = search ? `?${search}` : '';
      void win.loadURL(`${devUrl}/${entry}/index.html${suffix}`);
    } else {
      void win.loadFile(
        join(__dirname, `../renderer/${entry}/index.html`),
        search ? { search } : undefined
      );
    }
  }
}
