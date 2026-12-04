export const AUTO_ALIGN_MAX_DEGREES = 5;
export const AUTO_ALIGN_CONFIDENCE_THRESHOLD = 0.68;

const AUTO_ALIGN_SETTING_KEY = "pocket-media-editor:auto-align";
const ANALYSIS_MAX_DIMENSION = 640;
const AXIS_TOLERANCE_DEGREES = 12;
const CLUSTER_TOLERANCE_DEGREES = 2.5;
const BIN_DEGREES = 0.25;

export interface TiltAnalysis {
  angle: number;
  confidence: number;
  edgePixelRatio: number;
  horizontalSupport: number;
  verticalSupport: number;
  applied: boolean;
  reason: string;
}

export interface AutoAlignOptions {
  maximumDegrees?: number;
  confidenceThreshold?: number;
}

export function isAutoAlignEnabled(): boolean {
  try {
    const value = window.localStorage.getItem(AUTO_ALIGN_SETTING_KEY);
    return value !== "disabled";
  } catch {
    return true;
  }
}

export function setAutoAlignEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(
      AUTO_ALIGN_SETTING_KEY,
      enabled ? "enabled" : "disabled",
    );
  } catch {
    // Alignment can remain session-only if browser storage is unavailable.
  }
}

function normalizeLineAngle(radians: number): number {
  let degrees = (radians * 180) / Math.PI;
  while (degrees > 90) degrees -= 180;
  while (degrees <= -90) degrees += 180;
  return degrees;
}

function addMagnitude(
  bins: Float64Array,
  counts: Uint32Array,
  offsetDegrees: number,
  magnitude: number,
): void {
  const index = Math.round(
    (offsetDegrees + AXIS_TOLERANCE_DEGREES) / BIN_DEGREES,
  );
  if (index >= 0 && index < bins.length) {
    bins[index] += magnitude;
    counts[index] += 1;
  }
}

function getCluster(
  bins: Float64Array,
  counts: Uint32Array,
): { weight: number; mean: number; count: number } {
  let peakIndex = 0;
  for (let index = 1; index < bins.length; index += 1) {
    if (bins[index] > bins[peakIndex]) {
      peakIndex = index;
    }
  }

  const peakOffset =
    (peakIndex * BIN_DEGREES) - AXIS_TOLERANCE_DEGREES;
  const halfWindow = CLUSTER_TOLERANCE_DEGREES;
  let weight = 0;
  let weightedOffset = 0;
  let count = 0;

  for (let index = 0; index < bins.length; index += 1) {
    const offset =
      (index * BIN_DEGREES) - AXIS_TOLERANCE_DEGREES;
    if (Math.abs(offset - peakOffset) <= halfWindow) {
      weight += bins[index];
      count += counts[index];
      weightedOffset += offset * bins[index];
    }
  }

  return {
    weight,
    mean: weight > 0 ? weightedOffset / weight : 0,
    count,
  };
}

export function estimatePhotoTilt(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  options: AutoAlignOptions = {},
): TiltAnalysis {
  if (
    width < 32 ||
    height < 32 ||
    pixels.length < width * height * 4
  ) {
    return {
      angle: 0,
      confidence: 0,
      edgePixelRatio: 0,
      horizontalSupport: 0,
      verticalSupport: 0,
      applied: false,
      reason: "Insufficient photo detail.",
    };
  }

  const grayscale = new Float32Array(width * height);
  const magnitudes = new Float32Array(width * height);
  for (let index = 0; index < width * height; index += 1) {
    const pixel = index * 4;
    grayscale[index] =
      pixels[pixel] * 0.2126 +
      pixels[pixel + 1] * 0.7152 +
      pixels[pixel + 2] * 0.0722;
  }

  const edgeCandidates: number[] = [];
  const binCount =
    Math.round((AXIS_TOLERANCE_DEGREES * 2) / BIN_DEGREES) + 1;
  const horizontalBins = new Float64Array(binCount);
  const horizontalCounts = new Uint32Array(binCount);
  const verticalBins = new Float64Array(binCount);
  const verticalCounts = new Uint32Array(binCount);
  const horizontalSignedBins = new Float64Array(binCount);
  const horizontalSignedCounts = new Uint32Array(binCount);
  const verticalSignedBins = new Float64Array(binCount);
  const verticalSignedCounts = new Uint32Array(binCount);
  let totalMagnitude = 0;

  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const topLeft = grayscale[(y - 1) * width + x - 1];
      const top = grayscale[(y - 1) * width + x];
      const topRight = grayscale[(y - 1) * width + x + 1];
      const left = grayscale[y * width + x - 1];
      const right = grayscale[y * width + x + 1];
      const bottomLeft = grayscale[(y + 1) * width + x - 1];
      const bottom = grayscale[(y + 1) * width + x];
      const bottomRight = grayscale[(y + 1) * width + x + 1];

      const gradientX =
        -topLeft + topRight - 2 * left + 2 * right - bottomLeft + bottomRight;
      const gradientY =
        -topLeft - 2 * top - topRight + bottomLeft + 2 * bottom + bottomRight;
      const magnitude = Math.hypot(gradientX, gradientY);
      const pixelIndex = y * width + x;
      magnitudes[pixelIndex] = magnitude;
      if (magnitude >= 24) {
        edgeCandidates.push(magnitude);
      }
    }
  }

  edgeCandidates.sort((a, b) => a - b);
  const percentileIndex = Math.min(
    edgeCandidates.length - 1,
    Math.floor(edgeCandidates.length * 0.3),
  );
  const edgeThreshold =
    edgeCandidates.length > 0
      ? Math.max(24, edgeCandidates[percentileIndex])
      : 24;

  let edgeCount = 0;
  let edgeCoordinateWeight = 0;
  let edgeMeanX = 0;
  let edgeMeanY = 0;
  const edgeCoordinates: number[] = [];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const pixelIndex = y * width + x;
      const magnitude = magnitudes[pixelIndex];
      if (magnitude < edgeThreshold) {
        continue;
      }

      edgeCount += 1;
      totalMagnitude += magnitude;
      edgeCoordinateWeight += magnitude;
      edgeMeanX += x * magnitude;
      edgeMeanY += y * magnitude;
      edgeCoordinates.push(x, y, magnitude);
      const topLeft = grayscale[(y - 1) * width + x - 1];
      const top = grayscale[(y - 1) * width + x];
      const topRight = grayscale[(y - 1) * width + x + 1];
      const left = grayscale[y * width + x - 1];
      const right = grayscale[y * width + x + 1];
      const bottomLeft = grayscale[(y + 1) * width + x - 1];
      const bottom = grayscale[(y + 1) * width + x];
      const bottomRight = grayscale[(y + 1) * width + x + 1];
      const gradientX =
        -topLeft + topRight - 2 * left + 2 * right - bottomLeft + bottomRight;
      const gradientY =
        -topLeft - 2 * top - topRight + bottomLeft + 2 * bottom + bottomRight;
      const lineAngle = normalizeLineAngle(
        Math.atan2(gradientY, gradientX) + Math.PI / 2,
      );
      const absolute = Math.abs(lineAngle);

      if (absolute <= AXIS_TOLERANCE_DEGREES) {
        addMagnitude(
          horizontalBins,
          horizontalCounts,
          Math.abs(lineAngle),
          magnitude,
        );
        addMagnitude(
          horizontalSignedBins,
          horizontalSignedCounts,
          lineAngle,
          magnitude,
        );
      }
      if (
        Math.abs(absolute - 90) <= AXIS_TOLERANCE_DEGREES
      ) {
        const verticalOffset =
          lineAngle >= 0 ? lineAngle - 90 : lineAngle + 90;
        addMagnitude(
          verticalBins,
          verticalCounts,
          Math.abs(verticalOffset),
          magnitude,
        );
        addMagnitude(
          verticalSignedBins,
          verticalSignedCounts,
          verticalOffset,
          magnitude,
        );
      }
    }
  }

  const edgePixelRatio = edgeCount / (width * height);
  let pcaCorrection = 0;
  let pcaAnisotropy = 0;
  if (edgeCoordinateWeight > 0) {
    edgeMeanX /= edgeCoordinateWeight;
    edgeMeanY /= edgeCoordinateWeight;
    let covarianceXx = 0;
    let covarianceYy = 0;
    let covarianceXy = 0;
    for (let index = 0; index < edgeCoordinates.length; index += 3) {
      const x = edgeCoordinates[index] - edgeMeanX;
      const y = edgeCoordinates[index + 1] - edgeMeanY;
      const weight = edgeCoordinates[index + 2];
      covarianceXx += x * x * weight;
      covarianceYy += y * y * weight;
      covarianceXy += x * y * weight;
    }
    covarianceXx /= edgeCoordinateWeight;
    covarianceYy /= edgeCoordinateWeight;
    covarianceXy /= edgeCoordinateWeight;
    const trace = covarianceXx + covarianceYy;
    const difference = covarianceXx - covarianceYy;
    const lambdaMaximum =
      (trace + Math.hypot(difference, 2 * covarianceXy)) / 2;
    const lambdaMinimum =
      (trace - Math.hypot(difference, 2 * covarianceXy)) / 2;
    pcaAnisotropy =
      lambdaMaximum > 0
        ? (lambdaMaximum - lambdaMinimum) / lambdaMaximum
        : 0;
    const principalAngle =
      normalizeLineAngle(
        (0.5 * Math.atan2(2 * covarianceXy, covarianceXx - covarianceYy)) *
          180 /
          Math.PI,
      );
    if (Math.abs(principalAngle) <= AXIS_TOLERANCE_DEGREES) {
      pcaCorrection = -principalAngle;
    } else if (Math.abs(Math.abs(principalAngle) - 90) <= AXIS_TOLERANCE_DEGREES) {
      const verticalOffset =
        principalAngle >= 0
          ? principalAngle - 90
          : principalAngle + 90;
      pcaCorrection = -verticalOffset;
    }
  }
  const horizontal = getCluster(horizontalBins, horizontalCounts);
  const vertical = getCluster(verticalBins, verticalCounts);
  const horizontalSupport =
    horizontal.weight / Math.max(1, totalMagnitude);
  const verticalSupport =
    vertical.weight / Math.max(1, totalMagnitude);
  const maximumSupport = Math.max(horizontalSupport, verticalSupport);
  const weakerSupport = Math.min(horizontalSupport, verticalSupport);

  if (edgePixelRatio < 0.015) {
    return {
      angle: 0,
      confidence: 0,
      edgePixelRatio,
      horizontalSupport,
      verticalSupport,
      applied: false,
      reason: "Insufficient photo detail.",
    };
  }

  const axisSupport =
    maximumSupport > 0
      ? maximumSupport / (horizontalSupport + verticalSupport)
      : 0;
  const cluster = horizontalSupport >= verticalSupport
    ? horizontal
    : vertical;
  const clusterRatio =
    cluster.weight /
    Math.max(1, horizontal.weight, vertical.weight);
  const detailScore = Math.min(1, edgePixelRatio / 0.08);
  const confidence =
    0.30 * detailScore +
    0.45 * Math.min(1, clusterRatio) +
    0.25 * axisSupport;
  const threshold =
    options.confidenceThreshold ?? AUTO_ALIGN_CONFIDENCE_THRESHOLD;
  const maximumDegrees =
    options.maximumDegrees ?? AUTO_ALIGN_MAX_DEGREES;
  let correction = -cluster.mean;
  if (
    Math.abs(correction) < 0.35 &&
    pcaAnisotropy > 0.80 &&
    Math.abs(pcaCorrection) >= 0.35
  ) {
    correction = pcaCorrection;
  }
  const horizontalSigned = getCluster(horizontalSignedBins, horizontalSignedCounts);
  const verticalSigned = getCluster(verticalSignedBins, verticalSignedCounts);
  const correctionFromHorizontal = -horizontalSigned.mean;
  const correctionFromVertical = -verticalSigned.mean;
  if (
    weakerSupport > 0.12 &&
    Math.abs(correctionFromHorizontal - correctionFromVertical) > 1.5
  ) {
    return {
      angle: 0,
      confidence,
      edgePixelRatio,
      horizontalSupport,
      verticalSupport,
      applied: false,
      reason: "Horizontal and vertical evidence conflicts.",
    };
  }

  if (
    confidence < threshold ||
    Math.abs(correction) < 0.35
  ) {
    return {
      angle: 0,
      confidence,
      edgePixelRatio,
      horizontalSupport,
      verticalSupport,
      applied: false,
      reason:
        confidence < threshold
          ? "Tilt evidence is not confident."
          : "Tilt is outside the conservative correction range.",
    };
  }

  return {
    angle: Math.max(-maximumDegrees, Math.min(maximumDegrees, correction)),
    confidence,
    edgePixelRatio,
    horizontalSupport,
    verticalSupport,
    applied: true,
    reason: "Strong consistent axis evidence.",
  };
}

export async function analyzeOrientedPhotoTilt(
  image: HTMLImageElement,
  options: AutoAlignOptions = {},
): Promise<TiltAnalysis> {
  const scale = Math.min(
    1,
    ANALYSIS_MAX_DIMENSION / Math.max(image.naturalWidth, image.naturalHeight),
  );
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    return {
      angle: 0,
      confidence: 0,
      edgePixelRatio: 0,
      horizontalSupport: 0,
      verticalSupport: 0,
      applied: false,
      reason: "Photo analysis canvas is unavailable.",
    };
  }
  context.drawImage(image, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height).data;
  return estimatePhotoTilt(pixels, width, height, options);
}
