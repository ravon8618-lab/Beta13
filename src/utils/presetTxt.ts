import type {
  AppearanceSettings,
  GenerationMode,
  JobParams,
  LoraOption,
  PresetConfig,
  ResolutionPresetKey,
  SurfaceStyle,
  ThemePalette,
} from "../types";
import { RESOLUTION_PRESETS } from "./h3Math";
import {
  DEFAULT_APPEARANCE,
  isHexLight,
  loadAppearanceSettings,
  normalizeHex,
  THEME_PRESETS,
} from "./themeSystem";

function downloadBlob(filename: string, data: Blob): void {
  const url = URL.createObjectURL(data);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const VALID_MODES: GenerationMode[] = ["t2va", "fl2va", "ref2va", "image"];

const PALETTE_TXT_MAP: Array<{ key: keyof ThemePalette; txtKey: string }> = [
  { key: "bg", txtKey: "color_bg" },
  { key: "surface", txtKey: "color_surface" },
  { key: "surfaceAlt", txtKey: "color_surface_alt" },
  { key: "headerBg", txtKey: "color_header_bg" },
  { key: "border", txtKey: "color_border" },
  { key: "text", txtKey: "color_text" },
  { key: "textMuted", txtKey: "color_text_muted" },
  { key: "accent", txtKey: "color_accent" },
  { key: "accentText", txtKey: "color_accent_text" },
  { key: "progressTrack", txtKey: "color_progress_track" },
  { key: "progressFill", txtKey: "color_progress_fill" },
];

export interface ParsedPresetTxt {
  preset: Partial<PresetConfig>;
  appearance?: AppearanceSettings;
}

export function presetFromJobParams(params: JobParams): PresetConfig {
  let resPreset: ResolutionPresetKey = "draft";
  let customWidth = "768";
  let customHeight = "512";

  if (params.width && params.height) {
    const matched = RESOLUTION_PRESETS.find(
      (r) => r.width === params.width && r.height === params.height
    );
    if (matched) {
      resPreset = matched.key;
    } else {
      resPreset = "custom";
      customWidth = String(params.width);
      customHeight = String(params.height);
    }
  } else if (params.mode === "fl2va" || params.mode === "ref2va") {
    resPreset = "auto";
  } else if (params.mode === "image") {
    resPreset = "sq";
  }

  const loras: LoraOption[] = params.loras?.length
    ? params.loras.map((l) => ({ source: l.source, scale: Number(l.scale ?? 1) }))
    : params.lora
      ? [{ source: params.lora, scale: Number(params.lora_scale ?? 1) }]
      : [];

  return {
    mode: params.mode,
    prompt: params.prompt || "",
    seconds: typeof params.seconds === "number" && Number.isFinite(params.seconds) ? params.seconds : 5,
    resPreset,
    customWidth,
    customHeight,
    seed: String(params.seed_used ?? params.seed ?? -1),
    seedFixed: false,
    steps: params.steps ? String(params.steps) : "",
    guidance: typeof params.guidance === "number" ? String(params.guidance) : "",
    model: params.model ?? "",
    sampler: params.sampler ?? "",
    outputFormat: params.output_format === "frames_zip" ? "frames_zip" : "mp4",
    samples: typeof params.samples === "number" && params.samples >= 1 ? Math.min(4, params.samples) : 1,
    videoShift: params.video_shift != null ? String(params.video_shift) : "",
    audioShift: params.audio_shift != null ? String(params.audio_shift) : "",
    useEndFrame: false,
    loras,
  };
}

export function serializePresetTxt(
  config: PresetConfig,
  appearance?: AppearanceSettings
): string {
  const theme = appearance ?? loadAppearanceSettings();
  const preset = RESOLUTION_PRESETS.find((r) => r.key === config.resPreset);
  const width =
    config.resPreset === "custom"
      ? config.customWidth.trim()
      : preset?.width
        ? String(preset.width)
        : "";
  const height =
    config.resPreset === "custom"
      ? config.customHeight.trim()
      : preset?.height
        ? String(preset.height)
        : "";

  const lines: string[] = [
    "# H3 Studio - Configuração de Geração e Aparência",
    "# Importe este .txt para restaurar parâmetros do modelo, tema, paleta de cores e zoom",
    `mode = ${config.mode}`,
    `model = ${config.model.trim()}`,
    `sampler = ${config.sampler.trim()}`,
    `output_format = ${config.outputFormat === "frames_zip" ? "frames_zip" : "mp4"}`,
    `seconds = ${config.seconds}`,
    `res_preset = ${config.resPreset}`,
    `width = ${width}`,
    `height = ${height}`,
    `steps = ${config.steps.trim()}`,
    `guidance = ${config.guidance.trim()}`,
    `seed = ${config.seed.trim() || "-1"}`,
    `seed_fixed = ${config.seedFixed ? "true" : "false"}`,
    `samples = ${config.samples}`,
    `video_shift = ${config.videoShift.trim()}`,
    `audio_shift = ${config.audioShift.trim()}`,
    `use_end_frame = ${config.useEndFrame ? "true" : "false"}`,
  ];

  const validLoras = config.loras.filter((item) => item.source.trim());
  validLoras.forEach((item, idx) => {
    lines.push(`lora_${idx + 1} = ${item.source.trim()} | ${item.scale}`);
  });

  lines.push("");
  lines.push("# Aparência, paleta de cores e zoom");
  lines.push(`theme_preset = ${theme.presetId}`);
  lines.push(`theme_dark = ${theme.isDark ? "true" : "false"}`);
  lines.push(`theme_surface = ${theme.surfaceStyle}`);
  lines.push(`screen_zoom = ${theme.screenZoom}`);
  lines.push(`font_zoom = ${theme.fontZoom}`);
  for (const { key, txtKey } of PALETTE_TXT_MAP) {
    lines.push(`${txtKey} = ${theme.palette[key]}`);
  }

  lines.push("");
  lines.push("[PROMPT]");
  lines.push(config.prompt);
  lines.push("[/PROMPT]");
  lines.push("");

  return lines.join("\n");
}

export function parsePresetTxt(
  raw: string,
  fallbackAppearance?: AppearanceSettings
): ParsedPresetTxt {
  const normalized = raw.replace(/\r\n/g, "\n");
  const result: Partial<PresetConfig> = {};
  const parsedLoras: LoraOption[] = [];

  const promptBlockMatch = normalized.match(/\[PROMPT\]\n?([\s\S]*?)\n?\[\/PROMPT\]/i);
  const bodyWithoutPrompt = promptBlockMatch
    ? normalized.replace(promptBlockMatch[0], "")
    : normalized;

  if (promptBlockMatch) {
    result.prompt = promptBlockMatch[1].trimEnd();
  }

  let fileWidth = "";
  let fileHeight = "";
  let fileResPreset: ResolutionPresetKey | null = null;

  let hasAppearanceData = false;
  let themePresetId: string | undefined;
  let themeDark: boolean | undefined;
  let themeSurface: SurfaceStyle | undefined;
  let screenZoom: number | undefined;
  let fontZoom: number | undefined;
  const parsedColors: Partial<ThemePalette> = {};

  const colorKeyLookup = new Map(PALETTE_TXT_MAP.map((entry) => [entry.txtKey, entry.key]));

  for (const rawLine of bodyWithoutPrompt.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;

    const sep = line.indexOf("=");
    if (sep <= 0) continue;

    const key = line.slice(0, sep).trim().toLowerCase();
    const val = line.slice(sep + 1).trim();

    if (key === "mode" && VALID_MODES.includes(val as GenerationMode)) {
      result.mode = val as GenerationMode;
    } else if (key === "model") {
      result.model = val;
    } else if (key === "sampler") {
      result.sampler = val;
    } else if (key === "output_format") {
      if (val === "mp4" || val === "frames_zip") {
        result.outputFormat = val;
      }
    } else if (key === "seconds") {
      const n = Number(val);
      if (Number.isFinite(n) && n >= 3 && n <= 15) {
        result.seconds = Math.round(n);
      }
    } else if (key === "res_preset") {
      if (RESOLUTION_PRESETS.some((p) => p.key === val)) {
        fileResPreset = val as ResolutionPresetKey;
      }
    } else if (key === "width") {
      fileWidth = val;
    } else if (key === "height") {
      fileHeight = val;
    } else if (key === "steps") {
      result.steps = val;
    } else if (key === "guidance" || key === "cfg") {
      result.guidance = val;
    } else if (key === "seed") {
      result.seed = val || "-1";
    } else if (key === "seed_fixed") {
      result.seedFixed = val === "true" || val === "1" || val === "sim";
    } else if (key === "samples") {
      const n = Number(val);
      if (Number.isFinite(n) && n >= 1 && n <= 4) {
        result.samples = Math.round(n);
      }
    } else if (key === "video_shift") {
      result.videoShift = val;
    } else if (key === "audio_shift") {
      result.audioShift = val;
    } else if (key === "use_end_frame") {
      result.useEndFrame = val === "true" || val === "1" || val === "sim";
    } else if (key === "prompt" && result.prompt === undefined) {
      result.prompt = val;
    } else if (key === "lora" || /^lora_\d+$/.test(key)) {
      if (!val) continue;
      const [srcPart, scalePart] = val.split("|");
      const source = (srcPart || "").trim();
      if (!source) continue;
      const parsedScale = scalePart !== undefined ? Number(scalePart.trim()) : 1;
      const scale = Number.isFinite(parsedScale)
        ? Math.max(0, Math.min(2, parsedScale))
        : 1;
      parsedLoras.push({ source, scale });
    } else if (key === "theme_preset") {
      if (val) {
        themePresetId = val;
        hasAppearanceData = true;
      }
    } else if (key === "theme_dark") {
      themeDark = val === "true" || val === "1" || val === "sim";
      hasAppearanceData = true;
    } else if (key === "theme_surface") {
      if (val === "solid" || val === "glass" || val === "glossy") {
        themeSurface = val;
        hasAppearanceData = true;
      }
    } else if (key === "screen_zoom" || key === "screen_size") {
      const n = Number(val);
      if (Number.isFinite(n)) {
        screenZoom = Math.max(70, Math.min(130, Math.round(n)));
        hasAppearanceData = true;
      }
    } else if (key === "font_zoom" || key === "font_size") {
      const n = Number(val);
      if (Number.isFinite(n)) {
        fontZoom = Math.max(75, Math.min(140, Math.round(n)));
        hasAppearanceData = true;
      }
    } else if (colorKeyLookup.has(key)) {
      const paletteKey = colorKeyLookup.get(key)!;
      const normalizedHex = normalizeHex(val, "");
      if (normalizedHex) {
        parsedColors[paletteKey] = normalizedHex;
        hasAppearanceData = true;
      }
    }
  }

  if (fileResPreset) {
    result.resPreset = fileResPreset;
  } else if (fileWidth && fileHeight) {
    const wNum = Number(fileWidth);
    const hNum = Number(fileHeight);
    const matched = RESOLUTION_PRESETS.find((r) => r.width === wNum && r.height === hNum);
    result.resPreset = matched ? matched.key : "custom";
  }

  if (fileWidth) result.customWidth = fileWidth;
  if (fileHeight) result.customHeight = fileHeight;
  if (parsedLoras.length > 0 || normalized.includes("lora_")) {
    result.loras = parsedLoras.slice(0, 4);
  }

  let parsedAppearance: AppearanceSettings | undefined;
  if (hasAppearanceData) {
    const basePreset = THEME_PRESETS.find((p) => p.id === themePresetId);
    const baseAppearance = fallbackAppearance ?? DEFAULT_APPEARANCE;
    const basePalette = basePreset ? basePreset.palette : baseAppearance.palette;
    const mergedPalette: ThemePalette = {
      ...basePalette,
      ...parsedColors,
    };
    const isDark =
      themeDark !== undefined
        ? themeDark
        : parsedColors.bg
          ? !isHexLight(mergedPalette.bg)
          : basePreset
            ? basePreset.isDark
            : baseAppearance.isDark;

    parsedAppearance = {
      presetId: themePresetId || (basePreset ? basePreset.id : "custom"),
      isDark,
      surfaceStyle:
        themeSurface ?? (basePreset ? basePreset.surfaceStyle : baseAppearance.surfaceStyle),
      palette: mergedPalette,
      screenZoom: screenZoom ?? baseAppearance.screenZoom,
      fontZoom: fontZoom ?? baseAppearance.fontZoom,
    };
  }

  const hasPresetData =
    result.mode !== undefined ||
    result.prompt !== undefined ||
    result.model !== undefined ||
    parsedLoras.length > 0;

  if (!hasPresetData && !parsedAppearance) {
    throw new Error("O arquivo .txt não contém parâmetros válidos do H3 Studio.");
  }

  return {
    preset: result,
    ...(parsedAppearance ? { appearance: parsedAppearance } : {}),
  };
}

export function downloadPresetTxt(
  config: PresetConfig,
  nameHint?: string,
  appearance?: AppearanceSettings
): void {
  const safeBase = (nameHint || config.model || config.mode || "h3-config")
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36) || "h3-config";
  const content = serializePresetTxt(config, appearance);
  downloadBlob(
    `${safeBase}-config.txt`,
    new Blob([content], { type: "text/plain;charset=utf-8" })
  );
}
