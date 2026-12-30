import {
  getContainedDisplayRect,
  getStraightenedCanvasSize,
  mapPoint,
  resolveCropRect,
  type PhotoGeometry,
  type PixelRect,
  type Point,
  type Size,
} from "../photo/crop-geometry";
import { dragCrop, hitCrop, type CropHandle } from "./crop-interaction";

const arrows: Readonly<Record<string, Point>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

interface Gesture {
  id: number;
  handle: CropHandle;
  start: Point;
  latest: Point;
  rect: PixelRect;
  display: PixelRect;
  geometry: PhotoGeometry;
}

export class CropSurface {
  readonly element = document.createElement("div");
  private readonly frame = document.createElement("div");
  private readonly imageArea = document.createElement("div");
  private readonly observer = new ResizeObserver(() => this.layout());
  private geometry: PhotoGeometry | null = null;
  private gesture: Gesture | null = null;
  private updateFrame = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly source: Size,
    private readonly onChange: (rect: PixelRect) => void,
    private readonly onGrab: () => void,
  ) {
    this.element.className = "crop-surface";
    this.element.hidden = true;
    this.element.setAttribute("role", "group");
    this.element.setAttribute("aria-label", "Crop frame. Use arrow keys to adjust; hold Shift for larger steps.");
    this.imageArea.className = "crop-image-area";
    this.frame.className = "crop-frame";
    this.imageArea.append(this.frame);
    this.element.append(this.imageArea);
    for (const y of [-1, 0, 1] as const) {
      for (const x of [-1, 0, 1] as const) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "crop-handle";
        button.dataset.x = String(x);
        button.dataset.y = String(y);
        const side = [y < 0 ? "top" : y > 0 ? "bottom" : "", x < 0 ? "left" : x > 0 ? "right" : ""]
          .filter(Boolean).join(" ");
        button.setAttribute("aria-label", side ? `Resize crop: ${side}` : "Move crop");
        button.addEventListener("keydown", (event) => this.nudge(event, { x, y }));
        button.setAttribute("aria-description", "Use arrow keys to adjust. Hold Shift for larger steps.");
        if (x || y) this.frame.append(button);
        else this.frame.prepend(button);
      }
    }
    this.element.addEventListener("pointerdown", this.grab);
    this.element.addEventListener("pointermove", this.track);
    this.element.addEventListener("pointerup", (event) => {
      if (this.gesture?.id !== event.pointerId) return;
      this.gesture.latest = { x: event.clientX, y: event.clientY };
      this.flush();
      this.stopGesture();
    });
    for (const type of ["pointercancel", "lostpointercapture"] as const) {
      this.element.addEventListener(type, (event) => {
        if (this.gesture?.id === event.pointerId) this.stopGesture();
      });
    }
  }

  show(geometry: PhotoGeometry): void {
    if (this.element.hidden) {
      this.element.hidden = false;
      this.observer.observe(this.canvas);
    }
    this.geometry = geometry;
    this.layout();
  }

  focus(): void {
    this.frame.querySelector<HTMLButtonElement>('[data-x="0"][data-y="0"]')?.focus({ preventScroll: true });
  }

  hide(): void {
    this.stopGesture();
    this.observer.disconnect();
    this.element.hidden = true;
    this.geometry = null;
  }

  stopGesture(): void {
    const gesture = this.gesture;
    this.gesture = null;
    cancelAnimationFrame(this.updateFrame);
    this.updateFrame = 0;
    if (gesture && this.element.hasPointerCapture(gesture.id)) {
      this.element.releasePointerCapture(gesture.id);
    }
  }

  private display(): PixelRect | null {
    const box = this.canvas.getBoundingClientRect();
    return box.width > 0 && box.height > 0 ? getContainedDisplayRect(this.canvas, box) : null;
  }

  private layout(): void {
    if (!this.geometry) return;
    const display = this.display();
    if (!display) return;
    const origin = this.element.getBoundingClientRect();
    this.place(this.imageArea, { ...display, x: display.x - origin.x, y: display.y - origin.y });
    const full = getStraightenedCanvasSize(this.source, this.geometry);
    const rect = resolveCropRect(this.source, this.geometry);
    this.place(this.frame, {
      x: rect.x * display.width / full.width,
      y: rect.y * display.height / full.height,
      width: rect.width * display.width / full.width,
      height: rect.height * display.height / full.height,
    });
  }

  private place(element: HTMLElement, rect: PixelRect): void {
    element.style.left = `${rect.x}px`;
    element.style.top = `${rect.y}px`;
    element.style.width = `${rect.width}px`;
    element.style.height = `${rect.height}px`;
  }

  private grab = (event: PointerEvent): void => {
    if (!this.geometry || this.gesture || event.button !== 0) return;
    const display = this.display();
    if (!display) return;
    const geometry = this.geometry;
    const rect = resolveCropRect(this.source, geometry);
    const bounds = this.frame.getBoundingClientRect();
    const start = { x: event.clientX, y: event.clientY };
    const handle = hitCrop(bounds, start, 22);
    if (!handle) return;
    event.preventDefault();
    this.onGrab();
    this.element.setPointerCapture(event.pointerId);
    this.gesture = { id: event.pointerId, handle, start, latest: start, rect, display, geometry };
  };

  private track = (event: PointerEvent): void => {
    if (this.gesture?.id !== event.pointerId) return;
    this.gesture.latest = { x: event.clientX, y: event.clientY };
    if (!this.updateFrame) this.updateFrame = requestAnimationFrame(() => this.flush());
  };

  private flush(): void {
    cancelAnimationFrame(this.updateFrame);
    this.updateFrame = 0;
    const gesture = this.gesture;
    const display = this.display();
    if (!gesture || !display) return;
    // End the drag if a resize or viewport shift changed the coordinate mapping.
    if (display.x !== gesture.display.x || display.y !== gesture.display.y ||
        display.width !== gesture.display.width || display.height !== gesture.display.height) {
      this.stopGesture();
      return;
    }
    if (gesture.start.x === gesture.latest.x && gesture.start.y === gesture.latest.y &&
        this.geometry === gesture.geometry) return;
    const full = { x: 0, y: 0, ...getStraightenedCanvasSize(this.source, gesture.geometry) };
    const start = mapPoint(gesture.start, display, full);
    const end = mapPoint(gesture.latest, display, full);
    const minimum = 24 * Math.min(full.width / display.width, full.height / display.height);
    this.onChange(dragCrop(this.source, gesture.geometry, gesture.rect, gesture.handle,
      { x: end.x - start.x, y: end.y - start.y }, minimum));
  }

  private nudge(event: KeyboardEvent, handle: CropHandle): void {
    const direction = arrows[event.key];
    if (!direction || !this.geometry) return;
    event.preventDefault();
    this.stopGesture();
    this.onGrab();
    const step = event.shiftKey ? 10 : 1;
    const rect = resolveCropRect(this.source, this.geometry);
    this.onChange(dragCrop(this.source, this.geometry, rect, handle,
      { x: direction.x * step, y: direction.y * step }));
  }
}
