type WorkspaceMode = "crop" | "tune" | "more";

interface WorkspaceMedia {
  preview: HTMLCanvasElement;
  playback?: HTMLVideoElement;
  onCropOpen: () => void;
  onCropCancel: () => void;
}

export class EditorWorkspace {
  private readonly root = document.querySelector<HTMLElement>("#workspace")!;
  readonly name = document.querySelector<HTMLElement>("#media-name")!;
  readonly destination = document.querySelector<HTMLElement>("#destination-controls")!;
  readonly presetPreferences = document.querySelector<HTMLElement>("#preset-preferences")!;
  private readonly stage = document.querySelector<HTMLElement>("#editor-region")!;
  private readonly destinationMenu = document.querySelector<HTMLDetailsElement>("#destination-menu")!;
  private readonly importView = document.querySelector<HTMLElement>("#import-view")!;
  private readonly tools = {
    crop: this.getTool("crop"),
    tune: this.getTool("tune"),
    more: this.getTool("more"),
  };
  readonly crop = this.tools.crop.panel;
  readonly tune = this.tools.tune.panel;
  private mode: WorkspaceMode | null = null;
  private media: WorkspaceMedia | null = null;

  constructor() {
    for (const mode of ["crop", "tune", "more"] as const) {
      this.tools[mode].button.addEventListener("click", () => {
        this.setMode(this.mode === mode ? null : mode);
      });
    }
    this.root.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !event.defaultPrevented && this.mode) {
        event.preventDefault();
        this.setMode(null);
      }
    });
  }

  private getTool(mode: WorkspaceMode) {
    return {
      button: document.querySelector<HTMLButtonElement>(`#${mode}-tool`)!,
      panel: document.querySelector<HTMLElement>(`#${mode}-panel`)!,
    };
  }

  show(name: string): void {
    this.reset();
    this.name.textContent = name;
    this.importView.hidden = true;
    this.root.hidden = false;
    this.name.focus();
  }

  mount(media: WorkspaceMedia): void {
    this.media = media;
    this.stage.replaceChildren(media.preview, ...(media.playback ? [media.playback] : []));
    this.tools.crop.button.disabled = false;
    this.tools.tune.button.disabled = false;
    this.destinationMenu.hidden = !this.destination.hasChildNodes();
  }

  hide(): void {
    this.reset();
    this.root.hidden = true;
    this.importView.hidden = false;
  }

  private reset(): void {
    this.media = null;
    this.setMode(null, { focus: false });
    this.stage.replaceChildren();
    this.crop.replaceChildren();
    this.tune.replaceChildren();
    this.destination.replaceChildren();
    this.presetPreferences.replaceChildren();
    this.destinationMenu.hidden = true;
    this.destinationMenu.open = false;
    this.tools.crop.button.disabled = true;
    this.tools.tune.button.disabled = true;
  }

  get cropping(): boolean {
    return this.mode === "crop";
  }

  closeCrop(applied = false): void {
    this.setMode(null, { applied });
  }

  private setMode(
    next: WorkspaceMode | null,
    { applied = false, focus = true } = {},
  ): void {
    const previous = this.mode;
    if (previous === next) return;
    if (previous) {
      this.tools[previous].button.setAttribute("aria-expanded", "false");
      this.tools[previous].panel.hidden = true;
    }
    this.mode = next;
    if (previous === "crop" && !applied) this.media?.onCropCancel();
    if (next) {
      const tool = this.tools[next];
      tool.button.setAttribute("aria-expanded", "true");
      tool.panel.hidden = false;
      tool.panel.scrollTop = 0;
      if (next === "crop") this.media?.onCropOpen();
      if (focus) tool.panel.focus({ preventScroll: true });
    } else if (previous && focus) {
      this.tools[previous].button.focus();
    }
  }
}
