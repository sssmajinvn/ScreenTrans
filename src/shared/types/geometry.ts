export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RegionRect {
  /** Electron Display.id */
  displayId: number;
  /** Windows DPI scale factor of the display when selected (e.g. 1, 1.25, 1.5) */
  scaleFactor: number;
  /** DIP coordinates relative to the target display's origin */
  dipBounds: Rect;
  /** Physical pixel coordinates relative to the target display's origin */
  pixelBounds: Rect;
}

export interface SelectorDisplayInit {
  displayId: number;
  scaleFactor: number;
  bounds: Rect;
  existingRoi: RegionRect | null;
}

export interface SelectorCommitPayload {
  displayId: number;
  dipBounds: Rect;
}
