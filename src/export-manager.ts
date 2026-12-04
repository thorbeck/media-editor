export type ExportPhase = "idle" | "preparing" | "ready" | "sharing" | "error";

export interface ExportSource {
  blob: Blob;
  name: string;
  type: string;
  lastModified: number;
}

export interface ExportState {
  phase: ExportPhase;
  preparedFile: File | null;
  revision: number;
  errorMessage: string | null;
}

export type BuildExportFile = (source: ExportSource) => Promise<File>;

function defaultBuildExportFile(source: ExportSource): Promise<File> {
  if (source.blob instanceof File && source.blob.name === source.name) {
    return Promise.resolve(source.blob);
  }
  return Promise.resolve(
    new File([source.blob], source.name, {
      type: source.type || source.blob.type || "application/octet-stream",
      lastModified: source.lastModified,
    }),
  );
}

export class ExportManager {
  private state: ExportState = {
    phase: "idle",
    preparedFile: null,
    revision: 0,
    errorMessage: null,
  };

  private readonly buildExportFile: BuildExportFile;
  private preparationTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(buildExportFile: BuildExportFile = defaultBuildExportFile) {
    this.buildExportFile = buildExportFile;
  }

  getState(): ExportState {
    return this.state;
  }

  invalidate(): ExportState {
    if (this.preparationTimer !== null) {
      clearTimeout(this.preparationTimer);
      this.preparationTimer = null;
    }
    this.state = {
      phase: "idle",
      preparedFile: null,
      revision: this.state.revision + 1,
      errorMessage: null,
    };
    return this.state;
  }

  schedule(
    source: ExportSource,
    delayMilliseconds = 250,
    onComplete?: (state: ExportState) => void,
  ): ExportState {
    this.invalidate();
    this.preparationTimer = setTimeout(() => {
      this.preparationTimer = null;
      void this.prepare(source).then((state) => onComplete?.(state));
    }, delayMilliseconds);
    return this.state;
  }

  async prepare(source: ExportSource): Promise<ExportState> {
    const revision = this.state.revision + 1;
    this.state = {
      phase: "preparing",
      preparedFile: null,
      revision,
      errorMessage: null,
    };

    try {
      const preparedFile = await this.buildExportFile(source);
      if (this.state.revision !== revision) {
        return this.state;
      }
      this.state = {
        phase: "ready",
        preparedFile,
        revision,
        errorMessage: null,
      };
      return this.state;
    } catch (error) {
      if (this.state.revision !== revision) {
        return this.state;
      }
      this.state = {
        phase: "error",
        preparedFile: null,
        revision,
        errorMessage: error instanceof Error ? error.message : "Export failed.",
      };
      return this.state;
    }
  }

  startShare(): boolean {
    if (this.state.phase !== "ready" || !this.state.preparedFile) {
      return false;
    }
    this.state = {
      ...this.state,
      phase: "sharing",
      errorMessage: null,
    };
    return true;
  }

  finishShare(): ExportState {
    if (this.state.phase === "sharing") {
      this.state = {
        ...this.state,
        phase: "ready",
      };
    }
    return this.state;
  }

  failShare(message: string): ExportState {
    if (this.state.phase === "sharing") {
      this.state = {
        ...this.state,
        phase: "error",
        errorMessage: message,
      };
    }
    return this.state;
  }
}
