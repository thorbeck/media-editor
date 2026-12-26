import { clonePhotoGeometry, createPhotoGeometry, type PhotoGeometry } from "../photo/photo-geometry";
import { clonePhotoStyleSettings, type PhotoStyleSettings } from "../photo/style-config";

export type EditTool = "crop" | "tune";

interface EditSettings {
  style: PhotoStyleSettings;
  geometry: PhotoGeometry;
  alignmentUndo: PhotoGeometry | null;
}

function cloneSettings(settings: EditSettings): EditSettings {
  return {
    style: clonePhotoStyleSettings(settings.style),
    geometry: clonePhotoGeometry(settings.geometry),
    alignmentUndo: settings.alignmentUndo && clonePhotoGeometry(settings.alignmentUndo),
  };
}

export class EditorEdits {
  private committed: EditSettings;
  private draft: { tool: EditTool; settings: EditSettings } | null = null;
  private previewSettings: EditSettings;
  private requestRevision = 0;

  constructor(style: PhotoStyleSettings, geometry = createPhotoGeometry(), alignmentUndo: PhotoGeometry | null = null) {
    this.committed = cloneSettings({ style, geometry, alignmentUndo });
    this.previewSettings = cloneSettings(this.committed);
  }

  get preview(): EditSettings {
    return this.previewSettings;
  }

  snapshot(): EditSettings {
    return cloneSettings(this.committed);
  }

  open(tool: EditTool): void {
    if (this.draft) throw new Error("Resolve the current tool before opening another.");
    this.previewSettings = this.snapshot();
    this.draft = { tool, settings: this.previewSettings };
  }

  close(apply: boolean): boolean {
    const draft = this.draft;
    this.draft = null;
    let changed = false;
    if (apply && draft?.tool === "tune") {
      const style = clonePhotoStyleSettings(draft.settings.style);
      changed = JSON.stringify(style) !== JSON.stringify(this.committed.style);
      this.committed = { ...this.committed, style };
    } else if (apply && draft?.tool === "crop") {
      const geometry = clonePhotoGeometry(draft.settings.geometry);
      const undo = draft.settings.alignmentUndo;
      changed = JSON.stringify(geometry) !== JSON.stringify(this.committed.geometry);
      this.committed = {
        ...this.committed,
        geometry,
        alignmentUndo: undo && clonePhotoGeometry(undo),
      };
    }
    this.previewSettings = this.snapshot();
    return changed;
  }

  beginAsyncEdit(tool: EditTool, isCurrentSession: () => boolean): () => boolean {
    const draft = this.draft;
    const revision = ++this.requestRevision;
    return () => draft?.tool === tool && this.draft === draft &&
      this.requestRevision === revision && isCurrentSession();
  }

  invalidatePendingEdit(): void {
    this.requestRevision++;
  }
}
