import type { Size } from "./photo-geometry";

export type ExportAspect = "current" | "1:1" | "4:5" | "9:16" | "16:9";

export interface PhotoExportProfile {
  aspect: ExportAspect;
  width: number;
  height: number;
  quality: number;
  sharpening: number;
}

export const DESTINATION_PROFILES: Readonly<Record<"snapchat" | "instagram", Readonly<PhotoExportProfile>>> = {
  snapchat: { aspect: "9:16", width: 1080, height: 1920, quality: 0.92, sharpening: 0.12 },
  instagram: { aspect: "4:5", width: 1080, height: 1350, quality: 0.92, sharpening: 0.12 },
};

export function getExportLayout(source: Size, profile: PhotoExportProfile): {
  crop: { x: number; y: number; width: number; height: number };
  size: Size;
} {
  const ratios: Record<Exclude<ExportAspect, "current">, number> = {
    "1:1": 1, "4:5": 4 / 5, "9:16": 9 / 16, "16:9": 16 / 9,
  };
  const ratio = profile.aspect === "current" ? source.width / source.height : ratios[profile.aspect];
  const width = Math.min(source.width, source.height * ratio);
  const height = width / ratio;
  const scale = Math.min(1, profile.width / width, profile.height / height);
  return {
    crop: { x: (source.width - width) / 2, y: (source.height - height) / 2, width, height },
    size: { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) },
  };
}
