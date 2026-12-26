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
  progress: number;
}

export type BuildExportFile = (
  source: ExportSource,
  signal: AbortSignal,
  onProgress: (progress: number, processedSeconds: number) => void,
) => Promise<File>;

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
    progress: 0,
  };

  private readonly buildExportFile: BuildExportFile;
  private preparationTimer: ReturnType<typeof setTimeout> | null = null;
  private preparationController: AbortController | null = null;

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
    const controller = this.preparationController;
    this.preparationController = null;
    this.state = {
      phase: "idle",
      preparedFile: null,
      revision: this.state.revision + 1,
      errorMessage: null,
      progress: 0,
    };
    controller?.abort();
    return this.state;
  }

  cancel(): ExportState {
    return this.invalidate();
  }

  schedule(
    source: ExportSource,
    delayMilliseconds = 250,
    onComplete?: (state: ExportState) => void,
    onProgress?: (progress: number) => void,
    build: BuildExportFile = this.buildExportFile,
  ): ExportState {
    this.invalidate();
    this.state = { ...this.state, phase: "preparing" };
    const revision = this.state.revision;
    this.preparationTimer = setTimeout(() => {
      this.preparationTimer = null;
      void this.build(source, revision, build, onProgress).then(() => {
        if (this.state.revision === revision) onComplete?.(this.state);
      });
    }, delayMilliseconds);
    return this.state;
  }

  async prepare(source: ExportSource): Promise<ExportState> {
    this.invalidate();
    this.state = { ...this.state, phase: "preparing" };
    return this.build(source, this.state.revision, this.buildExportFile);
  }

  private async build(
    source: ExportSource,
    revision: number,
    build: BuildExportFile,
    onProgress?: (progress: number) => void,
  ): Promise<ExportState> {
    const controller = new AbortController();
    this.preparationController = controller;
    try {
      const preparedFile = await build(
        source,
        controller.signal,
        (progress) => {
          if (
            this.state.revision === revision &&
            this.state.phase === "preparing" &&
            !controller.signal.aborted
          ) {
            this.state = {
              ...this.state,
              progress: Math.min(1, Math.max(0, progress)),
            };
            onProgress?.(this.state.progress);
          }
        },
      );
      if (this.state.revision !== revision) {
        return this.state;
      }
      this.state = {
        phase: "ready",
        preparedFile,
        revision,
        errorMessage: null,
        progress: 1,
      };
    } catch (error) {
      if (this.state.revision !== revision) {
        return this.state;
      }
      this.state = {
        phase: "error",
        preparedFile: null,
        revision,
        errorMessage: error instanceof Error ? error.message : "Export failed.",
        progress: 0,
      };
    } finally {
      if (this.preparationController === controller) this.preparationController = null;
    }
    return this.state;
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
        phase: "ready",
        errorMessage: message,
      };
    }
    return this.state;
  }
}
