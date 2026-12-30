import type { CropSurface } from "./crop-surface";
import type { EditTool } from "./editor-edits";

type WorkspaceMode = EditTool | "more";

interface WorkspaceMedia {
  preview: HTMLCanvasElement;
  comparison: HTMLButtonElement;
  playback?: HTMLElement;
  cropSurface?: CropSurface;
  onEditOpen: (tool: EditTool) => void;
  onEditClose: (tool: EditTool, apply: boolean) => void;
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
  private backingOut = false;
  private sessionLocation = location.pathname;

  constructor(private readonly onModeChange: () => void) {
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
    window.addEventListener("popstate", () => {
      if (this.backingOut) {
        this.backingOut = false;
        if (location.pathname !== this.sessionLocation) this.replaceLocation(this.sessionLocation);
        this.syncEditHistory();
      } else if (history.state?.workspaceEdit && location.pathname !== this.sessionLocation) {
        history.replaceState(history.state, "", this.sessionLocation);
      } else if (this.editing && !history.state?.workspaceEdit) {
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
    const previewStage = document.createElement("div");
    previewStage.className = "preview-stage";
    previewStage.append(media.preview, media.comparison);
    if (media.cropSurface) previewStage.append(media.cropSurface.element);
    this.stage.replaceChildren(previewStage);
    if (media.playback) this.stage.append(media.playback);
    this.tools.crop.button.disabled = false;
    this.tools.tune.button.disabled = false;
    this.destinationMenu.hidden = !this.destination.hasChildNodes();
    const actions = document.createElement("div");
    actions.className = "crop-action-row";
    for (const apply of [false, true]) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = apply ? "Apply" : "Cancel";
      if (apply) button.className = "crop-apply";
      button.addEventListener("click", () => this.closeEdit("tune", apply));
      actions.append(button);
    }
    this.tune.append(actions);
  }

  hide(): void {
    this.reset();
    this.root.hidden = true;
    this.importView.hidden = false;
  }

  private reset(): void {
    this.media?.cropSurface?.hide();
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

  get editing(): boolean {
    return this.mode === "crop" || this.mode === "tune";
  }

  closeEdit(tool: EditTool, applied = false): void {
    if (this.mode === tool) this.setMode(null, { applied });
  }

  replaceLocation(url: string): void {
    this.sessionLocation = url;
    if (!this.backingOut) history.replaceState(null, "", url);
  }

  private syncEditHistory(): void {
    if (this.backingOut) return;
    // A same-document entry lets device Back cancel the draft without leaving the session.
    if (this.editing && !history.state?.workspaceEdit) {
      history.pushState({ workspaceEdit: true }, "");
    } else if (!this.editing && history.state?.workspaceEdit) {
      this.backingOut = true;
      history.back();
    }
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
    if (previous === "crop" || previous === "tune") this.media?.onEditClose(previous, applied);
    if (next) {
      const tool = this.tools[next];
      tool.button.setAttribute("aria-expanded", "true");
      tool.panel.hidden = false;
      tool.panel.scrollTop = 0;
      if (next !== "more") this.media?.onEditOpen(next);
      if (focus) {
        if (next === "crop" && this.media?.cropSurface) this.media.cropSurface.focus();
        else tool.panel.focus({ preventScroll: true });
      }
    } else if (previous && focus) {
      this.tools[previous].button.focus();
    }
    this.onModeChange();
    this.syncEditHistory();
  }
}
