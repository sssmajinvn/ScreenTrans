import { useEffect, useState, type MouseEvent } from 'react';
import type { Rect, SelectorDisplayInit } from '@shared/types/geometry';

interface DragState {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

function normalizeRect(drag: DragState): Rect {
  const x = Math.min(drag.startX, drag.currentX);
  const y = Math.min(drag.startY, drag.currentY);
  const width = Math.abs(drag.currentX - drag.startX);
  const height = Math.abs(drag.currentY - drag.startY);
  return { x, y, width, height };
}

export function SelectorApp() {
  const [displayInfo, setDisplayInfo] = useState<SelectorDisplayInit | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);

  useEffect(() => {
    const unsubscribe = window.selectorApi.onInitDisplay((init) => {
      setDisplayInfo(init);
    });

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        void window.selectorApi.cancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      unsubscribe();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const handleMouseDown = (e: MouseEvent<HTMLDivElement>): void => {
    if (e.button === 2) {
      void window.selectorApi.cancel();
      return;
    }
    if (e.button !== 0) return;

    setDrag({
      startX: e.clientX,
      startY: e.clientY,
      currentX: e.clientX,
      currentY: e.clientY
    });
  };

  const handleMouseMove = (e: MouseEvent<HTMLDivElement>): void => {
    if (!drag) return;
    setDrag({
      ...drag,
      currentX: e.clientX,
      currentY: e.clientY
    });
  };

  const handleMouseUp = async (): Promise<void> => {
    if (!drag || !displayInfo) {
      setDrag(null);
      return;
    }
    const rect = normalizeRect(drag);
    setDrag(null);

    if (rect.width < 8 || rect.height < 8) {
      return;
    }

    await window.selectorApi.commitRegion({
      displayId: displayInfo.displayId,
      dipBounds: rect
    });
  };

  const activeRect = drag ? normalizeRect(drag) : null;
  const existingOnThisDisplay =
    displayInfo?.existingRoi &&
    displayInfo.existingRoi.displayId === displayInfo.displayId
      ? displayInfo.existingRoi.dipBounds
      : null;
  const scale = displayInfo?.scaleFactor ?? window.devicePixelRatio ?? 1;

  return (
    <div
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={() => void handleMouseUp()}
      onContextMenu={(e) => {
        e.preventDefault();
        void window.selectorApi.cancel();
      }}
      className="h-full w-full bg-black/35 cursor-crosshair select-none relative"
    >
      {/* Top guide banner */}
      <div className="pointer-events-none fixed top-4 left-1/2 -translate-x-1/2 rounded-full bg-slate-900/90 border border-white/20 px-4 py-1.5 text-xs text-white shadow-lg">
        Kéo chuột để chọn vùng thoại game · Nhấn <span className="font-semibold text-sky-300">Esc</span> hoặc chuột phải để hủy
        {displayInfo ? ` (DPI ${Math.round(scale * 100)}%)` : ''}
      </div>

      {/* Existing saved ROI outline */}
      {existingOnThisDisplay && !activeRect && (
        <div
          style={{
            left: existingOnThisDisplay.x,
            top: existingOnThisDisplay.y,
            width: existingOnThisDisplay.width,
            height: existingOnThisDisplay.height
          }}
          className="pointer-events-none absolute border-2 border-dashed border-amber-400/80 bg-amber-400/10"
        >
          <span className="absolute -top-6 left-0 rounded bg-amber-500/90 px-1.5 py-0.5 text-[10px] font-medium text-slate-950">
            Vùng hiện tại
          </span>
        </div>
      )}

      {/* Active selection box */}
      {activeRect && (
        <div
          style={{
            left: activeRect.x,
            top: activeRect.y,
            width: activeRect.width,
            height: activeRect.height
          }}
          className="pointer-events-none absolute border-2 border-sky-400 bg-sky-400/20 shadow-[0_0_0_9999px_rgba(0,0,0,0.2)]"
        >
          <span className="absolute -top-6 left-0 whitespace-nowrap rounded bg-sky-500 px-1.5 py-0.5 text-[11px] font-mono font-semibold text-slate-950">
            {Math.round(activeRect.width)}×{Math.round(activeRect.height)} DIP (
            {Math.round(activeRect.width * scale)}×{Math.round(activeRect.height * scale)} px)
          </span>
        </div>
      )}
    </div>
  );
}
