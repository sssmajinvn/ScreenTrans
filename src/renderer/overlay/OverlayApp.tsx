import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type WheelEvent as ReactWheelEvent
} from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  History,
  Lock,
  Move,
  Pause,
  Play,
  Trash2,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import type { HistoryDockSide, OverlayRole, OverlayStatePayload } from '@shared/types/overlay';

type DragMode = 'move' | 'resize' | null;

function clampZoom(value: number): number {
  return Math.round(Math.max(0.6, Math.min(2.0, value)) * 100) / 100;
}

export function OverlayApp() {
  const role: OverlayRole = useMemo(() => {
    const param = new URLSearchParams(window.location.search).get('role');
    return param === 'history' ? 'history' : 'translation';
  }, []);

  const [state, setState] = useState<OverlayStatePayload | null>(null);
  const [isUserScrolledUp, setIsUserScrolledUp] = useState(false);

  const historyScrollRef = useRef<HTMLDivElement | null>(null);
  const dragModeRef = useRef<DragMode>(null);
  const dragStartRef = useRef({
    pointerX: 0,
    pointerY: 0,
    winX: 0,
    winY: 0,
    winW: 0,
    winH: 0,
    transX: 0,
    transY: 0,
    transW: 0,
    transH: 0
  });

  useEffect(() => {
    let mounted = true;
    void window.overlayApi.getInitialState().then((initial) => {
      if (mounted) {
        setState(initial);
      }
    });
    const unsubscribeState = window.overlayApi.onStateChange((next) => {
      setState(next);
    });
    const unsubscribeStream =
      role === 'translation'
        ? window.overlayApi.onStreamChunk((chunk) => {
            setState((prev) => {
              if (!prev || prev.runId !== chunk.runId || !prev.currentEntry) {
                return prev;
              }
              if (prev.currentEntry.id !== chunk.entryId) {
                return prev;
              }
              return {
                ...prev,
                currentEntry: {
                  ...prev.currentEntry,
                  translatedText: chunk.fullTextSoFar,
                  latencyMs: chunk.latencyMs,
                  isStreaming: !chunk.done
                }
              };
            });
          })
        : () => undefined;

    return () => {
      mounted = false;
      unsubscribeState();
      unsubscribeStream();
    };
  }, [role]);

  useEffect(() => {
    if (role !== 'history') return;
    const el = historyScrollRef.current;
    if (!el || !state?.isHistoryVisible || isUserScrolledUp) {
      return;
    }
    el.scrollTop = el.scrollHeight;
  }, [role, state?.historyEntries.length, state?.isHistoryVisible, isUserScrolledUp]);

  useEffect(() => {
    if (role === 'history' && state?.isHistoryVisible) {
      setIsUserScrolledUp(false);
    }
  }, [role, state?.isHistoryVisible]);

  const handleHistoryScroll = (): void => {
    const el = historyScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setIsUserScrolledUp(distanceFromBottom > 18);
  };

  const beginDrag = (mode: Exclude<DragMode, null>, e: ReactPointerEvent): void => {
    if (!state || state.isLocked) return;
    e.preventDefault();
    e.stopPropagation();
    dragModeRef.current = mode;
    dragStartRef.current = {
      pointerX: e.screenX,
      pointerY: e.screenY,
      winX: window.screenX,
      winY: window.screenY,
      winW: window.outerWidth,
      winH: window.outerHeight,
      transX: state.style.bounds.x,
      transY: state.style.bounds.y,
      transW: state.style.bounds.width,
      transH: state.style.bounds.height
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handleDragMove = (e: ReactPointerEvent): void => {
    if (!dragModeRef.current || !state || state.isLocked) return;
    const dx = e.screenX - dragStartRef.current.pointerX;
    const dy = e.screenY - dragStartRef.current.pointerY;

    if (dragModeRef.current === 'move') {
      if (role === 'history') {
        void window.overlayApi.saveBounds('translation', {
          x: dragStartRef.current.transX + dx,
          y: dragStartRef.current.transY + dy,
          width: dragStartRef.current.transW,
          height: dragStartRef.current.transH
        });
      } else {
        void window.overlayApi.saveBounds('translation', {
          x: dragStartRef.current.winX + dx,
          y: dragStartRef.current.winY + dy,
          width: dragStartRef.current.winW,
          height: dragStartRef.current.winH
        });
      }
    } else if (dragModeRef.current === 'resize') {
      void window.overlayApi.saveBounds(role, {
        x: dragStartRef.current.winX,
        y: dragStartRef.current.winY,
        width: Math.max(240, dragStartRef.current.winW + dx),
        height: Math.max(96, dragStartRef.current.winH + dy)
      });
    }
  };

  const endDrag = (e: ReactPointerEvent): void => {
    if (!dragModeRef.current) return;
    dragModeRef.current = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture already released by OS
    }
  };

  if (!state) {
    return null;
  }

  const {
    status,
    isTranslationEnabled,
    isLocked,
    hasRegion,
    autoWatchEnabled,
    currentEntry,
    historyEntries,
    style,
    errorMessage
  } = state;

  const activeZoom = role === 'history' ? style.historyZoom : style.translationZoom;
  const blackTranslucentBg = `rgba(0, 0, 0, ${style.bgOpacity})`;

  const adjustZoom = (delta: number): void => {
    const next = clampZoom(activeZoom + delta);
    void window.overlayApi.saveZoom(role, next);
  };

  const handleWheelZoom = (e: ReactWheelEvent): void => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    adjustZoom(e.deltaY < 0 ? 0.1 : -0.1);
  };

  const renderUnlockToolbar = (label: string): ReactNode => {
    if (isLocked) return null;
    return (
      <div className="mb-1 flex items-center justify-between gap-2 rounded-md bg-sky-600/90 px-2.5 py-1 text-[11px] font-medium text-white shadow shrink-0">
        <div
          onPointerDown={(e) => beginDrag('move', e)}
          onPointerMove={handleDragMove}
          onPointerUp={endDrag}
          className="flex-1 flex items-center gap-1.5 cursor-move truncate"
        >
          <Move className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{label}</span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => adjustZoom(-0.1)}
            className="p-0.5 rounded hover:bg-white/20 cursor-pointer"
            title="Thu nhỏ"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void window.overlayApi.saveZoom(role, 1)}
            className="px-1 rounded hover:bg-white/20 font-mono text-[10px] cursor-pointer"
            title="Đặt lại 100%"
          >
            {Math.round(activeZoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => adjustZoom(0.1)}
            className="p-0.5 rounded hover:bg-white/20 cursor-pointer"
            title="Phóng to"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <Lock className="w-3.5 h-3.5 ml-1 opacity-80" />
        </div>
      </div>
    );
  };

  const renderResizeGrip = (): ReactNode => {
    if (isLocked) return null;
    return (
      <div
        onPointerDown={(e) => beginDrag('resize', e)}
        onPointerMove={handleDragMove}
        onPointerUp={endDrag}
        title="Kéo để thu phóng kích thước khung"
        className="absolute right-1 bottom-1 w-4 h-4 cursor-nwse-resize flex items-end justify-end p-0.5 z-10"
      >
        <span className="w-2.5 h-2.5 border-r-2 border-b-2 border-sky-400 block" />
      </div>
    );
  };

  if (role === 'history') {
    const historyFontSize = Math.round(Math.max(11, style.fontSize - 2) * activeZoom);

    return (
      <div
        onWheel={handleWheelZoom}
        className={`h-full w-full flex flex-col p-1 relative ${
          isLocked ? 'select-none' : 'rounded-xl ring-2 ring-sky-400/80'
        }`}
      >
        {renderUnlockToolbar('Khung Lịch sử (Kéo di chuyển · Ctrl+Cuộn để thu phóng)')}

        <div
          style={{
            backgroundColor: blackTranslucentBg,
            color: style.textColor
          }}
          onMouseEnter={() => {
            if (isLocked) window.overlayApi.setMouseIgnore(false);
          }}
          onMouseLeave={() => {
            if (isLocked) window.overlayApi.setMouseIgnore(true);
          }}
          className="flex-1 min-h-0 flex flex-col rounded-lg border border-white/15 shadow-lg overflow-hidden relative"
        >
          <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/10 text-[11px] text-white/75 shrink-0">
            <span className="flex items-center gap-1.5 font-medium">
              <History className="w-3.5 h-3.5" />
              Lịch sử dịch ({historyEntries.length})
              <span className="font-mono text-[10px] text-white/50">
                · {Math.round(activeZoom * 100)}%
              </span>
            </span>

            <div className="flex items-center gap-1">
              {isLocked && (
                <>
                  <button
                    type="button"
                    onClick={() => adjustZoom(-0.1)}
                    className="p-0.5 rounded hover:bg-white/15 text-white/75 hover:text-white cursor-pointer"
                    title="Thu nhỏ lịch sử"
                  >
                    <ZoomOut className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => adjustZoom(0.1)}
                    className="p-0.5 rounded hover:bg-white/15 text-white/75 hover:text-white cursor-pointer"
                    title="Phóng to lịch sử"
                  >
                    <ZoomIn className="w-3 h-3" />
                  </button>
                </>
              )}

              {/* 4 Dock Direction Arrow Buttons immediately left of Clear button */}
              <div
                className="flex items-center gap-0.5 rounded bg-white/5 px-1 py-0.5 border border-white/10"
                title="Chuyển vị trí khung Lịch sử quanh khung Dịch"
              >
                {(
                  [
                    { side: 'top', label: 'Đặt lên trên khung dịch', Icon: ArrowUp },
                    { side: 'bottom', label: 'Đặt xuống dưới khung dịch', Icon: ArrowDown },
                    { side: 'left', label: 'Đặt sang trái khung dịch', Icon: ArrowLeft },
                    { side: 'right', label: 'Đặt sang phải khung dịch', Icon: ArrowRight }
                  ] satisfies Array<{
                    side: HistoryDockSide;
                    label: string;
                    Icon: typeof ArrowUp;
                  }>
                ).map(({ side, label, Icon }) => {
                  const active = style.historyDockSide === side;
                  return (
                    <button
                      key={side}
                      type="button"
                      onClick={() => void window.overlayApi.setHistoryDockSide(side)}
                      title={label}
                      className={`p-0.5 rounded transition-colors cursor-pointer ${
                        active
                          ? 'bg-sky-500/35 text-sky-300'
                          : 'text-white/65 hover:bg-white/15 hover:text-white'
                      }`}
                    >
                      <Icon className="w-3 h-3" />
                    </button>
                  );
                })}
              </div>

              {historyEntries.length > 0 && (
                <button
                  type="button"
                  onClick={() => void window.overlayApi.clearHistory()}
                  className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-white/15 text-white/75 hover:text-white transition-colors cursor-pointer"
                  title="Xóa lịch sử"
                >
                  <Trash2 className="w-3 h-3" />
                  Xóa
                </button>
              )}
            </div>
          </div>

          <div
            ref={historyScrollRef}
            onScroll={handleHistoryScroll}
            className="flex-1 overflow-y-auto gamelens-scroll px-3.5 py-2 space-y-2"
            style={{
              fontSize: `${historyFontSize}px`,
              lineHeight: 1.4,
              textShadow: '0 1px 2px rgba(0, 0, 0, 0.9)'
            }}
          >
            {historyEntries.length === 0 ? (
              <p className="text-xs text-white/50 italic py-2">
                Chưa có đoạn dịch trước đó. Các câu cũ sẽ được đẩy lên đây khi có thoại mới.
              </p>
            ) : (
              historyEntries.map((entry) => (
                <div
                  key={entry.id}
                  className="pb-2 border-b border-white/10 last:border-b-0 last:pb-0 opacity-85"
                >
                  <p className="whitespace-pre-wrap break-words">{entry.translatedText}</p>
                  <div className="mt-0.5 flex items-center gap-2 text-[10px] text-white/50">
                    <span>[{entry.sourceTag}]</span>
                    <span>{entry.latencyMs}ms</span>
                  </div>
                </div>
              ))
            )}
          </div>

          {renderResizeGrip()}
        </div>
      </div>
    );
  }

  // Translation overlay role
  const translationFontSize = Math.round(style.fontSize * activeZoom);

  const renderCurrentBody = (): ReactNode => {
    if (status === 'Selecting') {
      return (
        <p className="italic opacity-80">
          Đang chọn vùng dịch trên màn hình... (Kéo chuột để chọn, Esc để hủy)
        </p>
      );
    }

    if (status === 'Error') {
      return (
        <p className="text-red-300 font-medium">
          Lỗi: {errorMessage ?? 'Không thể xử lý dịch'}
        </p>
      );
    }

    if (status === 'EmptyText') {
      return null;
    }

    if (status === 'Translating') {
      if (currentEntry?.isStreaming) {
        return (
          <div className="min-h-[1.5em]">
            {currentEntry.translatedText ? (
              <p className="whitespace-pre-wrap break-words">
                {currentEntry.translatedText}
                <span className="inline-block w-1.5 h-[1em] align-middle ml-1 bg-sky-400 animate-pulse" />
              </p>
            ) : (
              <p className="text-xs text-sky-300 animate-pulse">
                Đang nhận diện &amp; stream dịch local...
              </p>
            )}
          </div>
        );
      }

      return (
        <p className="text-xs text-sky-300 animate-pulse">
          Đang nhận diện &amp; dịch...
        </p>
      );
    }

    if (currentEntry) {
      return <p className="whitespace-pre-wrap break-words">{currentEntry.translatedText}</p>;
    }

    if (!hasRegion) {
      return (
        <p className="opacity-80 text-sm">
          Chưa chọn vùng thoại. Mở Settings hoặc bấm phím tắt chọn vùng để bắt đầu.
        </p>
      );
    }

    if (historyEntries.length > 0 && isTranslationEnabled) {
      return null;
    }

    return (
      <p className="opacity-80 text-sm">
        {isTranslationEnabled
          ? 'Sẵn sàng dịch vùng đã chọn...'
          : 'Đang tạm dừng dịch. Nhấn phím tắt để bật lại.'}
      </p>
    );
  };

  return (
    <div
      onWheel={handleWheelZoom}
      className={`h-full w-full flex flex-col justify-end p-1 relative ${
        isLocked ? 'select-none' : 'rounded-xl ring-2 ring-sky-400/80'
      }`}
    >
      {renderUnlockToolbar('Khung Dịch (Kéo di chuyển · Ctrl+Cuộn để thu phóng)')}

      <div
        style={{
          backgroundColor: blackTranslucentBg,
          color: style.textColor,
          fontSize: `${translationFontSize}px`,
          lineHeight: 1.45,
          textShadow: '0 1px 3px rgba(0, 0, 0, 0.95)'
        }}
        className="flex-1 min-h-0 flex flex-col justify-between rounded-lg px-4 py-3 border border-white/15 shadow-xl relative overflow-hidden"
      >
        <div className="min-h-[1.5em] overflow-y-auto gamelens-scroll pr-1">
          {renderCurrentBody()}
        </div>

        <div className="mt-2 flex items-center justify-between text-[11px] text-white/70 border-t border-white/10 pt-1.5 shrink-0">
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-semibold ${
                isTranslationEnabled
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-amber-500/20 text-amber-300'
              }`}
            >
              {isTranslationEnabled ? (
                <>
                  <Play className="w-2.5 h-2.5" />
                  {autoWatchEnabled ? 'AUTO' : 'MANUAL'}
                </>
              ) : (
                <>
                  <Pause className="w-2.5 h-2.5" />
                  TẠM DỪNG
                </>
              )}
            </span>
            {status === 'EmptyText' && (
              <span className="px-1.5 py-0.5 rounded bg-slate-500/25 text-slate-300">
                TRỐNG
              </span>
            )}
            {historyEntries.length > 0 && !state.isHistoryVisible && (
              <span className="text-white/50">+{historyEntries.length} cũ</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {activeZoom !== 1 && (
              <span className="text-[10px] font-mono text-white/55">
                {Math.round(activeZoom * 100)}%
              </span>
            )}
            {currentEntry && (
              <span className="px-1.5 py-0.5 rounded bg-white/10 font-mono text-[10px] text-white/90">
                {currentEntry.sourceTag} · {currentEntry.latencyMs}ms
              </span>
            )}
          </div>
        </div>

        {renderResizeGrip()}
      </div>
    </div>
  );
}
