// ============================================================
// SF6 CMD COLOR SYNC (browser)
//
// Color Sync   → one active CMD, material → material slots
// Pattern Sync → same mapping applied to many CMDs
//
// Searchable section anchors (Ctrl+F these tags):
//   @anchor characters
//   @anchor state
//   @anchor dom
//   @anchor helpers
//   @anchor cmd-validation
//   @anchor parse-pipeline
//   @anchor custom-materials
//   @anchor buffer-mutation
//   @anchor sync-engine
//   @anchor palette-duplicate
//   @anchor changes-replace
//   @anchor color-state
//   @anchor freecam-import
//   @anchor color-string-export
//   @anchor export
//   @anchor color-picker
//   @anchor reference-viewer
//   @anchor ui-file-inspector
//   @anchor ui-sync-panels
//   @anchor events-boot
//
// See AGENTS.md for product rules and architecture notes.
// ============================================================

import { buildMaterialPreviewState, previewMaterialId, inactiveSlotBytes, resolvePreviewCommand } from "./lib/material-preview-state.js";
import { createBrowserPreviewPanel } from "./lib/browser-preview-panel.js";
import { createReasyPreviewPanel } from "./lib/reasy-preview-panel.js";
import { createMaterialPreviewPanel } from "./lib/material-preview-panel.js";

import { readCompressedZip as unzipArchive } from "./lib/zip-import.js";
import { createCompressedZip } from "./lib/zip-archive.js";
import {
    colorsOnlyZipFilename,
    discoverEditableCmdTargets,
    findOwningModinfoPath,
    nearestArchiveRoot,
    withOnlyColorsSuffix,
} from "./lib/mod-archive.js";
import {
    colorBackupDateLabel,
    emptyColorBackupManifest,
    isColorBackupPath,
    readColorBackupManifest,
    safeArchiveRelativePath,
    writeColorBackupSnapshots,
} from "./lib/color-backups.js";
import { inspectUsr } from "./lib/usr-parser.js";
import { inspectRsz } from "./lib/rsz-parser.js";
import {
    loadSf6TypeRegistry,
    resolveInstanceTypes,
} from "./lib/type-registry.js";
import { parseRszInstances } from "./lib/rsz-instance-parser.js";
import {
    extractSf6ColorClusters,
    summarizeSf6ColorClusters,
} from "./lib/sf6-colors.js";
import { parseMdfMaterialNames } from "./lib/mdf-materials.js";
import { discoverMaterialDefaultTargets, writeMaterialDefaultColor, writeMaterialDefaultLinearColor, writeMaterialDefaultScalar } from "./lib/material-default-edits.js";
import {
    loadDefaultMdfColorMaterials,
    loadDefaultFileColors,
    loadDefaultMdfFiles,
    mergeMdfColorMaterials,
} from "./lib/default-mdf-materials.js";
import { clusterPartTypes, expectedMaterialParts, planMaterialPartRepair } from "./lib/material-parts.js";
import { attachDefaultFileColors, defaultFileColorsFromClusters, modDefaultFilePath, stockMaterialColors } from "./lib/default-file-colors.js";
import { hairHighlightSources, matchHairHighlights } from "./lib/hair-highlights.js";
import {
    addCustomMaterialCluster,
    placeMaterialClusters,
    extendMaterialClusterColorSlots,
} from "./lib/rsz-instance-writer.js";
import {
    buildSf6ReferenceImages,
    validateReferenceImages,
} from "./lib/sf6-reference-images.js";
import {
    chooseExportFolder,
    clearExportFolder,
    exportFolderName,
    isStaleFileSystemHandleError,
    saveExportFile,
} from "./lib/export-destinations.js";
import {
    cmdRgbaToRuntimeRgba,
    runtimeRgbaToCmdRgba,
} from "./lib/sf6-color-space.js";
import { MAX_FREECAM_COLOR_BYTES, exportCmdColorTransfer, parseFreecamColorTransfer, planFreecamColorImport } from "./lib/freecam-colors.js";
import { cmdColorSlots, normalizeCmdColorParameter } from "./lib/sf6-shader-colors.js";
import {
    SURFACE_KEYS,
    clampSurfaceValue,
    copySurfaceFieldBytes,
    writeSurfaceBytes,
    formatSurfaceState,
    formatSurfaceValue,
    isSurfaceFieldWritable,
    readSurfaceField,
    surfaceFieldBytesDiffer,
    surfaceLabel,
    surfaceRange,
    surfaceRuntimeName,
    surfaceStatesEqual,
    syncSurfaceModels,
    writeSurfaceField,
} from "./lib/sf6-surface.js";


// ============================================================
// @anchor characters
// CHARACTERS
// ============================================================

const SF6_CHARACTERS = {
    esf001: "Ryu",
    esf002: "Luke",
    esf003: "Kimberly",
    esf004: "Chun-Li",
    esf005: "Manon",
    esf006: "Zangief",
    esf007: "JP",
    esf008: "Dhalsim",
    esf009: "Cammy",
    esf010: "Ken",
    esf011: "Dee Jay",
    esf012: "Lily",
    esf013: "A.K.I",
    esf014: "Rashid",
    esf015: "Blanka",
    esf016: "Juri",
    esf017: "Marisa",
    esf018: "Guile",
    esf019: "Ed",
    esf020: "E. Honda",
    esf021: "Jamie",
    esf022: "Akuma",
    esf025: "Sagat",
    esf026: "M. Bison",
    esf027: "Terry",
    esf028: "Mai",
    esf029: "Elena",
    esf030: "C.Viper",
    esf031: "Alex",
    esf032: "Ingrid",
    esf033: "Yasmine",
    esf034: "Arjun",
};


const CMD_NAME_RE =
    /^esf(?<esf>\d{3})_(?<costume>\d{3})_cmd_(?:(?<variant>ex|dx)_)?(?<palette>\d{3})\.user\.(?<version>\d+)$/i;
const CMD_VARIANT_ORDER = { standard: 0, ex: 1, dx: 2 };
// Everything is held in browser memory (the ZIP, its unpacked files and later the export), so
// these stay well under what a desktop tab can allocate. The unpacked size is read from the ZIP
// directory before anything is inflated.
const MAX_MOD_ZIP_BYTES = 1024 * 1024 * 1024;
const MAX_MOD_UNPACKED_BYTES = 3 * 1024 * 1024 * 1024;
const formatGiB = bytes => `${Number((bytes / (1024 ** 3)).toFixed(1))} GiB`;
const SURPRISE_PRESETS = [
    // `sample` is only the chip's preview strip; the colors come from createSurpriseRoll.
    { id: "random", label: "Random", sample: "#e5484d, #f5a524, #46a758, #3e63dd, #8e4ec6" },
    { id: "light", label: "Light", sample: "#f6d9c4, #d8efc9, #cfe6f5, #e3d2f2" },
    { id: "dark", label: "Dark", sample: "#3a1620, #1f3322, #14283d, #2e1d45" },
    { id: "pastel", label: "Pastel", sample: "#f7c6d0, #fbe3b5, #c5ebd3, #c3d9f7, #dcc8f3" },
    { id: "neon", label: "Neon", sample: "#ff2bd6, #fff200, #00ff85, #00e5ff, #7a2bff" },
    { id: "warm", label: "Warm", sample: "#d6336c, #e8590c, #f59f00, #ffd43b" },
    { id: "cool", label: "Cool", sample: "#12b886, #15aabf, #228be6, #7048e8" },
];
const SURPRISE_DEFAULTS = {
    preset: "random",
    intensity: 1,
    targetMode: "material",
    targets: [],
};


// ============================================================
// @anchor state
// STATE
// ============================================================

const state = {
    files: [],
    rejectedFiles: [],

    detectedEsfId: null,
    detectedCharacterName: null,
    detectedCostume: null,

    cmdEntries: [],
    activeCmdIndex: 0,

    colorClusters: [],
    // Material expansion is a workspace view preference, shared as the user
    // moves between loaded CMD palettes.
    openClusterNames: new Set(),
    surpriseSnapshots: new Map(),
    surpriseConfig: {
        ...SURPRISE_DEFAULTS,
        targets: [],
    },

    inspectorDirty: false,

    referenceImages: [],
    referenceImageIndex: 0,
    referenceLoading: false,
    referenceMinimized: false,
    referenceWidth: null,

    screenshotFile: null,
    screenshotObjectUrl: null,
    screenshotZipName: null,
    // When CMDs came from a mod archive, retain every original entry so ZIP
    // export only changes the edited CMDs and modinfo.ini.
    importedMod: null,
    rememberedColorLibraryFile: null,
    customMdfMaterials: [],
    // Which costume part each colorable material belongs to (lib/material-parts.js).
    expectedMaterialParts: expectedMaterialParts(),
    // Highlight data of the costume's hair materials (lib/hair-highlights.js).
    hairHighlights: new Map(),
    // What slots a color leaves off show in game (lib/default-file-colors.js).
    defaultFileColors: null,
    stockMaterialColors: null,
    customMaterialMappings: [],
    materialDefaultTargets: [],
    materialDefaultBuffers: new Map(),

    syncMode: "color", // "color" | "pattern" | "duplicate"

    // Color Sync: one active CMD
    colorSync: {
        sourceMaterial: "",
        sourceSlotIndex: 0,
        targetMaterial: "",
        targetSlotIndexes: [],
        copySurface: false,
    },

    // Pattern Sync: multi-CMD, same mapping
    patternSync: {
        sourceMaterial: "",
        sourceSlotIndex: 0,
        targetMaterial: "",
        targetSlotIndexes: [],
        targetCmdIndexes: [],
        copySurface: false,
    },

    // Duplicate Palette: one complete palette into the other loaded CMDs.
    // Standard, EX and DX palettes can each be a source or a target.
    // scopeMode "selected" narrows the copy to scopeSlots instead of the
    // whole palette.
    paletteDuplicate: {
        sourceCmdIndex: null,
        targetCmdIndexes: [],
        scopeMode: "all",
        scopeSlots: [],
        undo: null,
        copySurface: false,
    },
};

let typeRegistry = null;

const colorPickerState = {
    open: false,
    anchor: null,
    rgba: [255, 255, 255, 255],
    originalRgba: [255, 255, 255, 255],
    onChange: null,
    onClose: null,
    savedBounds: null,
    hsv: { h: 0, s: 0, v: 1 },
    draggingSv: false,
    draggingWindow: false,
    resizingWindow: false,
    dragOffsetX: 0,
    dragOffsetY: 0,
    // Color a run of Surprise rolls started from, and the last rolled result.
    surpriseBase: null,
    surpriseLast: null,
};

const duplicateScopeState = {
    expandedMaterials: new Set(),
};

const surpriseMenuState = {
    open: false,
    anchor: null,
    cluster: null,
    targetPickerOpen: false,
    targetListCollapsed: false,
    resetMenuOpen: false,
    expandedMaterials: new Set(),
};


// ============================================================
// @anchor dom
// DOM
// ============================================================

const dropZone = document.querySelector("#drop-zone");
const fileInput = document.querySelector("#file-input");
const zipImportProgress = document.querySelector("#zip-import-progress");
const zipImportProgressLabel = document.querySelector("#zip-import-progress-label");
const zipImportProgressBar = document.querySelector("#zip-import-progress-bar");
const colorLibraryPanel = document.querySelector("#color-library-panel");
const colorLibraryHeading = document.querySelector("#color-library-heading");
const colorLibraryDetection = document.querySelector("#color-library-detection");
const colorLibraryTargetField = document.querySelector("#color-library-target-field");
const colorLibraryTargetSelect = document.querySelector("#color-library-target");
const colorLibraryInput = document.querySelector("#color-library-input");
const colorLibraryDropZone = document.querySelector("#color-library-drop-zone");
const rememberColorLibraryInput = document.querySelector("#remember-color-library");
const rememberColorLibraryField = document.querySelector("#remember-color-library-field");
const forgetColorLibraryButton = document.querySelector("#forget-color-library");
const colorLibraryOptions = document.querySelector("#color-library-options");
const parserPanel = document.querySelector("#parser-panel");
const parserStatus = document.querySelector("#parser-status");
const dxReferenceWarning = document.querySelector("#dx-reference-warning");
const fileSummary = document.querySelector("#file-summary");
const fileList = document.querySelector("#file-list");
const unloadAllCmdsBtn = document.querySelector("#unload-all-cmds");
const colorBackupPanel = document.querySelector("#color-backup-panel");
const colorBackupCount = document.querySelector("#color-backup-count");
const colorBackupList = document.querySelector("#color-backup-list");
const colorBackupStatus = document.querySelector("#color-backup-status");
const additionalFileOptions = document.querySelector("#additional-file-options");
const detectedCharacter = document.querySelector("#detected-character");
const colorPanel = document.querySelector("#color-panel");
const clusterInspector = document.querySelector("#cluster-inspector");
const outputPanel = document.querySelector("#output-panel");
const buildButton = document.querySelector("#build-button");
const exportCmdButton = document.querySelector("#export-cmd-button");
const exportColorsZipButton = document.querySelector("#export-colors-zip-button");
const buildStatus = document.querySelector("#build-status");
const exportCmdStatus = document.querySelector("#export-cmd-status");
const zipExportProgress = document.querySelector("#zip-export-progress");
const zipExportProgressLabel = document.querySelector("#zip-export-progress-label");
const zipExportProgressTrack = document.querySelector("#zip-export-progress-track");
const zipExportProgressBar = document.querySelector("#zip-export-progress-bar");
const applyStatus = document.querySelector("#apply-status");
const cmdExportFolderName = document.querySelector("#cmd-export-folder-name");
const zipExportFolderName = document.querySelector("#zip-export-folder-name");
const chooseCmdExportFolderBtn = document.querySelector("#choose-cmd-export-folder");
const clearCmdExportFolderBtn = document.querySelector("#clear-cmd-export-folder");
const chooseZipExportFolderBtn = document.querySelector("#choose-zip-export-folder");
const clearZipExportFolderBtn = document.querySelector("#clear-zip-export-folder");
const replaceDuplicateExportsInput = document.querySelector("#replace-duplicate-exports");
const modTargetDialog = document.querySelector("#mod-target-dialog");
const modTargetList = document.querySelector("#mod-target-list");
const modTargetCancel = document.querySelector("#mod-target-cancel");

const activeCmdSelect = document.querySelector("#active-cmd-select");
const colorSyncActiveCmdSelect = document.querySelector("#color-sync-active-cmd");
const patternSyncActiveCmdSelect = document.querySelector("#pattern-sync-active-cmd");
const duplicateSourceCmdSelect = document.querySelector("#duplicate-source-cmd");
const duplicatePaletteUndoBtn = document.querySelector("#undo-duplicate-palette");
const duplicateScopeSummary = document.querySelector("#duplicate-scope-summary");
const duplicateScopeList = document.querySelector("#duplicate-scope-list");
const duplicateScopeSelectAll = document.querySelector("#duplicate-scope-select-all");
const duplicateScopeSelectNone = document.querySelector("#duplicate-scope-select-none");
const replaceActiveCmdSelect = document.querySelector("#replace-active-cmd");
const cmdInspectorControls = document.querySelector("#cmd-inspector-controls");
const multiCmdInspectorNotice = document.querySelector("#multi-cmd-inspector-notice");
const inspectorToolbar = document.querySelector("#inspector-toolbar");
const expandAllClustersBtn = document.querySelector("#expand-all-clusters");
const collapseAllClustersBtn = document.querySelector("#collapse-all-clusters");
const saveCmdInspectorBtn = document.querySelector("#save-cmd-inspector");
const discardCmdInspectorBtn = document.querySelector("#discard-cmd-inspector");
const cmdInspectorDirtyIndicator = document.querySelector("#cmd-inspector-dirty-indicator");

const currentChangesPanel = document.querySelector("#current-changes-panel");
const currentChangesList = document.querySelector("#current-changes-list");
const currentChangesEmpty = document.querySelector("#current-changes-empty");
const revertAllChangesBtn = document.querySelector("#revert-all-changes");
const saveColorStateBtn = document.querySelector("#save-color-state");
const loadColorStateBtn = document.querySelector("#load-color-state");
const colorStateFileInput = document.querySelector("#color-state-file");
const colorStateStatus = document.querySelector("#color-state-status");
const freecamInput = document.querySelector("#freecam-color-text");
const freecamPasteBtn = document.querySelector("#paste-freecam-colors");
const freecamPreviewBtn = document.querySelector("#preview-freecam-colors");
const freecamFileBtn = document.querySelector("#load-freecam-colors");
const freecamFileInput = document.querySelector("#freecam-color-file");
const freecamPreview = document.querySelector("#freecam-color-preview");
const freecamApplyBtn = document.querySelector("#apply-freecam-colors");
const freecamUndoBtn = document.querySelector("#undo-freecam-colors");
const freecamStatus = document.querySelector("#freecam-color-status");
let freecamImport = null;
let freecamUndo = null;
const colorStringGenerateBtn = document.querySelector("#generate-color-string");
const colorStringCopyBtn = document.querySelector("#copy-color-string");
const colorStringOutput = document.querySelector("#color-string-output");
const colorStringStatus = document.querySelector("#color-string-status");
let colorStringExport = null;

const colorReplacePanel = document.querySelector("#color-replace-panel");
const replaceFindColorInput = document.querySelector("#replace-find-color");
const replaceNewColorInput = document.querySelector("#replace-new-color");
const replaceFindPicker = document.querySelector("#replace-find-picker");
const replaceNewPicker = document.querySelector("#replace-new-picker");
const replaceFindName = document.querySelector("#replace-find-name");
const replaceNewName = document.querySelector("#replace-new-name");
const replaceFindSwatch = document.querySelector("#replace-find-swatch");
const replaceNewSwatch = document.querySelector("#replace-new-swatch");
const replaceColorButton = document.querySelector("#replace-color-button");
const replaceColorStatus = document.querySelector("#replace-color-status");
const replaceColorResults = document.querySelector("#replace-color-results");

const modNameInput = document.querySelector("#mod-name");
const modDescriptionInput = document.querySelector("#mod-description");
const modAuthorInput = document.querySelector("#mod-author");
const zipFileNameInput = document.querySelector("#zip-file-name");
const zipFileNameField = zipFileNameInput?.closest("label");
const zipTargetReminder = document.querySelector("#zip-target-reminder");
const includeColorBackupsInput = document.querySelector("#include-color-backups");
const includeUneditedColorsInput = document.querySelector("#include-unedited-colors");
// The user's own choice for color backups (off unless they turned it on). An imported ZIP that
// already carries backups shows the option on, without changing this saved choice.
let colorBackupsPreference = false;

const screenshotDropZone = document.querySelector("#screenshot-drop-zone");
const screenshotFileInput = document.querySelector("#screenshot-file");
const screenshotPreviewWrap = document.querySelector("#screenshot-preview-wrap");
const screenshotPreview = document.querySelector("#screenshot-preview");
const screenshotStatus = document.querySelector("#screenshot-status");

const referenceViewer = document.querySelector("#reference-viewer");
const referenceViewerShell = document.querySelector("#reference-viewer-shell");
const referenceViewerImageWrap = document.querySelector("#reference-viewer-image-wrap");
const referenceViewerImage = document.querySelector("#reference-viewer-image");
const referenceViewerLabel = document.querySelector("#reference-viewer-label");
const referenceViewerCredit = document.querySelector("#reference-viewer-credit");
const referenceViewerCount = document.querySelector("#reference-viewer-count");
const referenceViewerPrev = document.querySelector("#reference-viewer-prev");
const referenceViewerNext = document.querySelector("#reference-viewer-next");
const referenceViewerMinimize = document.querySelector("#reference-viewer-minimize");
const referenceViewerRestore = document.querySelector("#reference-viewer-restore");
const referenceViewerAdd = document.querySelector("#reference-viewer-add");
const referenceViewerAddUrl = document.querySelector("#reference-viewer-add-url");
const referenceViewerUrlForm = document.querySelector("#reference-viewer-url-form");
const referenceViewerUrlInput = document.querySelector("#reference-viewer-url-input");
const referenceViewerUrlLoad = document.querySelector("#reference-viewer-url-load");
const referenceViewerUrlStatus = document.querySelector("#reference-viewer-url-status");
const referenceViewerResize = document.querySelector("#reference-viewer-resize");
const referenceImageInput = document.querySelector("#reference-image-input");
const parsedDataDetails = document.querySelector("#parsed-data-details");
const sectionRail = document.querySelector(".section-rail");
const sectionRailLinks = [...document.querySelectorAll("[data-section-target]")];

const UI_STATE_KEY = "sf6-color-sync-ui-v1";

const customColorPicker = document.querySelector("#custom-color-picker");
const colorPickerSv = document.querySelector("#color-picker-sv");
const colorPickerSvCursor = document.querySelector("#color-picker-sv-cursor");
const colorPickerHue = document.querySelector("#color-picker-hue");
const colorPickerPreview = document.querySelector("#color-picker-preview");
const colorPickerHex = document.querySelector("#color-picker-hex");
const colorPickerR = document.querySelector("#color-picker-r");
const colorPickerG = document.querySelector("#color-picker-g");
const colorPickerB = document.querySelector("#color-picker-b");
const colorPickerA = document.querySelector("#color-picker-a");
const colorPickerOriginalSwatch = document.querySelector("#color-picker-original-swatch");
const colorPickerOriginalHex = document.querySelector("#color-picker-original-hex");
const colorPickerOriginalName = document.querySelector("#color-picker-original-name");
const colorPickerOriginalRestore = document.querySelector("#color-picker-original-restore");
const colorPickerSurpriseStyles = document.querySelector("#color-picker-surprise-styles");
const colorPickerSurpriseStrength = document.querySelector("#color-picker-surprise-strength");
const colorPickerSurpriseValue = document.querySelector("#color-picker-surprise-value");
const colorPickerSurpriseRoll = document.querySelector("#color-picker-surprise-roll");
const colorPickerRuntimeSwatch = document.querySelector("#color-picker-runtime-swatch");
const colorPickerRuntimeHex = document.querySelector("#color-picker-runtime-hex");
const colorPickerRuntimeName = document.querySelector("#color-picker-runtime-name");
const colorPickerRuntimePaste = document.querySelector("#color-picker-runtime-paste");
const colorPickerRuntimeInfo = document.querySelector(".color-picker-runtime-info");
const colorPickerRuntimeTooltip = document.querySelector("#color-picker-runtime-tooltip");
const colorPickerResetLayout = document.querySelector("#color-picker-reset-layout");
const colorPickerResize = document.querySelector("#color-picker-resize");
const surpriseMenu = document.querySelector("#surprise-menu");
const surpriseMenuSummary = document.querySelector("#surprise-menu-summary");
const surpriseMenuClose = document.querySelector("#surprise-menu-close");
const surprisePresetGrid = document.querySelector("#surprise-preset-grid");
const surpriseIntensity = document.querySelector("#surprise-intensity");
const surpriseIntensityValue = document.querySelector("#surprise-intensity-value");
const surpriseTargetSummary = document.querySelector("#surprise-target-summary");
const surpriseEditTargets = document.querySelector("#surprise-edit-targets");
const surpriseTargetPicker = document.querySelector("#surprise-target-picker");
const surpriseTargetListToggle = document.querySelector("#surprise-target-list-toggle");
const surpriseTargetList = document.querySelector("#surprise-target-list");
const surpriseTargetSelectAll = document.querySelector("#surprise-target-select-all");
const surpriseTargetSelectNone = document.querySelector("#surprise-target-select-none");
const surpriseApply = document.querySelector("#surprise-apply");
const surpriseResetGroup = document.querySelector("#surprise-reset-group");
const surpriseResetColors = document.querySelector("#surprise-reset-colors");
const surpriseResetMore = document.querySelector("#surprise-reset-more");
const surpriseResetMenu = document.querySelector("#surprise-reset-menu");
const surpriseResetAll = document.querySelector("#surprise-reset-all");
const surpriseResetSettings = document.querySelector("#surprise-reset-settings");


// ============================================================
// @anchor helpers
// HELPERS
// ============================================================

function formatBytes(size) {
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / 1024 / 1024).toFixed(2)} MB`;
}

function clampByte(n) {
    return Math.max(0, Math.min(255, Math.round(Number(n) || 0)));
}

function rgbaToHexString(rgba) {
    return (
        "#"
        + rgba
            .map(v => clampByte(v).toString(16).padStart(2, "0").toUpperCase())
            .join("")
    );
}

function parseRgbaHex(value) {
    let hex = String(value ?? "").trim().replace(/^#/, "");
    if (hex.length === 6) hex += "FF";
    if (!/^[0-9a-fA-F]{8}$/.test(hex)) return null;
    return [
        Number.parseInt(hex.slice(0, 2), 16),
        Number.parseInt(hex.slice(2, 4), 16),
        Number.parseInt(hex.slice(4, 6), 16),
        Number.parseInt(hex.slice(6, 8), 16),
    ];
}

function rgbaAtOffset(buffer, offset) {
    const bytes = new Uint8Array(buffer, offset, 4);
    return [bytes[0], bytes[1], bytes[2], bytes[3]];
}

function slotRgba(slot) {
    if (slot?.enabled === false && Array.isArray(slot?.mdfFallbackRgba)) {
        return slot.mdfFallbackRgba.slice();
    }
    if (!slot?.color) return null;
    return [slot.color.r, slot.color.g, slot.color.b, slot.color.a];
}

function slotHex(slot) {
    const rgba = slotRgba(slot);
    return rgba ? rgbaToHexString(rgba) : null;
}

function isSlotEnabled(slot) {
    return slot?.enabled !== false;
}

function isSlotEditable(slot) {
    return (
        slot
        && !slot.error
        && slot.color
        && Number.isInteger(slot.color.absoluteOffset)
        && !slot.materialEditBlockedReason
    );
}

function describeColorName(rgba) {
    if (!rgba) return "unknown";

    const [r, g, b, a = 255] = rgba;
    if (a <= 8) return "transparent";

    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const d = max - min;
    const l = (max + min) / 2;
    const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));

    if (s < 0.08) {
        if (l < 0.08) return "black";
        if (l < 0.22) return "near black";
        if (l < 0.38) return "dark gray";
        if (l < 0.62) return "gray";
        if (l < 0.82) return "light gray";
        if (l < 0.94) return "off white";
        return "white";
    }

    let h = 0;
    if (d !== 0) {
        if (max === rn) h = ((gn - bn) / d) % 6;
        else if (max === gn) h = (bn - rn) / d + 2;
        else h = (rn - gn) / d + 4;
        h *= 60;
        if (h < 0) h += 360;
    }

    let hueName = "color";
    if (h < 15 || h >= 345) hueName = "red";
    else if (h < 40) hueName = "orange";
    else if (h < 65) hueName = "yellow";
    else if (h < 150) hueName = "green";
    else if (h < 190) hueName = "teal";
    else if (h < 230) hueName = "blue";
    else if (h < 270) hueName = "indigo";
    else if (h < 310) hueName = "purple";
    else hueName = "pink";

    if (s > 0.55 && l > 0.28 && l < 0.72) {
        if (hueName === "orange" && h < 30) return "vermilion";
        if (hueName === "yellow" && h > 50) return "gold";
        if (hueName === "blue" && h > 200) return "azure";
        if (hueName === "teal") return "teal";
        if (hueName === "green" && h < 100) return "lime";
    }

    let tone = "";
    if (l < 0.22) tone = "very dark ";
    else if (l < 0.38) tone = "dark ";
    else if (l > 0.82) tone = "pale ";
    else if (l > 0.68) tone = "light ";

    if (s < 0.25) tone = `muted ${tone}`.trim() + " ";
    else if (s > 0.75 && l > 0.25 && l < 0.7) tone = `vivid ${tone}`.trim() + " ";

    return `${tone}${hueName}`.replace(/\s+/g, " ").trim();
}

function formatSlotLabel(slot, { includeName = true } = {}) {
    const hex = slotHex(slot) ?? "--------";
    const name = describeColorName(slotRgba(slot));
    const base = slot?.runtimeName ?? "Unknown";
    if (!includeName) return `${base} · ${hex}`;
    return `${base} · ${name} · ${hex}`;
}

function cmdDisplayName(cmd) {
    const meta = cmd.metadata;
    const variant = meta.variant === "standard" ? "" : ` ${meta.variant.toUpperCase()}`;
    return (
        `${meta.characterName} C${meta.costumeNumber}`
        + ` - Color ${meta.paletteNumber}${variant}`
    );
}

function cmdShortName(cmd) {
    const meta = cmd.metadata;
    const variant = meta.variant === "standard" ? "" : `${meta.variant} `;
    return `Color ${variant}${meta.paletteNumber}`;
}

function loadUiState() {
    try {
        const raw = localStorage.getItem(UI_STATE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
        return {};
    }
}

function saveUiState(patch) {
    try {
        const next = {
            ...loadUiState(),
            ...patch,
        };
        localStorage.setItem(UI_STATE_KEY, JSON.stringify(next));
    } catch {
        // ignore quota / private mode
    }
}

function normalizeSurpriseConfig(saved) {
    const source = saved && typeof saved === "object" ? saved : {};
    const preset = SURPRISE_PRESETS.some(option => option.id === source.preset)
        ? source.preset
        : SURPRISE_DEFAULTS.preset;
    const intensity = Number.isFinite(source.intensity)
        ? Math.max(0, Math.min(1, Number(source.intensity)))
        : SURPRISE_DEFAULTS.intensity;
    // Targeting belongs to the currently loaded CMD set. Never restore it
    // across a page refresh, where the material layout may be unrelated.
    return { preset, intensity, targetMode: SURPRISE_DEFAULTS.targetMode, targets: [] };
}

function saveSurpriseConfig() {
    saveUiState({
        surpriseConfig: {
            preset: state.surpriseConfig.preset,
            intensity: state.surpriseConfig.intensity,
        },
    });
}

function resetSurpriseTargeting() {
    state.surpriseConfig.targetMode = SURPRISE_DEFAULTS.targetMode;
    state.surpriseConfig.targets = [];
    surpriseMenuState.targetPickerOpen = false;
    surpriseMenuState.resetMenuOpen = false;
    surpriseMenuState.expandedMaterials.clear();
}

function applyPersistedUiState() {
    const saved = loadUiState();

    state.surpriseConfig = normalizeSurpriseConfig(saved.surpriseConfig);
    if (typeof saved.surpriseTargetListCollapsed === "boolean") {
        surpriseMenuState.targetListCollapsed = saved.surpriseTargetListCollapsed;
    }

    if (typeof saved.referenceMinimized === "boolean") {
        state.referenceMinimized = saved.referenceMinimized;
    }
    if (Number.isFinite(saved.referenceWidth)) {
        state.referenceWidth = Math.max(180, Math.min(640, saved.referenceWidth));
    }
    if (parsedDataDetails && typeof saved.parsedDataOpen === "boolean") {
        parsedDataDetails.open = saved.parsedDataOpen;
    }
    if (additionalFileOptions && typeof saved.additionalFileOptionsOpen === "boolean") {
        additionalFileOptions.open = saved.additionalFileOptionsOpen;
    }
    if (replaceDuplicateExportsInput && typeof saved.replaceDuplicateExports === "boolean") {
        replaceDuplicateExportsInput.checked = saved.replaceDuplicateExports;
    }
    if (includeColorBackupsInput) {
        // Off unless the user turned it on; a saved choice is kept either way.
        colorBackupsPreference = typeof saved.includeColorBackups === "boolean"
            ? saved.includeColorBackups
            : false;
        includeColorBackupsInput.checked = colorBackupsPreference;
    }
    if (includeUneditedColorsInput) {
        includeUneditedColorsInput.checked = saved.includeUneditedColors === true;
    }
    const pickerBounds = saved.colorPickerBounds;
    if (
        pickerBounds
        && Number.isFinite(pickerBounds.left)
        && Number.isFinite(pickerBounds.top)
        && Number.isFinite(pickerBounds.width)
        && Number.isFinite(pickerBounds.height)
    ) {
        colorPickerState.savedBounds = { ...pickerBounds };
    }
}

/**
 * Exporting without color backups deletes the backup_colors entries an imported ZIP already
 * has, which shifts archive positions (Fluffy needs a reinstall then). So a ZIP that already
 * carries backups shows the option on; otherwise it follows the user's saved choice.
 */
function syncColorBackupOptionForImport(entries, modRoot) {
    if (!includeColorBackupsInput) return;
    const root = String(modRoot || "").toLowerCase();
    const hasBackups = Object.keys(entries ?? {}).some(path => path.toLowerCase().startsWith(root) && isColorBackupPath(path));
    includeColorBackupsInput.checked = hasBackups || colorBackupsPreference;
}

function jumpToSelector(selector) {
    const el = document.querySelector(selector);
    if (!el) return;
    el.classList.remove("hidden");
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    el.classList.add("section-flash");
    setTimeout(() => el.classList.remove("section-flash"), 1200);
}

function screenshotZipEntryName(file) {
    const original = (file?.name || "screenshot.png").replace(/\\/g, "/").split("/").pop();
    const cleaned = original.replace(/[<>:"/\\|?*\x00-\x1f]+/g, "_");
    if (/^screenshot-/i.test(cleaned)) return cleaned;
    return `screenshot-${cleaned}`;
}

function sectionRailTarget(link) {
    return document.querySelector(link?.dataset?.sectionTarget || "");
}

function updateSectionRailAvailability() {
    sectionRailLinks.forEach(link => {
        const target = sectionRailTarget(link);
        const unavailable = !target || target.classList.contains("hidden");
        link.classList.toggle("is-disabled", unavailable);
        link.setAttribute("aria-disabled", String(unavailable));
        if (unavailable) link.setAttribute("tabindex", "-1");
        else link.removeAttribute("tabindex");
    });
}

function updateActiveSectionRailLink() {
    const available = sectionRailLinks
        .map(link => ({ link, target: sectionRailTarget(link) }))
        .filter(item => item.target && !item.target.classList.contains("hidden"))
        .sort((a, b) => a.target.offsetTop - b.target.offsetTop);
    if (!available.length) return;

    const marker = window.innerHeight * 0.32;
    let active = available[0];
    for (const item of available) {
        if (item.target.getBoundingClientRect().top <= marker) active = item;
        else break;
    }
    sectionRailLinks.forEach(link => {
        const selected = link === active.link;
        link.classList.toggle("is-active", selected);
        if (selected) link.setAttribute("aria-current", "location");
        else link.removeAttribute("aria-current");
    });
}

function jumpToAvailableSection(link) {
    const target = sectionRailTarget(link);
    if (!target || target.classList.contains("hidden")) return false;
    target.scrollIntoView({ behavior: "auto", block: "start" });
    updateActiveSectionRailLink();
    target.classList.remove("section-flash");
    requestAnimationFrame(() => target.classList.add("section-flash"));
    setTimeout(() => target.classList.remove("section-flash"), 1200);
    return true;
}

function isSectionShortcutBlocked(event) {
    if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return true;
    if (!/^[1-5]$/.test(event.key)) return true;
    if (!customColorPicker?.classList.contains("hidden")) return true;
    return Boolean(event.target?.closest?.(
        "input, textarea, select, button, [contenteditable='true'], [role='textbox'], [role='listbox']",
    ));
}

function bindSectionRail() {
    if (!sectionRail) return;
    sectionRailLinks.forEach(link => {
        link.addEventListener("click", event => {
            event.preventDefault();
            jumpToAvailableSection(link);
        });
    });
    document.addEventListener("keydown", event => {
        if (isSectionShortcutBlocked(event)) return;
        const link = sectionRailLinks.find(item => item.getAttribute("aria-keyshortcuts") === event.key);
        if (!link || !jumpToAvailableSection(link)) return;
        event.preventDefault();
    });

    let scrollFrame = 0;
    const scheduleActiveUpdate = () => {
        if (scrollFrame) return;
        scrollFrame = requestAnimationFrame(() => {
            scrollFrame = 0;
            updateSectionRailAvailability();
            updateActiveSectionRailLink();
        });
    };
    window.addEventListener("scroll", scheduleActiveUpdate, { passive: true });
    window.addEventListener("resize", scheduleActiveUpdate);
    new MutationObserver(scheduleActiveUpdate).observe(document.querySelector("main"), {
        attributes: true,
        attributeFilter: ["class"],
        subtree: true,
    });
    updateSectionRailAvailability();
    updateActiveSectionRailLink();
}

function zipEntryBaseName(path) {
    return String(path || "").replace(/\\/g, "/").split("/").pop();
}

function zipEntryDirectory(path) {
    const normalized = String(path || "").replace(/\\/g, "/");
    const slash = normalized.lastIndexOf("/");
    return slash >= 0 ? normalized.slice(0, slash + 1) : "";
}

function imageMimeType(path) {
    if (/\.png$/i.test(path)) return "image/png";
    if (/\.jpe?g$/i.test(path)) return "image/jpeg";
    if (/\.webp$/i.test(path)) return "image/webp";
    return "application/octet-stream";
}

function parseModinfoValue(text, key) {
    const match = String(text || "").match(new RegExp(`^\\s*${key}\\s*=\\s*(.*)$`, "im"));
    return match ? match[1].trim() : "";
}

function buildModinfo(text, { name, description, author, screenshot }) {
    const values = { name, description, author, screenshot };
    const seen = new Set();
    const lines = String(text || "").replace(/^\uFEFF/, "").split(/\r?\n/);
    const output = lines.map(line => {
        const match = line.match(/^(\s*)(name|description|author|screenshot)\s*=/i);
        if (!match) return line;
        const key = match[2].toLowerCase();
        seen.add(key);
        return `${match[1]}${key}=${values[key] || ""}`;
    });
    for (const key of ["name", "description", "author", "screenshot"]) {
        if (!seen.has(key) && values[key]) output.push(`${key}=${values[key]}`);
    }
    return `${output.filter((line, index, all) => line || index < all.length - 1).join("\n").replace(/\n+$/, "")}\n`;
}

const statusHideTimers = new WeakMap();

function showStatus(el, kind, text) {
    if (!el) return;
    const existingTimer = statusHideTimers.get(el);
    if (existingTimer) clearTimeout(existingTimer);
    statusHideTimers.delete(el);
    el.classList.remove("hidden", "good", "warn", "bad");
    el.classList.add("status-box");
    if (kind) el.classList.add(kind);
    el.textContent = text;
}

function hideStatus(el) {
    if (!el) return;
    const existingTimer = statusHideTimers.get(el);
    if (existingTimer) clearTimeout(existingTimer);
    statusHideTimers.delete(el);
    el.classList.add("hidden");
    el.textContent = "";
}

function showTemporaryStatus(el, kind, text, duration = 12000) {
    showStatus(el, kind, text);
    const timer = setTimeout(() => {
        if (statusHideTimers.get(el) !== timer) return;
        hideStatus(el);
    }, duration);
    statusHideTimers.set(el, timer);
}

function revealExportStatus(el) {
    revealStatus(el);
}

function revealStatus(el) {
    if (!el) return;
    requestAnimationFrame(() => {
        el.scrollIntoView({
            behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
            block: "center",
        });
    });
}

function listExportNames(items) {
    const names = items.map(item => `“${item.filename}”`);
    if (names.length <= 2) return names.join(" and ");
    return `${names.slice(0, 2).join(", ")}, and ${names.length - 2} more`;
}

function describeCmdExport(exported) {
    const saved = exported.filter(item => item.mode === "folder");
    const downloaded = exported.filter(item => item.mode === "download");
    const parts = [];

    if (saved.length) {
        const folders = [...new Set(saved.map(item => item.folderName))]
            .map(name => `“${name}”`)
            .join(" and ");
        parts.push(`saved ${saved.length} modified CMD file${saved.length === 1 ? "" : "s"} to ${folders}`);
    }
    if (downloaded.length) {
        parts.push(`sent ${downloaded.length} modified CMD file${downloaded.length === 1 ? "" : "s"} to browser downloads`);
    }

    const renamed = saved.filter(item => item.renamed);
    const replaced = saved.filter(item => item.replaced);
    const replaceFailed = saved.filter(item => item.replaceFailed);
    let message = `${parts.join(" and ")}.`;
    if (renamed.length) {
        message += replaceFailed.length
            ? ` The existing target could not be replaced, so the export was saved as ${listExportNames(renamed)} in the same folder.`
            : ` Renamed to ${listExportNames(renamed)} to avoid replacing an existing file.`;
    }
    if (replaced.length) message += ` Replaced existing ${listExportNames(replaced)}.`;
    if (downloaded.some(item => item.folderReset)) {
        message += " The saved export folder or target file changed on disk, so the folder was forgotten; choose it again to restore direct saving.";
    }
    return message.charAt(0).toUpperCase() + message.slice(1);
}

function describeZipExport(result) {
    const { destination } = result;
    const fileCount = result.exported.length;
    const fileLabel = `${fileCount} CMD file${fileCount === 1 ? "" : "s"}`;
    const zipLabel = result.colorsOnly ? "colors-only ZIP" : "mod ZIP";
    if (destination.mode === "download") {
        return `Built ${zipLabel} with ${fileLabel}; sent “${destination.filename}” to browser downloads.`
            + (destination.folderReset
                ? " The saved export folder or target file changed on disk, so the folder was forgotten; choose it again to restore direct saving."
                : "");
    }

    let message = `Built ${zipLabel} with ${fileLabel}. Saved to your selected Mod ZIP folder: “${destination.folderName}/${destination.filename}”.`;
    if (destination.renamed) {
        message += destination.replaceFailed
            ? " Edge could not replace the existing target, so the export was saved under this new name in the same folder. Close programs using the original ZIP before replacing it manually."
            : " Renamed to avoid replacing an existing file.";
    }
    if (destination.replaced) message += ` Replaced existing “${destination.originalFilename}”.`;
    return message;
}


// ============================================================
// @anchor cmd-validation
// CMD FILENAME / VALIDATION
// ============================================================

function parseCmdFilename(filename) {
    const match = CMD_NAME_RE.exec(filename);
    if (!match) return null;

    const esfId = `esf${match.groups.esf}`;
    return {
        filename,
        esfId,
        characterName: SF6_CHARACTERS[esfId] ?? esfId,
        costumeNumber: Number(match.groups.costume),
        costumeFolder: match.groups.costume,
        paletteNumber: Number(match.groups.palette),
        paletteFolder: match.groups.palette,
        variant: match.groups.variant?.toLowerCase() ?? "standard",
        isExtra: match.groups.variant?.toLowerCase() === "ex",
        isDxReference: match.groups.variant?.toLowerCase() === "dx",
        version: Number(match.groups.version),
    };
}

function isReferenceCmdMetadata(metadata) {
    return metadata?.variant === "ex" || metadata?.variant === "dx";
}

async function hasUsrMagic(file) {
    if (file.size < 4) return false;
    const buffer = await file.slice(0, 4).arrayBuffer();
    const bytes = new Uint8Array(buffer);
    return (
        bytes[0] === 0x55
        && bytes[1] === 0x53
        && bytes[2] === 0x52
        && bytes[3] === 0x00
    );
}

async function validateFile(file) {
    const metadata = parseCmdFilename(file.name);
    if (!metadata) {
        return {
            ok: false,
            file,
            reason: "Filename is not a valid SF6 CMD file.",
        };
    }

    if (metadata.paletteNumber === 0) {
        return {
            ok: false,
            file,
            reason: "Color 000 is empty and cannot be edited.",
        };
    }

    // Windows exposes members viewed inside a ZIP as virtual files. Chromium
    // currently turns those members into zero-byte File objects when they are
    // dragged onto a web page, so there are no archive or CMD bytes available
    // for us to recover. Point users to the ZIP import path we can read instead
    // of reporting the more generic missing-header error.
    if (file.size === 0) {
        return {
            ok: false,
            file,
            reason: "This CMD arrived as an empty file. If you dragged it from inside a ZIP, drop the ZIP itself instead, or extract the CMD first.",
        };
    }

    if (!(await hasUsrMagic(file))) {
        return {
            ok: false,
            file,
            reason: "Missing USR header.",
        };
    }

    return { ok: true, file, metadata };
}

function compareValidatedFiles(a, b) {
    const am = a.metadata;
    const bm = b.metadata;
    if (am.variant !== bm.variant) {
        return (CMD_VARIANT_ORDER[am.variant] ?? 99)
            - (CMD_VARIANT_ORDER[bm.variant] ?? 99);
    }
    return am.paletteNumber - bm.paletteNumber;
}

function checkSameCostume(entries) {
    if (entries.length === 0) {
        return { ok: false, reason: "No CMD files selected." };
    }

    const first = entries[0].metadata;
    for (const entry of entries) {
        const meta = entry.metadata;
        if (
            meta.esfId !== first.esfId
            || meta.costumeFolder !== first.costumeFolder
        ) {
            return {
                ok: false,
                reason: "CMD files must use the same character and outfit.",
            };
        }
    }

    return {
        ok: true,
        esfId: first.esfId,
        characterName: first.characterName,
        costume: first.costumeNumber,
    };
}


// ============================================================
// @anchor parse-pipeline
// PARSE PIPELINE
// ============================================================

function inspectCmdBuffer(buffer) {
    const usrInspection = inspectUsr(buffer);
    const rszInspection = inspectRsz(buffer, usrInspection.header);

    rszInspection.instanceInfos = resolveInstanceTypes(
        rszInspection.instanceInfos,
        typeRegistry,
    );

    const instanceParse = parseRszInstances(
        buffer,
        rszInspection,
        typeRegistry,
    );

    if (instanceParse.status !== "complete") {
        throw new Error(
            `Failed to parse CMD data: ${instanceParse.reason}`
            + (instanceParse.error ? ` (${instanceParse.error})` : ""),
        );
    }

    const colorClusters = extractSf6ColorClusters(instanceParse);

    return {
        usrInspection,
        rszInspection,
        instanceParse,
        colorClusters,
        summary: summarizeSf6ColorClusters(colorClusters),
    };
}

async function parseCmdEntry(fileEntry) {
    const originalBuffer = await fileEntry.file.arrayBuffer();
    const workingBuffer = originalBuffer.slice(0);
    try {
        const cmd = {
            file: fileEntry.file,
            metadata: fileEntry.metadata,
            originalBuffer,
            workingBuffer,
            ...inspectCmdBuffer(originalBuffer),
        };
        return cmd;
    } catch (error) {
        throw new Error(`Failed to parse ${fileEntry.file.name}: ${error.message || String(error)}`);
    }
}

function cmdIdentityKey(metadata) {
    if (!metadata) return "";
    return [
        metadata.esfId,
        metadata.costumeFolder,
        metadata.variant,
        metadata.paletteFolder,
        metadata.version,
    ].join("|");
}

function sortCmdEntriesInPlace() {
    const decorated = state.cmdEntries.map((cmd, index) => ({
        cmd,
        index,
        file: state.files[index] ?? null,
    }));

    decorated.sort((a, b) => {
        const am = a.cmd.metadata;
        const bm = b.cmd.metadata;
        if (am.variant !== bm.variant) {
            return (CMD_VARIANT_ORDER[am.variant] ?? 99)
                - (CMD_VARIANT_ORDER[bm.variant] ?? 99);
        }
        if (am.paletteNumber !== bm.paletteNumber) {
            return am.paletteNumber - bm.paletteNumber;
        }
        return String(a.cmd.file?.name ?? "").localeCompare(
            String(b.cmd.file?.name ?? ""),
        );
    });

    state.cmdEntries = decorated.map(entry => entry.cmd);
    state.files = decorated.map(entry => entry.file);
}

function setZipImportProgress(label, percent = 0, { indeterminate = false } = {}) {
    zipImportProgress?.classList.remove("hidden");
    if (zipImportProgressLabel) zipImportProgressLabel.textContent = label;
    if (zipImportProgressBar) {
        zipImportProgressBar.classList.toggle("is-indeterminate", indeterminate);
        if (!indeterminate) zipImportProgressBar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
    }
}

function hideZipImportProgress() {
    zipImportProgress?.classList.add("hidden");
    zipImportProgressBar?.classList.remove("is-indeterminate");
    if (zipImportProgressBar) zipImportProgressBar.style.width = "0";
}

function setZipExportProgress(percent = 0) {
    const boundedPercent = Math.max(0, Math.min(100, Math.round(percent)));
    zipExportProgress?.classList.remove("hidden");
    if (zipExportProgressLabel) zipExportProgressLabel.textContent = `Compressing mod ZIP… ${boundedPercent}%`;
    if (zipExportProgressBar) zipExportProgressBar.style.width = `${boundedPercent}%`;
    zipExportProgressTrack?.setAttribute("aria-valuenow", String(boundedPercent));
}

function hideZipExportProgress() {
    zipExportProgress?.classList.add("hidden");
    if (zipExportProgressBar) zipExportProgressBar.style.width = "0";
    zipExportProgressTrack?.setAttribute("aria-valuenow", "0");
}

function waitForBrowserPaint() {
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

function readZipWithProgress(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.addEventListener("progress", event => {
            if (!event.lengthComputable) return;
            const percent = (event.loaded / event.total) * 100;
            setZipImportProgress(`Reading mod ZIP… ${Math.round(percent)}%`, percent);
        });
        reader.addEventListener("load", () => resolve(reader.result));
        reader.addEventListener("error", () => {
            const error = reader.error || new Error("Could not read mod ZIP.");
            if (isStaleFileSystemHandleError(error)) {
                reject(new Error(
                    `“${file.name}” changed on disk while the browser was reading it. `
                    + "Wait for Fluffy Mod Manager or another program to finish using the ZIP, then select it again. "
                    + "If it keeps changing, edit a copied ZIP instead.",
                    { cause: error },
                ));
                return;
            }
            reject(error);
        });
        reader.readAsArrayBuffer(file);
    });
}

function colorLibraryHandleStore() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open("sf6-color-sync-library", 2);
        request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains("handles")) request.result.createObjectStore("handles");
            if (!request.result.objectStoreNames.contains("files")) request.result.createObjectStore("files");
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result);
    });
}

async function rememberColorLibraryFile(file) {
    const db = await colorLibraryHandleStore();
    await new Promise((resolve, reject) => {
        const tx = db.transaction("files", "readwrite");
        tx.objectStore("files").put({
            name: file.name,
            type: file.type || "application/zip",
            lastModified: file.lastModified || Date.now(),
            blob: file.slice(0, file.size, file.type || "application/zip"),
        }, "sf6-colors");
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
    });
    db.close();
}

async function getRememberedColorLibraryFile() {
    const db = await colorLibraryHandleStore();
    const stored = await new Promise((resolve, reject) => {
        const request = db.transaction("files", "readonly").objectStore("files").get("sf6-colors");
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error);
    });
    db.close();
    if (!stored?.blob) return null;
    return new File([stored.blob], stored.name || "SF6 Colors.zip", {
        type: stored.type || "application/zip",
        lastModified: stored.lastModified || Date.now(),
    });
}

async function forgetRememberedColorLibrary() {
    const db = await colorLibraryHandleStore();
    await new Promise((resolve, reject) => {
        const tx = db.transaction(["handles", "files"], "readwrite");
        tx.objectStore("handles").delete("sf6-colors");
        tx.objectStore("files").delete("sf6-colors");
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
    });
    db.close();
}

function detectCmdPaletteTarget(paths, modinfoPaths) {
    const targets = new Map();
    const modRoots = modinfoPaths.map(zipEntryDirectory);
    for (const path of paths) {
        const match = path.match(/natives\/(?:stm|STM)\/product\/model\/esf\/(esf\d{3})\/(\d{3})\//i);
        if (!match) continue;
        // Folder 000 is a hair slot, not a selectable costume palette.
        if (match[2] === "000") continue;
        const costume = Number(match[2]);
        if (costume < 1 || costume > 999) continue;
        const esfId = match[1].toLowerCase();
        const key = `${esfId}|${costume}`;
        const target = targets.get(key) || { esfId, costumeFolder: String(costume).padStart(3, "0"), modRoots: [] };
        const root = nearestArchiveRoot(path, modRoots);
        if (root && !target.modRoots.includes(root)) target.modRoots.push(root);
        targets.set(key, target);
    }
    return targets.size && modinfoPaths.length ? [...targets.values()] : [];
}

function setImportedModMetadata(modinfoText, fileName) {
    if (modNameInput) modNameInput.value = parseModinfoValue(modinfoText, "name") || fileName.replace(/\.zip$/i, "");
    if (modDescriptionInput) modDescriptionInput.value = parseModinfoValue(modinfoText, "description") || modDescriptionInput.defaultValue;
    if (modAuthorInput) modAuthorInput.value = parseModinfoValue(modinfoText, "author") || modAuthorInput.defaultValue;
    if (zipFileNameInput) zipFileNameInput.value = fileName;
}

function selectFallbackPaletteTarget(target) {
    const importedMod = state.importedMod;
    if (!importedMod) return;

    importedMod.paletteTarget = target;
    const root = target.modRoots?.[0] || "";
    const modinfoPath = importedMod.modinfoByRoot?.[root] || importedMod.modinfoPath;
    const modinfoText = modinfoPath
        ? new TextDecoder().decode(importedMod.entries[modinfoPath])
        : "";

    importedMod.modinfoPath = modinfoPath;
    importedMod.modinfoText = modinfoText;
    setImportedModMetadata(modinfoText, importedMod.sourceName);

    const namedScreenshot = parseModinfoValue(modinfoText, "screenshot").replace(/\\/g, "/");
    const screenshotPath = Object.keys(importedMod.entries).find(path =>
        path === namedScreenshot || path === `${root}${namedScreenshot}`,
    ) || null;
    importedMod.referenceImagePath = screenshotPath;
    if (screenshotPath) {
        setScreenshot(
            new File([importedMod.entries[screenshotPath]], zipEntryBaseName(screenshotPath), {
                type: imageMimeType(screenshotPath),
            }),
            screenshotPath,
        );
    } else {
        clearScreenshot();
    }
}

function renderColorLibraryTargetDropdown(targets) {
    if (!colorLibraryTargetSelect) return;
    const trigger = colorLibraryTargetSelect.querySelector(".custom-select-trigger");
    const text = trigger?.querySelector(".cs-text");
    const dropdown = colorLibraryTargetSelect.querySelector(".custom-select-dropdown");
    if (!trigger || !text || !dropdown) return;
    const selected = state.importedMod?.paletteTarget;
    const label = target => `${SF6_CHARACTERS[target.esfId] || target.esfId}, Outfit ${Number(target.costumeFolder)}`;
    text.textContent = selected ? label(selected) : "Select character and outfit";
    dropdown.innerHTML = "";
    targets.forEach(target => {
        const option = document.createElement("button");
        option.type = "button";
        option.className = "custom-select-option";
        option.textContent = label(target);
        if (target === selected) option.classList.add("selected");
        option.addEventListener("click", () => {
            selectFallbackPaletteTarget(target);
            dropdown.classList.add("hidden");
            trigger.classList.remove("open");
            trigger.setAttribute("aria-expanded", "false");
            renderColorLibraryTargetDropdown(targets);
        });
        dropdown.appendChild(option);
    });
    trigger.onclick = event => {
        event.stopPropagation();
        const open = dropdown.classList.toggle("hidden") === false;
        trigger.classList.toggle("open", open);
        trigger.setAttribute("aria-expanded", String(open));
    };
}

function missingPaletteNumbers(target = state.importedMod?.paletteTarget) {
    if (!target) return [];
    const present = new Set(state.cmdEntries
        .filter(cmd => (
            cmd.metadata.variant === "standard"
            && cmd.metadata.esfId === target.esfId
            && cmd.metadata.costumeFolder === target.costumeFolder
            && cmd.metadata.paletteNumber >= 1
            && cmd.metadata.paletteNumber <= 10
        ))
        .map(cmd => cmd.metadata.paletteNumber));
    return Array.from({ length: 10 }, (_, index) => index + 1)
        .filter(paletteNumber => !present.has(paletteNumber));
}

function hideColorLibraryPrompt() {
    colorLibraryPanel?.classList.add("hidden");
    colorLibraryPanel?.classList.remove("warn", "bad");
    if (colorLibraryHeading) colorLibraryHeading.textContent = "";
    if (colorLibraryDetection) colorLibraryDetection.textContent = "";
    colorLibraryTargetField?.classList.add("hidden");
}

function refreshColorLibraryPromptAfterUnload() {
    const target = state.importedMod?.paletteTarget;
    if (!target || state.cmdEntries.length === 0) {
        hideColorLibraryPrompt();
        return;
    }

    const missing = missingPaletteNumbers(target);
    if (!missing.length) {
        hideColorLibraryPrompt();
        return;
    }

    if (colorLibraryHeading) {
        colorLibraryHeading.textContent = `This mod includes ${10 - missing.length} of 10 CMD palette files.`;
    }
    if (colorLibraryDetection) {
        colorLibraryDetection.textContent = ` Add ${paletteNumberList(missing)} from SF6 Colors.zip. Existing mod colors will be kept.`;
    }
    colorLibraryTargetField?.classList.add("hidden");
    colorLibraryPanel?.classList.remove("hidden", "bad");
    colorLibraryPanel?.classList.add("warn");
}

function paletteNumberList(numbers) {
    const ranges = [];
    for (const number of numbers) {
        const previous = ranges.at(-1);
        if (previous && number === previous.end + 1) previous.end = number;
        else ranges.push({ start: number, end: number });
    }
    const labels = ranges.map(range => (
        range.start === range.end ? String(range.start) : `${range.start}–${range.end}`
    ));
    const joined = labels.length > 1
        ? `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`
        : labels[0] || "";
    return `Colors ${joined}`;
}

async function prepareColorLibraryPicker() {
    if ("indexedDB" in window) {
        const file = await getRememberedColorLibraryFile().catch(() => null);
        state.rememberedColorLibraryFile = file;
        colorLibraryOptions?.classList.remove("hidden");
        const remembered = Boolean(file);
        forgetColorLibraryButton?.classList.toggle("hidden", !remembered);
        if (rememberColorLibraryInput) rememberColorLibraryInput.checked = remembered;
    } else {
        colorLibraryOptions?.classList.add("hidden");
        forgetColorLibraryButton?.classList.add("hidden");
    }
}

function parseStandardCmdFilename(filename) {
    const metadata = parseCmdFilename(filename);
    return metadata?.variant === "standard" ? metadata : null;
}

function selectedTargetZipFilename(sourceName, target, entries) {
    if (!target) return sourceName;
    const base = String(sourceName || "SF6 Colors.zip").replace(/\.zip$/i, "");
    const label = modTargetName(target, entries).replace(/[<>:"/\\|?*]+/g, "_").trim();
    return `${base} - ${label}.zip`;
}

function modTargetName(target, entries) {
    const text = target.modinfoPath ? new TextDecoder().decode(entries[target.modinfoPath]) : "";
    const rootName = target.root.replace(/\/$/, "").split("/").pop();
    return parseModinfoValue(text, "name") || rootName || `${SF6_CHARACTERS[target.esfId] || target.esfId} C${Number(target.costumeFolder)}`;
}

function chooseEditableCmdTarget(targets, entries) {
    if (targets.length <= 1 || !modTargetDialog || !modTargetList) {
        return Promise.resolve(targets[0] || null);
    }
    modTargetList.innerHTML = "";
    const grouped = new Map();
    for (const target of targets) {
        const key = `${target.esfId}|${target.costumeFolder}`;
        const group = grouped.get(key) || [];
        group.push(target);
        grouped.set(key, group);
    }
    for (const group of grouped.values()) {
        const target = group[0];
        const section = document.createElement("section");
        section.className = "mod-target-group";
        const heading = document.createElement("h3");
        heading.className = "mod-target-group-title";
        heading.textContent = `${SF6_CHARACTERS[target.esfId] || target.esfId} · C${Number(target.costumeFolder)}`;
        section.appendChild(heading);
        for (const option of group) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "mod-target-option";
            const name = document.createElement("span");
            name.className = "mod-target-option-name";
            name.textContent = modTargetName(option, entries);
            const count = document.createElement("span");
            count.className = "mod-target-option-count";
            count.textContent = `${option.cmdPaths.length} CMD${option.cmdPaths.length === 1 ? "" : "s"}`;
            const root = document.createElement("span");
            root.className = "mod-target-option-root";
            root.textContent = option.root.replace(/\/$/, "") || "ZIP root";
            button.append(name, count, root);
            button.addEventListener("click", () => modTargetDialog.close(option.root));
            section.appendChild(button);
        }
        modTargetList.appendChild(section);
    }
    return new Promise(resolve => {
        const close = () => {
            modTargetDialog.removeEventListener("close", close);
            resolve(targets.find(target => target.root === modTargetDialog.returnValue) || null);
        };
        modTargetDialog.addEventListener("close", close);
        modTargetDialog.returnValue = "";
        modTargetDialog.showModal();
        modTargetList.querySelector(".mod-target-option")?.focus();
    });
}

// ============================================================
// @anchor custom-materials
// MDF MATERIAL DISCOVERY + TARGETED CMD CLUSTER REBUILD
// ============================================================

function discoverMdfColorMaterials(entries, { esfId, costumeFolder } = {}) {
    if (!entries || !esfId || !costumeFolder) return [];
    const materialMap = new Map();
    for (const material of discoverMaterialDefaultTargets(entries, {
        selectedRoot: state.importedMod?.selectedRoot, esfId, costumeFolder,
    })) {
        const path = material.sourcePath;
        if (!material.name || !material.customizeColorIndexes.length) continue;
        const current = materialMap.get(material.name) ?? {
            name: material.name,
            customizeColorIndexes: new Set(),
            paths: [],
            defaultVariants: [],
            source: "mod",
        };
        material.customizeColorIndexes.forEach(index => current.customizeColorIndexes.add(index));
        current.paths.push(path);
        const defaultVariant = {
            path,
            materialIndex: material.materialIndex,
            customizeColors: material.customizeColors.map(color => ({
                index: color.index,
                linearRgba: color.linearRgba.slice(),
                cmdRgba: color.cmdRgba.slice(),
            })),
        };
        const signature = JSON.stringify(defaultVariant.customizeColors.map(color => [color.index, color.cmdRgba]));
        if (!current.defaultVariants.some(variant => variant.signature === signature)) {
            current.defaultVariants.push({ ...defaultVariant, signature });
        }
        materialMap.set(material.name, current);
    }

    return [...materialMap.values()]
        .map(material => ({
            ...material,
            customizeColorIndexes: [...material.customizeColorIndexes].sort((a, b) => a - b),
            defaultVariants: material.defaultVariants.map(({ signature, ...variant }) => variant),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

function resolveExternalCustomMaterialSources(libraryEntries, target) {
    if (!libraryEntries || !target || !state.cmdEntries.length) return {};
    const materials = discoverMdfColorMaterials(state.importedMod?.entries, target)
        .filter(material => !state.cmdEntries.every(cmd => (
            cmd.colorClusters.some(cluster => cluster.name === material.name)
        )));
    if (!materials.length) return {};

    const wantedNames = new Set(materials.map(material => material.name));
    const palettes = new Set(state.cmdEntries
        .filter(cmd => cmd.metadata.variant === "standard")
        .map(cmd => cmd.metadata.paletteNumber));
    const byCostume = new Map();
    for (const [path, bytes] of Object.entries(libraryEntries)) {
        const metadata = parseStandardCmdFilename(zipEntryBaseName(path));
        if (
            !metadata
            || metadata.esfId !== target.esfId
            || metadata.costumeFolder === target.costumeFolder
            || !palettes.has(metadata.paletteNumber)
        ) continue;
        try {
            const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
            const matches = inspectCmdBuffer(buffer).colorClusters
                .filter(cluster => wantedNames.has(cluster.name));
            if (!matches.length) continue;
            const costume = byCostume.get(metadata.costumeFolder) || new Map();
            costume.set(metadata.paletteNumber, matches);
            byCostume.set(metadata.costumeFolder, costume);
        } catch (error) {
            console.warn(`Could not inspect material sources in ${path}:`, error);
        }
    }

    const resolved = {};
    for (const material of materials) {
        const candidates = [...byCostume].flatMap(([costumeFolder, costumePalettes]) => {
            const paletteSlots = {};
            for (const palette of palettes) {
                const cluster = costumePalettes.get(palette)?.find(candidate => candidate.name === material.name);
                if (!cluster) continue;
                paletteSlots[palette] = cluster.colors.map(slot => ({
                    rgba: [slot.color.r, slot.color.g, slot.color.b, slot.color.a],
                    enabled: Boolean(slot.enabled),
                }));
            }
            return [{ costumeFolder, paletteSlots, coverage: Object.keys(paletteSlots).length }];
        }).filter(candidate => candidate.coverage > 0)
            .sort((left, right) => right.coverage - left.coverage || left.costumeFolder.localeCompare(right.costumeFolder));
        if (!candidates.length) continue;
        const best = candidates[0];
        const tied = candidates.filter(candidate => candidate.coverage === best.coverage);
        if (best.coverage !== palettes.size || tied.length !== 1) continue;
        resolved[material.name] = {
            sourceCostumeFolder: best.costumeFolder,
            paletteSlots: best.paletteSlots,
        };
    }
    return resolved;
}

function setColorEditorPreparing(preparing) {
    for (const panel of [parserPanel, colorPanel, colorReplacePanel, currentChangesPanel, outputPanel]) {
        if (!panel) continue;
        panel.inert = preparing;
        panel.setAttribute("aria-busy", String(preparing));
    }
}

/**
 * Files every material under the costume part whose mesh uses it, and lists the ones a CMD leaves
 * out, so an edit always reaches the model (see lib/material-parts.js). Runs after custom materials
 * are in place. Color 1 of a mod with its own material files gets no additions for the parts those
 * files cover: its missing materials stay read only there.
 */
function repairCmdMaterialParts(cmd) {
    const expected = state.expectedMaterialParts;
    const plan = planMaterialPartRepair(cmd.instanceParse?.parsedInstances, expected, {
        canAdd: material => !(preservesDefaultCmdStructure(cmd) && expected.coveredParts.has(material.partType)),
    });
    if (!plan.moves.length && !plan.adds.length) return false;
    // Colors that were already on in a misfiled entry start to show, so that file is a real change.
    const activates = plan.moves.some(move => cmd.colorClusters
        .find(cluster => cluster.instanceId === move.clusterInstanceId)?.colors.some(slot => slot.enabled));
    const place = buffer => placeMaterialClusters({ buffer, ...inspectCmdBuffer(buffer), typeRegistry, ...plan });
    const baseline = cmd.semanticBaselineBuffer ?? cmd.originalBuffer;
    const unrepaired = baseline.slice(0);
    const edited = diffBuffers(baseline, cmd.workingBuffer).length > 0;
    const working = place(cmd.workingBuffer);
    const repairedBaseline = edited ? place(baseline) : working.slice(0);
    const parsed = inspectCmdBuffer(working);
    cmd.workingBuffer = working;
    cmd.semanticBaselineBuffer = repairedBaseline;
    cmd.unrepairedBuffer = activates ? null : unrepaired;
    cmd.partRepairClusterIds = new Set([
        ...(cmd.partRepairClusterIds ?? []),
        ...parsed.colorClusters.filter(cluster => !cmd.colorClusters.some(known => known.instanceId === cluster.instanceId))
            .map(cluster => cluster.instanceId),
    ]);
    cmd.partRepairMovedIds = new Set([...(cmd.partRepairMovedIds ?? []), ...plan.moves.map(move => move.clusterInstanceId)]);
    cmd.usrInspection = parsed.usrInspection;
    cmd.rszInspection = parsed.rszInspection;
    cmd.instanceParse = parsed.instanceParse;
    // Color 1 of a mod with its own MDFs is never reordered; saved states find materials by position.
    cmd.colorClusters = preservesDefaultCmdStructure(cmd) ? parsed.colorClusters : orderAutoInsertedMaterials(parsed.colorClusters);
    cmd.summary = parsed.summary;
    return true;
}

/**
 * Bytes to export: a CMD whose only difference is the part repair goes out exactly as it came in,
 * and edited hair colors get highlights to match (lib/hair-highlights.js).
 */
function cmdExportBuffer(cmd) {
    if (cmd.unrepairedBuffer && diffBuffers(cmd.semanticBaselineBuffer, cmd.workingBuffer).length === 0) return cmd.unrepairedBuffer;
    return cmdBufferWithHighlights(cmd);
}

/** The working bytes with highlights matched to edited hair colors: what an export writes and the 3D preview shows. */
function cmdBufferWithHighlights(cmd) {
    if (!state.hairHighlights.size) return cmd.workingBuffer;
    const parsedInstances = cmd.instanceParse.parsedInstances;
    return matchHairHighlights({
        working: cmd.workingBuffer,
        baseline: cmd.semanticBaselineBuffer ?? cmd.originalBuffer,
        parsedInstances,
        clusters: cmd.colorClusters,
        partTypes: clusterPartTypes(parsedInstances),
        sources: state.hairHighlights,
    });
}

async function refreshDiscoveredCustomMaterials() {
    const cmdEntriesSnapshot = state.cmdEntries.slice();
    const importedModSnapshot = state.importedMod;
    const refreshIsCurrent = () => (
        state.importedMod === importedModSnapshot
        && state.cmdEntries.length === cmdEntriesSnapshot.length
        && state.cmdEntries.every((cmd, index) => cmd === cmdEntriesSnapshot[index])
    );
    setColorEditorPreparing(true);
    try {
        const target = state.cmdEntries[0]?.metadata;
        refreshMaterialDefaultTargets();
        // Actual MDF routes must be attached before the first asynchronous lookup.
        attachMaterialDefaultEditMetadata();
        const importedMaterials = discoverMdfColorMaterials(
            materialDefaultEntries(),
            target,
        );
        let defaultMaterials = [];
        let stockFiles = [];
        let defaultFileColors = null;
        let fallbackWarning = "";
        try {
            defaultMaterials = await loadDefaultMdfColorMaterials(target);
            stockFiles = await loadDefaultMdfFiles(target);
            defaultFileColors = await loadDefaultFileColors(target);
        } catch (error) {
            if (!refreshIsCurrent()) return null;
            console.warn("Could not load bundled default MDF materials:", error);
            fallbackWarning = " Bundled MDF defaults could not be loaded; some inactive slots may be missing.";
        }
        if (!refreshIsCurrent()) return null;
        state.customMdfMaterials = mergeMdfColorMaterials(importedMaterials, defaultMaterials);
        const customCmdEntries = state.cmdEntries.filter(cmd => !preservesDefaultCmdStructure(cmd));
        for (const material of state.customMdfMaterials) {
            if (!refreshIsCurrent()) return null;
            const requiredCount = Math.max(...material.customizeColorIndexes, -1) + 1;
            if (!customCmdEntries.length) continue;
            // Entries the part repair added do not count: files loaded later come without them.
            const presentEverywhere = customCmdEntries.every(cmd => (
                cmd.colorClusters.some(cluster => cluster.name === material.name && !cmd.partRepairClusterIds?.has(cluster.instanceId))
            ));
            const completeEverywhere = customCmdEntries.every(cmd => (
                cmd.colorClusters.some(cluster => (
                    cluster.name === material.name
                    && cluster.colors.length >= requiredCount
                ))
            ));
            if (completeEverywhere) continue;
            if (material.source === "default" && !presentEverywhere) continue;
            const templateName = presentEverywhere
                ? material.name
                : automaticCustomMaterialTemplateName(material);
            if (!templateName) {
                throw new Error(`Cannot add MDF material ${material.name}: no compatible CMD color-slot structure exists in every palette.`);
            }
            await addDiscoveredCustomMaterial(
                material.name,
                templateName,
                state.importedMod?.externalCustomMaterialSources?.[material.name],
            );
        }
        if (!refreshIsCurrent()) return null;
        state.expectedMaterialParts = expectedMaterialParts({
            modMaterials: state.materialDefaultTargets,
            stockFiles,
            costumeFolder: target?.costumeFolder,
        });
        state.defaultFileColors = modDefaultFileColors(target) ?? defaultFileColors;
        state.stockMaterialColors = stockMaterialColors(stockFiles, target?.costumeFolder);
        state.hairHighlights = hairHighlightSources({
            modMaterials: state.materialDefaultTargets,
            stockFiles,
            costumeFolder: target?.costumeFolder,
        });
        for (const cmd of state.cmdEntries) {
            // A CMD that cannot be rebuilt stays as it is, and the others still get their materials.
            try { repairCmdMaterialParts(cmd); }
            catch (error) { console.warn(`Could not place every material of ${cmdDisplayName(cmd)}:`, error); }
        }
        attachMdfFallbackColorsToCmdEntries();
        updateExportButtons();
        state.colorClusters = state.cmdEntries[state.activeCmdIndex]?.colorClusters ?? [];
        renderColorClusters(state.colorClusters);
        renderSyncPanels();
        return { fallbackWarning };
    } finally {
        if (refreshIsCurrent()) setColorEditorPreparing(false);
    }
}

/** Colors of the Default file the mod itself brings along, or null. */
function modDefaultFileColors(target) {
    const { entries, cmdPaths } = state.importedMod ?? {};
    // Only the preview needs these colors, so a problem here must never stop a mod from loading.
    try {
        const path = entries && target ? modDefaultFilePath(entries, Object.values(cmdPaths ?? {}), target) : null;
        if (!path) return null;
        const bytes = entries[path];
        const parsed = inspectCmdBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
        return defaultFileColorsFromClusters(parsed.colorClusters, clusterPartTypes(parsed.instanceParse.parsedInstances));
    } catch (error) {
        console.warn("Could not read the mod's Default file:", error);
        return null;
    }
}

function attachMdfFallbackColorsToCmdEntries() {
    for (const cmd of state.cmdEntries) {
        attachDefaultFileColors(cmd.colorClusters, clusterPartTypes(cmd.instanceParse?.parsedInstances), state.defaultFileColors, state.stockMaterialColors);
    }
    const materials = new Map(state.customMdfMaterials.map(material => [material.name, material]));
    for (const cmd of state.cmdEntries) {
        const occurrences = new Map();
        for (const cluster of cmd.colorClusters) {
            const material = materials.get(cluster.name);
            if (!material?.defaultVariants?.length) continue;
            const occurrence = occurrences.get(cluster.name) || 0;
            occurrences.set(cluster.name, occurrence + 1);
            const variant = material.defaultVariants[occurrence] || material.defaultVariants[0];
            for (const slot of cluster.colors) {
                const fallback = variant.customizeColors.find(color => color.index === slot.index);
                if (!fallback) continue;
                slot.mdfFallbackRgba = fallback.cmdRgba.slice();
                slot.mdfFallbackLinearRgba = fallback.linearRgba.slice();
                slot.mdfFallbackPath = variant.path;
            }
        }
    }
    attachMaterialDefaultEditMetadata();
}

function materialDefaultEntries() {
    if (!state.importedMod) return {};
    const entries = { ...state.importedMod.entries };
    for (const [path, record] of state.materialDefaultBuffers) entries[path] = new Uint8Array(record.workingBuffer);
    return entries;
}

function refreshMaterialDefaultTargets(target = state.cmdEntries[0]?.metadata) {
    state.materialDefaultTargets = target && state.importedMod
        ? discoverMaterialDefaultTargets(materialDefaultEntries(), {
            selectedRoot: state.importedMod.selectedRoot,
            esfId: target.esfId,
            costumeFolder: target.costumeFolder,
        }) : [];
    for (const material of state.materialDefaultTargets) {
        if (state.materialDefaultBuffers.has(material.sourcePath)) continue;
        const bytes = state.importedMod.entries[material.sourcePath];
        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        state.materialDefaultBuffers.set(material.sourcePath, {
            originalBuffer: buffer,
            workingBuffer: buffer.slice(0),
            lastExportBuffer: buffer.slice(0),
            originalMaterials: parseMdfMaterialNames(buffer, zipEntryBaseName(material.sourcePath)),
        });
    }
}

function originalMaterialDefaultColor(target, slotIndex) {
    const record = state.materialDefaultBuffers.get(target.sourcePath);
    return record.originalMaterials
        .find(material => material.materialIndex === target.materialIndex)?.customizeColors
        .find(color => color.index === slotIndex);
}

function attachMaterialDefaultEditMetadata() {
    const partTypeForPath = path => {
        const match = /esf\d{3}_\d{3}_(\d{2})(?:_|\.)/i.exec(zipEntryBaseName(path));
        return ({ "00": 1, "01": 0, "02": 2 })[match?.[1]] ?? null;
    };
    const coveredParts = new Set(state.materialDefaultTargets.map(material => partTypeForPath(material.sourcePath)).filter(value => value !== null));
    for (const cmd of state.cmdEntries) {
        const partTypes = new Map();
        for (const instance of cmd.instanceParse?.parsedInstances ?? []) {
            if (instance.typeName !== "app.CostumeMaterialData.MaterialData") continue;
            const type = instance.fields?.Type?.value;
            for (const reference of instance.fields?.Clusters?.values ?? []) {
                const types = partTypes.get(reference.instanceId) || [];
                types.push(type);
                partTypes.set(reference.instanceId, types);
            }
        }
        for (const cluster of cmd.colorClusters) {
        const types = partTypes.get(cluster.instanceId) || [];
        cluster.materialPartTypes = types;
        const materials = state.materialDefaultTargets.filter(material => material.name === cluster.name
            && (partTypeForPath(material.sourcePath) === null || types.includes(partTypeForPath(material.sourcePath))));
        const hasActualMaterials = types.some(type => coveredParts.has(type));
        const ambiguous = materials.length > 0 && (materials.some(material => materials.some(other => (
            other !== material && other.sourcePath === material.sourcePath
        ))) || cmd.colorClusters.filter(other => other.name === cluster.name
            && (partTypes.get(other.instanceId) || []).some(type => types.includes(type))).length > 1);
        for (const slot of cmdColorSlots(cluster)) {
            delete slot.materialEditBlockedReason;
            delete slot.materialDefaultTargets;
            delete slot.materialDefaultOriginalRgba;
            delete slot.surfaceDefaultLocked;
            delete slot.surfaceDefaultTargets;
            slot.materialName = cluster.name;
            const targets = materials.filter(material => material.customizeColors.some(color => color.index === slot.index));
            const unsupported = targets.some(material => {
                const colors = material.customizeColors.filter(color => color.index === slot.index);
                return colors.length !== 1 || ![3, 4].includes(colors[0].componentCount);
            });
            const baseline = cmd.semanticBaselineBuffer ?? cmd.originalBuffer;
            const baselineEnabled = enabledAtOffset(baseline, slot.enable?.absoluteOffset, slot.enable?.byteLength);
            const usesDefaultEdit = cmd.metadata.variant === "standard" && cmd.metadata.paletteNumber === 1 && baselineEnabled === false;
            if (unsupported) {
                slot.materialEditBlockedReason = "This material's color property is not a supported RGB or RGBA vector.";
            } else if ((hasActualMaterials && !targets.length) || ambiguous) {
                slot.materialEditBlockedReason = ambiguous
                    ? "This material name matches multiple entries. Its color cannot be matched safely."
                    : "This material or color slot is absent from the loaded mod materials. Load the complete mod ZIP to edit it.";
            }
            // Loose CMDs and parts without a supplied mod MDF retain ordinary
            // CMD overrides. Inactivity alone does not require an MDF edit.
            if (!targets.length || ambiguous || unsupported) continue;
            // Standard Color 1 with the mod's own MDF keeps its inactive CMD
            // overrides inactive. Blend Rate/Roughness/Metalness follow the same rule.
            if (isStandardDefaultPalette(cmd)) {
                slot.surfaceDefaultLocked = true;
                // Baseline-inactive settings edit the MDF float, when every
                // matching material declares exactly one single-float property.
                slot.surfaceDefaultTargets = {};
                for (const key of SURFACE_KEYS) {
                    const field = slot.surface?.[key];
                    const baselineField = field ? readSurfaceField(baseline, field) : null;
                    if (!baselineField || baselineField.enabled) continue;
                    const supported = targets.every(material => {
                        const scalars = (material.customizeScalars ?? []).filter(scalar => scalar.key === key && scalar.index === slot.index);
                        return scalars.length === 1 && scalars[0].componentCount === 1;
                    });
                    if (supported) slot.surfaceDefaultTargets[key] = targets;
                }
            }
            if (slot.enabled === false) {
                const color = targets[0].customizeColors.find(color => color.index === slot.index);
                slot.mdfFallbackRgba = color.cmdRgba.slice();
                slot.mdfFallbackLinearRgba = color.linearRgba.slice();
                slot.mdfFallbackPath = targets[0].sourcePath;
            }
            if (usesDefaultEdit) {
                slot.materialDefaultTargets = targets;
                slot.materialDefaultOriginalRgba = originalMaterialDefaultColor(targets[0], slot.index)?.cmdRgba.slice();
            }
        }
    }
    }
}

function materialDefaultScopeText(materialName, slotIndex, targets = null) {
    const scopedTargets = targets || state.materialDefaultTargets.filter(material => material.name === materialName
        && material.customizeColorIndexes.includes(slotIndex));
    const paths = new Set(scopedTargets.map(target => target.sourcePath));
    const palettes = state.cmdEntries.filter(cmd => cmd.colorClusters.some(cluster => (
        cluster.name === materialName && cluster.colors.some(slot => slot.index === slotIndex && !isSlotEnabled(slot)
            && (slot.materialDefaultTargets?.some(target => paths.has(target.sourcePath)) || paths.has(slot.mdfFallbackPath)))
    )));
    const roots = new Set(scopedTargets.map(material => material.root));
    const modRoot = zipEntryDirectory(state.importedMod?.modinfoPath);
    const components = roots.size > 1 ? ` in ${roots.size} mod components` : "";
    return `Shared default for ${paletteScopeLabel(palettes)}${components}. ${materialDefaultExportHint(roots, modRoot)}`;
}

/** Palettes whose CMD leaves this setting off, on a model part the edited MDF covers, read its value. */
function surfaceDefaultScopeText(materialName, key, slotIndex, targets = []) {
    const partTypeForPath = path => {
        const match = /esf\d{3}_\d{3}_(\d{2})(?:_|\.)/i.exec(zipEntryBaseName(path));
        return ({ "00": 1, "01": 0, "02": 2 })[match?.[1]] ?? null;
    };
    const targetParts = new Set(targets.map(target => partTypeForPath(target.sourcePath)));
    const coversCluster = cluster => !targets.length || targetParts.has(null)
        || (cluster.materialPartTypes ?? []).some(type => targetParts.has(type));
    const palettes = state.cmdEntries.filter(cmd => cmd.colorClusters.some(cluster => (
        cluster.name === materialName && coversCluster(cluster) && cluster.colors.some(slot => {
            const field = slot.index === slotIndex ? slot.surface?.[key] : null;
            const current = field ? readSurfaceField(cmd.workingBuffer, field) : null;
            return current && !current.enabled;
        })
    )));
    const roots = new Set(targets.map(material => material.root));
    const modRoot = zipEntryDirectory(state.importedMod?.modinfoPath);
    const components = roots.size > 1 ? ` in ${roots.size} mod components` : "";
    return `Shared default for ${paletteScopeLabel(palettes)}${components}. ${materialDefaultExportHint(roots, modRoot)}`;
}

function materialDefaultExportHint(roots, modRoot = zipEntryDirectory(state.importedMod?.modinfoPath)) {
    return [...roots].some(root => root.toLowerCase() !== modRoot.toLowerCase())
        ? "Build the full mod ZIP to keep edits."
        : "Save a mod ZIP to keep edits.";
}

// 1, 2, 3, 5 -> "1–3, 5"
function compressNumberRanges(numbers) {
    const sorted = [...new Set(numbers)].sort((a, b) => a - b);
    const parts = [];
    for (let start = 0; start < sorted.length;) {
        let end = start;
        while (sorted[end + 1] === sorted[end] + 1) end += 1;
        parts.push(end > start ? `${sorted[start]}–${sorted[end]}` : String(sorted[start]));
        start = end + 1;
    }
    return parts.join(", ");
}

// Loaded CMDs share one character and costume, so palette numbers identify them.
function paletteScopeLabel(cmds) {
    if (!cmds.length) return "inactive palettes";
    const byVariant = new Map();
    for (const cmd of cmds) {
        const variant = cmd.metadata.variant;
        if (!byVariant.has(variant)) byVariant.set(variant, []);
        byVariant.get(variant).push(cmd.metadata.paletteNumber);
    }
    return [...byVariant].map(([variant, numbers]) => {
        const label = variant === "standard" ? (numbers.length === 1 ? "Color" : "Colors") : variant.toUpperCase();
        return `${label} ${compressNumberRanges(numbers)}`;
    }).join(", ");
}

function planColorSlotEdit(cmd, slot, rgba, { forceEnable = true } = {}) {
    if (slot?.materialEditBlockedReason) throw new Error(slot.materialEditBlockedReason);
    if (!isSlotEditable(slot)) throw new Error("This color slot cannot be edited.");
    if (slot.materialDefaultTargets?.length) {
        if (rgba[3] !== 255 && slot.materialDefaultTargets.some(target => (
            target.customizeColors.find(color => color.index === slot.index).componentCount === 3
        ))) throw new Error("This material default stores RGB only; its alpha must remain 255.");
        const patches = new Map();
        for (const target of slot.materialDefaultTargets) {
            const record = state.materialDefaultBuffers.get(target.sourcePath);
            const source = patches.get(target.sourcePath) || record.workingBuffer;
            const current = target.customizeColors.find(color => color.index === slot.index);
            if (rgbaEquals(current.cmdRgba, rgba)) continue;
            patches.set(target.sourcePath, writeMaterialDefaultColor(
                source, zipEntryBaseName(target.sourcePath), target.name, slot.index, rgba,
                { materialIndex: target.materialIndex },
            ).buffer);
        }
        return { kind: "default", patches, cmd, slot, rgba };
    }
    return { kind: "cmd", cmd, slot, rgba, forceEnable };
}

function applyColorSlotEdit(plan) {
    const { cmd, slot, rgba } = plan;
    if (plan.kind === "default") {
        for (const target of slot.materialDefaultTargets) {
            const current = state.materialDefaultTargets.find(material => (
                material.sourcePath === target.sourcePath && material.materialIndex === target.materialIndex
            ))?.customizeColors.find(color => color.index === slot.index);
            if (rgbaEquals(current?.cmdRgba, rgba)) continue;
            const record = state.materialDefaultBuffers.get(target.sourcePath);
            record.workingBuffer = writeMaterialDefaultColor(record.workingBuffer,
                zipEntryBaseName(target.sourcePath), target.name, slot.index, rgba,
                { materialIndex: target.materialIndex }).buffer;
        }
        refreshMaterialDefaultTargets();
        attachMaterialDefaultEditMetadata();
    } else {
        writeRgbaAtOffset(cmd.workingBuffer, slot.color.absoluteOffset, rgba);
        updateColorModelAtOffset(cmd, slot.color.absoluteOffset, rgba);
        if (plan.forceEnable) forceEnableSlot(cmd, slot);
    }
}

function hasMaterialDefaultEdits({ sinceExport = false } = {}) {
    return [...state.materialDefaultBuffers.values()].some(record => (
        diffBuffers(sinceExport ? record.lastExportBuffer : record.originalBuffer, record.workingBuffer).length > 0
    ));
}

function getMaterialDefaultChanges() {
    const groups = new Map();
    for (const target of state.materialDefaultTargets) for (const color of target.customizeColors) {
        const record = state.materialDefaultBuffers.get(target.sourcePath);
        const before = new Uint8Array(record.originalBuffer, color.dataOffset, color.componentCount * 4);
        const after = new Uint8Array(record.workingBuffer, color.dataOffset, color.componentCount * 4);
        if (before.every((value, index) => value === after[index])) continue;
        const original = originalMaterialDefaultColor(target, color.index);
        let editCmd = null;
        let colorRef = null;
        for (const cmd of state.cmdEntries) for (const cluster of cmd.colorClusters) {
            if (cluster.name !== target.name) continue;
            const slot = cluster.colors.find(slot => slot.index === color.index && slot.materialDefaultTargets?.some(candidate => (
                candidate.sourcePath === target.sourcePath && candidate.materialIndex === target.materialIndex
            )));
            if (slot && !colorRef) { colorRef = slot; editCmd = cmd; }
        }
        const editTargets = colorRef?.materialDefaultTargets || [target];
        const scope = editTargets.map(target => [target.sourcePath, target.materialIndex]).sort();
        const key = JSON.stringify([target.name, color.index, scope]);
        const group = groups.get(key) || {
            kind: "default", cluster: target.name, slot: `CustomizeColor_${color.index}`, slotIndex: color.index,
            beforeRgba: original.cmdRgba, afterRgba: color.cmdRgba,
            before: rgbaToHexString(original.cmdRgba), after: rgbaToHexString(color.cmdRgba), targets: [],
            editTargets, colorRef, cmd: editCmd,
        };
        group.targets.push(target);
        groups.set(key, group);
    }
    // Blend Rate / Roughness / Metalness floats edited for Color 1 settings.
    for (const target of state.materialDefaultTargets) for (const scalar of target.customizeScalars ?? []) {
        const record = state.materialDefaultBuffers.get(target.sourcePath);
        const original = originalMaterialDefaultScalar(target, scalar.key, scalar.index);
        if (!record || !original || original.dataOffset !== scalar.dataOffset) continue;
        const before = new Uint8Array(record.originalBuffer, scalar.dataOffset, 4);
        const after = new Uint8Array(record.workingBuffer, scalar.dataOffset, 4);
        if (before.every((value, index) => value === after[index])) continue;
        let editCmd = null;
        let colorRef = null;
        for (const cmd of state.cmdEntries) for (const cluster of cmd.colorClusters) {
            if (cluster.name !== target.name) continue;
            const slot = cluster.colors.find(slot => slot.index === scalar.index && slot.surfaceDefaultTargets?.[scalar.key]?.some(candidate => (
                candidate.sourcePath === target.sourcePath && candidate.materialIndex === target.materialIndex
            )));
            if (slot && !colorRef) { colorRef = slot; editCmd = cmd; }
        }
        const editTargets = colorRef?.surfaceDefaultTargets?.[scalar.key] || [target];
        const scope = editTargets.map(target => [target.sourcePath, target.materialIndex]).sort();
        const key = JSON.stringify([target.name, scalar.key, scalar.index, scope]);
        const group = groups.get(key) || {
            kind: "default-surface", cluster: target.name, slot: scalar.parameter, slotIndex: scalar.index,
            surfaceKey: scalar.key, beforeValue: original.value, afterValue: scalar.value, targets: [],
            editTargets, colorRef, cmd: editCmd,
        };
        group.targets.push(target);
        groups.set(key, group);
    }
    return [...groups.values()];
}

function revertMaterialDefaultChange(change) {
    for (const target of change.targets) {
        const record = state.materialDefaultBuffers.get(target.sourcePath);
        const property = change.kind === "default-surface"
            ? materialDefaultScalar(target, change.surfaceKey, change.slotIndex)
            : target.customizeColors.find(color => color.index === change.slotIndex);
        if (!record || !property) continue;
        const byteLength = change.kind === "default-surface" ? 4 : property.componentCount * 4;
        new Uint8Array(record.workingBuffer).set(
            new Uint8Array(record.originalBuffer, property.dataOffset, byteLength), property.dataOffset,
        );
    }
    refreshMaterialDefaultTargets();
    attachMaterialDefaultEditMetadata();
    state.inspectorDirty = hasMaterialDefaultEdits() || state.cmdEntries.some(hasPendingColorEdits);
    updateInspectorDirtyUi();
    renderColorClusters(state.cmdEntries[state.activeCmdIndex]?.colorClusters ?? []);
    renderCurrentChanges();
    renderSyncPanels();
    updateExportButtons();
}

function revertMaterialDefaults() {
    for (const record of state.materialDefaultBuffers.values()) record.workingBuffer = record.originalBuffer.slice(0);
    refreshMaterialDefaultTargets();
    attachMaterialDefaultEditMetadata();
}

function resetLoadedCmdState() {
    scheduleMaterialPreview();
    state.files = [];
    state.rejectedFiles = [];
    state.cmdEntries = [];
    state.activeCmdIndex = 0;
    state.colorClusters = [];
    state.openClusterNames.clear();
    state.surpriseSnapshots.clear();
    resetSurpriseTargeting();
    state.inspectorDirty = false;
    state.detectedEsfId = null;
    state.detectedCharacterName = null;
    state.detectedCostume = null;
    state.customMdfMaterials = [];
    state.expectedMaterialParts = expectedMaterialParts();
    state.hairHighlights = new Map();
    state.defaultFileColors = null;
    state.stockMaterialColors = null;
    state.customMaterialMappings = [];
    state.materialDefaultTargets = [];
    state.materialDefaultBuffers.clear();
    resetDuplicateScope();
    state.paletteDuplicate.undo = null;
    hideStatus(colorStateStatus);
}

function clearScreenshot() {
    if (state.screenshotObjectUrl) URL.revokeObjectURL(state.screenshotObjectUrl);
    state.screenshotFile = null;
    state.screenshotObjectUrl = null;
    state.screenshotZipName = null;
    if (screenshotPreview) screenshotPreview.removeAttribute("src");
    screenshotPreviewWrap?.classList.add("hidden");
    if (screenshotStatus) screenshotStatus.textContent = "Drop a PNG or JPG here, or click to browse.";
}

function clearReferenceImages() {
    for (const image of state.referenceImages) {
        if (typeof image?.src === "string" && image.src.startsWith("blob:")) {
            URL.revokeObjectURL(image.src);
        }
    }
    state.referenceImages = [];
    state.referenceImageIndex = 0;
    state.referenceLoading = false;
    renderReferenceViewer();
}

async function handleModZip(file) {
    if (file.size > MAX_MOD_ZIP_BYTES) {
        throw new Error(`Mod ZIP is ${formatGiB(file.size)}, over the ${formatGiB(MAX_MOD_ZIP_BYTES)} import limit.`);
    }
    showStatus(parserStatus, "", "Reading mod ZIP locally…");
    parserPanel?.classList.remove("hidden");
    setZipImportProgress("Reading mod ZIP…", 0);
    try {
        const zipData = await readZipWithProgress(file);
        setZipImportProgress("Unpacking mod files…", 100, { indeterminate: true });
        let entries;
        try {
            entries = await unzipArchive(new Uint8Array(zipData), { maxUnpackedBytes: MAX_MOD_UNPACKED_BYTES });
        } catch (error) {
            if (error?.code !== "ZIP_TOO_LARGE") throw error;
            throw new Error(`Mod ZIP unpacks to ${formatGiB(error.unpackedBytes)}, over the ${formatGiB(MAX_MOD_UNPACKED_BYTES)} limit.`);
        }

        const paths = Object.keys(entries).filter(path => !path.endsWith("/"));
        // Backups contain valid CMD filenames too, but they are restore sources,
        // never live mod files to load into the editor automatically.
        const livePaths = paths.filter(path => !isColorBackupPath(path));
        // Palette 000 is an empty/internal palette in mod ZIPs and produces an
        // unhelpful non-editable entry. Preserve it in the archive, but do not
        // expose it to ZIP target discovery or the editor. Direct CMD uploads
        // intentionally retain their existing inspection behavior.
        const zipEditablePaths = livePaths.filter(path => {
            const metadata = parseStandardCmdFilename(zipEntryBaseName(path));
            return !metadata || metadata.paletteNumber !== 0;
        });
        const allStandardCmdPaths = zipEditablePaths.filter(path =>
            parseStandardCmdFilename(zipEntryBaseName(path)),
        );
        const modinfoPaths = paths.filter(path => zipEntryBaseName(path).toLowerCase() === "modinfo.ini");
        const editableTargets = discoverEditableCmdTargets(zipEditablePaths, modinfoPaths, parseCmdFilename);
        const selectedTarget = await chooseEditableCmdTarget(editableTargets, entries);
        if (editableTargets.length && !selectedTarget) {
            throw new DOMException("Mod target selection was cancelled.", "AbortError");
        }
        const standardCmdPaths = selectedTarget?.cmdPaths || allStandardCmdPaths;
        const selectedRoot = selectedTarget?.root ?? null;
        const standardScopes = standardCmdPaths
            .map(path => parseCmdFilename(zipEntryBaseName(path)))
            .filter(Boolean);
        const standardScopeKeys = new Set(standardScopes.map(metadata => (
            `${metadata.esfId}|${metadata.costumeFolder}|${metadata.version}`
        )));
        const referenceCmdPaths = livePaths.filter(path => {
            if (selectedRoot != null && !path.startsWith(selectedRoot)) return false;
            const metadata = parseCmdFilename(zipEntryBaseName(path));
            return Boolean(
                metadata
                && (metadata.variant === "ex" || metadata.variant === "dx")
                && metadata.paletteNumber >= 1
                && standardScopeKeys.has(
                    `${metadata.esfId}|${metadata.costumeFolder}|${metadata.version}`,
                ),
            );
        });
        const loadedCmdPaths = standardCmdPaths.concat(referenceCmdPaths);
        const loadedReferencePathSet = new Set(referenceCmdPaths);
        const ignoredVariantCount = livePaths.filter(path => {
            if (selectedRoot != null && !path.startsWith(selectedRoot)) return false;
            const metadata = parseCmdFilename(zipEntryBaseName(path));
            return metadata && metadata.variant !== "standard" && !loadedReferencePathSet.has(path);
        }).length;
        const cmdEntries = loadedCmdPaths
            .map(path => new File([entries[path]], zipEntryBaseName(path), { type: "application/octet-stream" }));

        // Some mod managers ZIP the mod contents directly, while others include
        // one enclosing folder. Accept either layout and preserve it verbatim.
        // Bundles commonly contain sibling Hair and Outfit submods. CMD files
        // belong to the nearest enclosing modinfo.ini, not whichever metadata
        // file happened to appear first in ZIP order.
        const modinfoPath = selectedTarget?.modinfoPath
            || findOwningModinfoPath(standardCmdPaths, modinfoPaths)
            || modinfoPaths[0]
            || null;
        const modinfoText = modinfoPath ? new TextDecoder().decode(entries[modinfoPath]) : "";
        const namedScreenshot = parseModinfoValue(modinfoText, "screenshot").replace(/\\/g, "/");
        const modRoot = zipEntryDirectory(modinfoPath);
        const screenshotPath = paths.find(path => path === namedScreenshot || path === `${modRoot}${namedScreenshot}`)
            || paths.find(path => zipEntryDirectory(path) === modRoot && /\.(png|jpe?g|webp)$/i.test(path))
            || null;

        if (!cmdEntries.length) {
            const targets = detectCmdPaletteTarget(livePaths, modinfoPaths);
            if (!targets.length) {
                throw new Error("This ZIP has no CMD files and does not expose a detectable SF6 character/outfit path.");
            }
            resetLoadedCmdState();
            clearReferenceImages();
            clearScreenshot();
            const modinfoByRoot = Object.fromEntries(modinfoPaths.map(path => [zipEntryDirectory(path), path]));
            state.importedMod = {
                entries, modinfoPath, modinfoText, sourceName: file.name, referenceImagePath: screenshotPath,
                cmdPaths: {}, hadLiveCmd: {}, lastZipExportBuffers: {}, modinfoByRoot,
                paletteTarget: targets[0], paletteTargets: targets,
                colorBackupManifest: readColorBackupManifest(entries, zipEntryDirectory(modinfoPath)),
            };
            syncColorBackupOptionForImport(entries, zipEntryDirectory(modinfoPath));
            renderColorBackupPanel();
            selectFallbackPaletteTarget(targets[0]);
            if (colorLibraryHeading) colorLibraryHeading.textContent = "This mod has no CMD palette files.";
            if (colorLibraryDetection) colorLibraryDetection.textContent = targets.length === 1
                ? ` Detected ${SF6_CHARACTERS[targets[0].esfId] || targets[0].esfId}, Outfit ${Number(targets[0].costumeFolder)}.`
                : " Select which detected character and outfit should receive CMD colors.";
            renderColorLibraryTargetDropdown(targets);
            colorLibraryTargetField?.classList.toggle("hidden", targets.length < 2);
            colorLibraryPanel?.classList.remove("hidden", "bad");
            colorLibraryPanel?.classList.add("warn");
            requestAnimationFrame(() => {
                colorLibraryPanel?.scrollIntoView({ behavior: "smooth", block: "center" });
            });
            await prepareColorLibraryPicker();
            return;
        }

        resetLoadedCmdState();
        clearReferenceImages();
        clearScreenshot();
        state.importedMod = {
            entries,
            selectedRoot,
            selectedTarget,
            requiredTargetSelection: editableTargets.length > 1,
            modinfoPath,
            modinfoText,
            sourceName: file.name,
            referenceImagePath: screenshotPath,
            cmdPaths: Object.fromEntries(loadedCmdPaths.map(path => [
                cmdIdentityKey(parseCmdFilename(zipEntryBaseName(path))),
                path,
            ])),
            hadLiveCmd: Object.fromEntries(loadedCmdPaths.map(path => [path, true])),
            lastZipExportBuffers: {},
            modinfoByRoot: Object.fromEntries(modinfoPaths.map(path => [zipEntryDirectory(path), path])),
            colorBackupManifest: readColorBackupManifest(entries, zipEntryDirectory(modinfoPath)),
        };
        syncColorBackupOptionForImport(entries, zipEntryDirectory(modinfoPath));
        state.customMaterialMappings = state.importedMod.colorBackupManifest.customMaterials
            .map(mapping => ({ ...mapping, customizeColorIndexes: mapping.customizeColorIndexes.slice() }));
        setImportedModMetadata(
            modinfoText,
            editableTargets.length > 1
                ? selectedTargetZipFilename(file.name, selectedTarget, entries)
                : file.name,
        );
        if (screenshotPath) {
            setScreenshot(
                new File([entries[screenshotPath]], zipEntryBaseName(screenshotPath), { type: imageMimeType(screenshotPath) }),
                screenshotPath,
            );
        }
        setZipImportProgress("Loading CMD files…", 100, { indeterminate: true });
        await handleFiles(cmdEntries);
        state.cmdEntries.forEach(cmd => {
            state.importedMod.lastZipExportBuffers[cmdIdentityKey(cmd.metadata)] = cmd.workingBuffer.slice(0);
        });
        const mdfRefresh = await refreshDiscoveredCustomMaterials();
        if (!mdfRefresh) return;
        const loadedMeta = state.cmdEntries[0]?.metadata;
        const targetLivePaths = selectedRoot == null
            ? livePaths
            : livePaths.filter(path => path.startsWith(selectedRoot));
        const targetModinfoPaths = selectedTarget?.modinfoPath ? [selectedTarget.modinfoPath] : modinfoPaths;
        const detectedTarget = detectCmdPaletteTarget(
            targetLivePaths,
            targetModinfoPaths,
        ).find(target => (
            target.esfId === loadedMeta?.esfId
            && target.costumeFolder === loadedMeta?.costumeFolder
        ));
        const paletteTarget = detectedTarget || {
            esfId: loadedMeta.esfId,
            costumeFolder: loadedMeta.costumeFolder,
            modRoots: [modRoot],
        };
        state.importedMod.paletteTarget = paletteTarget;
        const missing = missingPaletteNumbers(paletteTarget);
        if (missing.length) {
            if (colorLibraryHeading) {
                colorLibraryHeading.textContent = `This mod includes ${10 - missing.length} of 10 CMD palette files.`;
            }
            if (colorLibraryDetection) {
                colorLibraryDetection.textContent = ` Add ${paletteNumberList(missing)} from SF6 Colors.zip. Existing mod colors will be kept.`;
            }
            colorLibraryTargetField?.classList.add("hidden");
            colorLibraryPanel?.classList.remove("hidden", "bad");
            colorLibraryPanel?.classList.add("warn");
            await prepareColorLibraryPicker();
        } else {
            delete state.importedMod.paletteTarget;
            colorLibraryPanel?.classList.add("hidden");
        }
        renderColorBackupPanel();
        showStatus(
            parserStatus,
            mdfRefresh.fallbackWarning ? "warn" : "good",
            `Imported ${cmdEntries.length} CMD file${cmdEntries.length === 1 ? "" : "s"} from ${modTargetName(selectedTarget || { root: modRoot, modinfoPath }, entries)}.`
            + (referenceCmdPaths.length ? ` Includes ${referenceCmdPaths.length} EX/DX file${referenceCmdPaths.length === 1 ? "" : "s"}.` : "")
            + (ignoredVariantCount ? ` Ignored ${ignoredVariantCount} non-selected variant file${ignoredVariantCount === 1 ? "" : "s"}.` : "")
            + " Other mod files will be preserved on ZIP export."
            + mdfRefresh.fallbackWarning,
        );
    } finally {
        hideZipImportProgress();
    }
}

async function loadCmdsFromColorLibrary(file) {
    const target = state.importedMod?.paletteTarget;
    if (!target) throw new Error("Load an eligible mod ZIP before selecting SF6 Colors.zip.");
    if (file.size > MAX_MOD_ZIP_BYTES) throw new Error(`SF6 Colors.zip is over the ${formatGiB(MAX_MOD_ZIP_BYTES)} import limit.`);
    setZipImportProgress("Reading SF6 Colors.zip…", 0);
    try {
        const zipData = await readZipWithProgress(file);
        setZipImportProgress("Finding matching CMD colors…", 100, { indeterminate: true });
        const libraryEntries = await unzipArchive(new Uint8Array(zipData));
        const neededPalettes = new Set(missingPaletteNumbers(target));
        if (!neededPalettes.size) throw new Error("All Colors 1–10 are already loaded from this mod.");
        // Missing standard Colors 1–10 plus every EX/DX palette for this
        // outfit that the mod does not already carry. Loaded files win.
        const loadedKeys = new Set(state.cmdEntries.map(cmd => cmdIdentityKey(cmd.metadata)));
        const matchingByKey = new Map();
        Object.entries(libraryEntries).forEach(([path, bytes]) => {
            const meta = parseCmdFilename(zipEntryBaseName(path));
            if (meta?.esfId !== target.esfId || meta.costumeFolder !== target.costumeFolder) return;
            if (meta.variant === "standard" && !neededPalettes.has(meta.paletteNumber)) return;
            if (meta.variant !== "standard" && meta.paletteNumber < 1) return;
            const key = cmdIdentityKey(meta);
            if (loadedKeys.has(key) || matchingByKey.has(key)) return;
            matchingByKey.set(key, [path, bytes]);
        });
        const matching = [...matchingByKey.values()]
            .sort(([a], [b]) => compareValidatedFiles(
                { metadata: parseCmdFilename(zipEntryBaseName(a)) },
                { metadata: parseCmdFilename(zipEntryBaseName(b)) },
            ));
        const addedStandardCount = matching.filter(([path]) => (
            parseCmdFilename(zipEntryBaseName(path)).variant === "standard"
        )).length;
        const addedVariantCount = matching.length - addedStandardCount;
        if (!addedStandardCount) {
            throw new Error(`SF6 Colors.zip has none of the missing standard CMD files for ${SF6_CHARACTERS[target.esfId] || target.esfId}, Outfit ${Number(target.costumeFolder)}.`);
        }
        const cmdFiles = matching.map(([path, bytes]) => new File([bytes], zipEntryBaseName(path), { type: "application/octet-stream" }));
        const modRoots = target.modRoots?.length ? target.modRoots : [zipEntryDirectory(state.importedMod.modinfoPath)];
        const cmdDirectoryForRoot = root => {
            const suffix = new RegExp(
                `^(.*natives/stm/product/model/esf/${target.esfId}/${target.costumeFolder}/)`,
                "i",
            );
            const existingPath = Object.keys(state.importedMod.entries).find(path =>
                path.startsWith(root) && suffix.test(path),
            );
            const match = existingPath?.match(suffix);
            // Preserve the archive's exact path casing. ZIP entries are case-sensitive,
            // and a parallel STM/Product/Model path can be ignored by the mod manager.
            return match?.[1]
                || `${root}natives/STM/Product/Model/esf/${target.esfId}/${target.costumeFolder}/`;
        };
        const libraryCmdPaths = Object.fromEntries(matching.map(([path]) => {
            const meta = parseCmdFilename(zipEntryBaseName(path));
            return [cmdIdentityKey(meta), modRoots.map(root =>
                `${cmdDirectoryForRoot(root)}${zipEntryBaseName(path)}`,
            )];
        }));
        state.importedMod.cmdPaths = {
            ...state.importedMod.cmdPaths,
            ...libraryCmdPaths,
        };
        // Colors that were already loaded keep their export baseline, and with it any unsaved edits.
        const alreadyLoaded = new Set(state.cmdEntries);
        await handleFiles(cmdFiles);
        state.cmdEntries.filter(cmd => !alreadyLoaded.has(cmd)).forEach(cmd => {
            state.importedMod.lastZipExportBuffers[cmdIdentityKey(cmd.metadata)] = cmd.workingBuffer.slice(0);
        });
        state.importedMod.externalCustomMaterialSources = resolveExternalCustomMaterialSources(
            libraryEntries,
            target,
        );
        const mdfRefresh = await refreshDiscoveredCustomMaterials();
        if (!mdfRefresh) return;
        const stillMissing = missingPaletteNumbers(target);
        if (stillMissing.length) {
            if (colorLibraryHeading) colorLibraryHeading.textContent = `This mod includes ${10 - stillMissing.length} of 10 CMD palette files.`;
            if (colorLibraryDetection) colorLibraryDetection.textContent = ` SF6 Colors.zip is still missing ${paletteNumberList(stillMissing)}.`;
        } else {
            delete state.importedMod.paletteTarget;
            colorLibraryPanel?.classList.add("hidden");
        }
        renderColorBackupPanel();
        showStatus(
            parserStatus,
            mdfRefresh.fallbackWarning ? "warn" : "good",
            `Kept ${state.cmdEntries.length - matching.length} CMD file${state.cmdEntries.length - matching.length === 1 ? "" : "s"} from the mod and added ${addedStandardCount} missing color${addedStandardCount === 1 ? "" : "s"} from SF6 Colors.zip.`
            + (addedVariantCount ? ` Also added ${addedVariantCount} EX/DX color${addedVariantCount === 1 ? "" : "s"}.` : "")
            + mdfRefresh.fallbackWarning,
        );
    } finally {
        hideZipImportProgress();
    }
}

function showColorLibraryError(error) {
    const message = error?.message || String(error);
    if (colorLibraryDetection) colorLibraryDetection.textContent = ` ${message}`;
    colorLibraryPanel?.classList.remove("warn");
    colorLibraryPanel?.classList.add("bad");
    colorLibraryPanel?.scrollIntoView({ behavior: "smooth", block: "center" });
}

async function handleFiles(fileCollection) {
    const incoming = Array.from(fileCollection ?? []);
    if (incoming.length === 0) return;

    hideStatus(applyStatus);
    hideStatus(buildStatus);
    hideStatus(exportCmdStatus);

    const validated = [];
    for (const file of incoming) {
        validated.push(await validateFile(file));
    }

    const acceptedIncoming = validated.filter(e => e.ok);
    const rejectedIncoming = validated
        .filter(e => !e.ok)
        .map(entry => ({
            file: entry.file,
            reason: entry.reason,
        }));

    if (acceptedIncoming.length === 0) {
        state.rejectedFiles = rejectedIncoming;
        renderFileSummary();
        showStatus(
            parserStatus,
            "bad",
            rejectedIncoming[0]?.reason || "No valid CMD files selected.",
        );
        parserPanel?.classList.remove("hidden");
        revealStatus(parserStatus);
        return;
    }

    // Append when CMDs are already loaded; otherwise start a new set.
    const existingEntries = state.cmdEntries.slice();
    const existingFiles = state.files.slice();
    const hasExisting = existingEntries.length > 0;

    const baselineMeta = hasExisting
        ? existingEntries[0].metadata
        : acceptedIncoming[0].metadata;

    const mismatched = [];
    const matched = [];

    for (const entry of acceptedIncoming) {
        if (
            entry.metadata.esfId !== baselineMeta.esfId
            || entry.metadata.costumeFolder !== baselineMeta.costumeFolder
        ) {
            mismatched.push({
                file: entry.file,
                reason:
                    hasExisting
                        ? `Must match loaded set (${baselineMeta.characterName} C${baselineMeta.costumeNumber}).`
                        : "CMD files must use the same character and outfit.",
            });
        } else {
            matched.push(entry);
        }
    }

    if (matched.length === 0) {
        state.rejectedFiles = rejectedIncoming.concat(mismatched);
        renderFileSummary();
        showStatus(
            parserStatus,
            "bad",
            mismatched[0]?.reason
            || "No CMD files matched the current character/outfit.",
        );
        parserPanel?.classList.remove("hidden");
        revealStatus(parserStatus);
        return;
    }

    if (typeRegistry === null) {
        typeRegistry = await loadSf6TypeRegistry();
    }

    const existingKeys = new Set(
        existingEntries.map(cmd => cmdIdentityKey(cmd.metadata)),
    );

    const duplicates = [];
    const toAdd = [];

    for (const entry of matched) {
        const key = cmdIdentityKey(entry.metadata);
        if (existingKeys.has(key)) {
            duplicates.push({
                file: entry.file,
                reason: "Already loaded (same character/outfit/palette).",
            });
            continue;
        }
        existingKeys.add(key);
        toAdd.push(entry);
    }

    const previousActiveKey = hasExisting
        ? cmdIdentityKey(existingEntries[state.activeCmdIndex]?.metadata)
        : null;

    const newlyParsed = [];
    for (const entry of toAdd) {
        const cmd = await parseCmdEntry(entry);
        // Resolve supplied MDFs before saved mappings can rebuild Color 1.
        if (!state.materialDefaultTargets.length) refreshMaterialDefaultTargets(cmd.metadata);
        newlyParsed.push(applyCustomMappingsToCmdEntry(cmd));
    }

    // Keep existing working buffers / edits; only append new CMDs.
    state.cmdEntries = existingEntries.concat(newlyParsed);
    state.files = existingFiles.concat(toAdd);
    state.rejectedFiles = rejectedIncoming.concat(mismatched, duplicates);
    state.detectedEsfId = baselineMeta.esfId;
    state.detectedCharacterName = baselineMeta.characterName;
    state.detectedCostume = baselineMeta.costumeNumber;

    sortCmdEntriesInPlace();

    if (state.cmdEntries.length === 0) {
        throw new Error("No CMD files parsed.");
    }

    let nextActive = 0;
    if (previousActiveKey) {
        const kept = state.cmdEntries.findIndex(
            cmd => cmdIdentityKey(cmd.metadata) === previousActiveKey,
        );
        if (kept >= 0) nextActive = kept;
    } else if (newlyParsed.length) {
        const firstNewKey = cmdIdentityKey(newlyParsed[0].metadata);
        const idx = state.cmdEntries.findIndex(
            cmd => cmdIdentityKey(cmd.metadata) === firstNewKey,
        );
        if (idx >= 0) nextActive = idx;
    }

    state.activeCmdIndex = nextActive;
    state.colorClusters = state.cmdEntries[nextActive].colorClusters;
    // Don't wipe dirty state for already-edited CMDs when appending.
    if (!hasExisting) state.inspectorDirty = false;

    refreshMaterialDefaultTargets();
    attachMaterialDefaultEditMetadata();
    resetSyncSelections();
    await loadReferenceImages();

    renderFileSummary();
    renderActiveCmdControls();
    renderColorClusters(state.colorClusters);
    renderSyncPanels();
    renderCurrentChanges();
    updateExportButtons();

    colorPanel?.classList.remove("hidden");
    colorReplacePanel?.classList.remove("hidden");
    currentChangesPanel?.classList.remove("hidden");
    outputPanel?.classList.remove("hidden");
    updateZipFileNameField();
    parserPanel?.classList.remove("hidden");

    if (modNameInput && !modNameInput.value.trim()) {
        modNameInput.value =
            `${state.detectedCharacterName} C${state.detectedCostume} Colors`;
    }

    const addedCount = newlyParsed.length;
    const referenceAddedCount = newlyParsed.filter(cmd => isReferenceCmdMetadata(cmd.metadata)).length;
    const skipCount = duplicates.length + mismatched.length + rejectedIncoming.length;
    let msg =
        addedCount > 0
            ? (
                hasExisting
                    ? `Added ${addedCount} CMD file${addedCount === 1 ? "" : "s"} (${state.cmdEntries.length} total).`
                    : `${state.cmdEntries.length} CMD file${state.cmdEntries.length === 1 ? "" : "s"} loaded.`
            )
            : `No new CMD files added (${state.cmdEntries.length} already loaded).`;

    if (skipCount > 0) {
        msg += ` Skipped ${skipCount}.`;
    }
    if (referenceAddedCount > 0) {
        msg += ` Includes ${referenceAddedCount} EX/DX file${referenceAddedCount === 1 ? "" : "s"}.`;
    }

    showStatus(
        parserStatus,
        skipCount > 0 ? "warn" : (addedCount > 0 ? "good" : "warn"),
        msg,
    );
    revealStatus(parserStatus);
}



// ============================================================
// @anchor buffer-mutation
// BUFFER MUTATION
// ============================================================

function writeRgbaAtOffset(buffer, offset, rgba) {
    const bytes = new Uint8Array(buffer);
    bytes[offset] = clampByte(rgba[0]);
    bytes[offset + 1] = clampByte(rgba[1]);
    bytes[offset + 2] = clampByte(rgba[2]);
    bytes[offset + 3] = clampByte(rgba[3]);
}

function writeEnableAtOffset(buffer, offset, byteLength, enabled) {
    if (!Number.isInteger(offset) || offset < 0) return false;
    const bytes = new Uint8Array(buffer);
    const value = enabled ? 1 : 0;
    const len = byteLength > 0 ? byteLength : 1;

    if (offset + len > bytes.length) return false;

    if (len >= 4) {
        bytes[offset] = value;
        bytes[offset + 1] = 0;
        bytes[offset + 2] = 0;
        bytes[offset + 3] = 0;
    } else {
        bytes[offset] = value;
    }
    return true;
}

// REasy refreshes every RSZ instance-table CRC during build(). CMD source
// files can contain older CRCs, but game-ready edits must use the canonical
// values from the active type registry. Keep the in-place model while making
// the exported instance table match REasy's output.
function synchronizeCmdInstanceCrcs(cmd) {
    const instanceOffset = cmd?.rszInspection?.header?.absoluteInstanceOffset;
    const instances = cmd?.rszInspection?.instanceInfos;
    if (!Number.isInteger(instanceOffset) || !Array.isArray(instances)) return 0;

    const view = new DataView(cmd.workingBuffer);
    let changed = 0;

    for (const instance of instances) {
        if (!instance?.typeId) continue;

        const crcText = typeRegistry?.getTypeInfo(instance.typeId)?.crc;
        const crc = Number.parseInt(String(crcText ?? ""), 16);
        if (!Number.isInteger(crc) || crc < 0 || crc > 0xFFFFFFFF) continue;

        const crcOffset = instanceOffset + (instance.index * 8) + 4;
        if (crcOffset < 0 || crcOffset + 4 > cmd.workingBuffer.byteLength) continue;
        if (view.getUint32(crcOffset, true) === crc) continue;

        view.setUint32(crcOffset, crc, true);
        // Export refreshes metadata without changing colors. Keep the undo
        // comparison current so exporting does not invalidate a Freecam undo;
        // the pre-import buffer remains exact, and later edits still differ.
        if (freecamUndo?.cmd === cmd && freecamUndo.afterBuffer.byteLength === cmd.workingBuffer.byteLength) {
            new DataView(freecamUndo.afterBuffer).setUint32(crcOffset, crc, true);
        }
        changed += 1;
    }

    return changed;
}

function findSlotByOffset(cmdEntry, offset) {
    for (const cluster of cmdEntry.colorClusters) {
        for (const color of cmdColorSlots(cluster)) {
            if (color.color?.absoluteOffset === offset) return { cluster, color };
        }
    }
    return null;
}

function updateColorModelAtOffset(cmdEntry, offset, rgba) {
    for (const cluster of cmdEntry.colorClusters) {
        for (const slot of cmdColorSlots(cluster)) {
            if (slot.color?.absoluteOffset !== offset) continue;
            const c = slot.color;
            c.r = clampByte(rgba[0]);
            c.g = clampByte(rgba[1]);
            c.b = clampByte(rgba[2]);
            c.a = clampByte(rgba[3]);
            c.hex = rgbaToHexString(rgba);
            c.rawHex = rgba
                .map(x => clampByte(x).toString(16).padStart(2, "0").toUpperCase())
                .join(" ");
        }
    }
}

function forceEnableSlot(cmdEntry, slot) {
    if (!slot?.enable || !Number.isInteger(slot.enable.absoluteOffset)) {
        return false;
    }

    const ok = writeEnableAtOffset(
        cmdEntry.workingBuffer,
        slot.enable.absoluteOffset,
        slot.enable.byteLength ?? 1,
        true,
    );

    if (ok) {
        slot.enabled = true;
        slot.enable.value = true;
    }
    return ok;
}

function getMaterial(cmdEntry, materialName) {
    if (!cmdEntry) return null;
    return (
        cmdEntry.colorClusters.find(c => c.name === materialName)
        ?? null
    );
}

function getColorSlot(cmdEntry, materialName, slotIndex) {
    const material = getMaterial(cmdEntry, materialName);
    if (!material) return null;
    return material.colors.find(c => c.index === slotIndex) ?? null;
}

function setCmdColorSlot(cmdEntry, materialName, slotIndex, cmdRgba, { forceEnable = true } = {}) {
    const slot = getColorSlot(cmdEntry, materialName, slotIndex);
    if (!isSlotEditable(slot)) return false;

    applyColorSlotEdit(planColorSlotEdit(cmdEntry, slot, cmdRgba, { forceEnable }));
    return true;
}

function applyColorEdit(color, rgba) {
    const cmd = state.cmdEntries[state.activeCmdIndex];
    if (!cmd || !isSlotEditable(color)) return;

    applyColorSlotEdit(planColorSlotEdit(cmd, color, rgba));

    state.inspectorDirty = true;
    updateInspectorDirtyUi();
    renderCurrentChanges();
    renderSyncPanels();
    updateExportButtons();
}

function setCmdColorParameter(cmd, materialName, parameter, rgba) {
    const address = normalizeCmdColorParameter(parameter);
    if (!address) return false;
    return setCmdColorSlot(cmd, materialName, address.index, rgba, { forceEnable: true });
}

// Blend Rate / Roughness / Metalness live in each slot's Option instance.
// Ordinary edits patch the CMD (Enable byte + float32) in place. Standard
// Color 1 with the mod's own MDF keeps baseline-inactive settings inactive;
// those edit the matching existing MDF float instead (CustomizeColor_N_BlendRate,
// CustomizeRoughness_N, CustomizeMetal_N), like inactive Color 1 colors.
function cmdSemanticBaseline(cmd) {
    return cmd.semanticBaselineBuffer ?? cmd.originalBuffer;
}

const SURFACE_LOCKED_REASON = "Color 1 of this mod keeps this setting in its material file, so it can't be turned on in the CMD.";
const SURFACE_NO_DEFAULT_REASON = "This mod's material file doesn't include this setting, so Color 1 can't change it.";

function surfaceEditBlockedReason(cmd, slot, key, { activate = false } = {}) {
    const label = surfaceLabel(key);
    if (!cmd || !slot || slot.error) return "This slot cannot be edited.";
    const field = slot.surface?.[key];
    if (!field) return `This slot has no ${label} setting.`;
    if (!isSurfaceFieldWritable(cmd.workingBuffer, field)) return `This slot's ${label} setting has no safe editable offset.`;
    if (slot.surface.shared) {
        return "This slot shares its Blend Rate, Roughness and Metalness with another slot added for a custom material, so they can't be changed on their own.";
    }
    if (slot.materialEditBlockedReason) return slot.materialEditBlockedReason;
    if (activate && slot.surfaceDefaultLocked) {
        const baseline = readSurfaceField(cmdSemanticBaseline(cmd), field);
        if (baseline && !baseline.enabled) return SURFACE_LOCKED_REASON;
    }
    return null;
}

/**
 * Where an edit to this slot setting goes:
 *   { kind: "cmd" }                       the CMD's own Enable + value
 *   { kind: "default", targets }          the mod MDF's existing float (Color 1)
 *   { kind: "blocked", reason }
 */
function surfaceEditRoute(cmd, slot, key) {
    const reason = surfaceEditBlockedReason(cmd, slot, key);
    if (reason) return { kind: "blocked", reason };
    if (slot.surfaceDefaultLocked) {
        const baseline = readSurfaceField(cmdSemanticBaseline(cmd), slot.surface[key]);
        if (baseline && !baseline.enabled) {
            const targets = slot.surfaceDefaultTargets?.[key] ?? [];
            return targets.length ? { kind: "default", targets } : { kind: "blocked", reason: SURFACE_NO_DEFAULT_REASON };
        }
    }
    return { kind: "cmd" };
}

function materialDefaultScalar(target, key, slotIndex) {
    return (target?.customizeScalars ?? []).find(scalar => scalar.key === key && scalar.index === slotIndex) ?? null;
}

function originalMaterialDefaultScalar(target, key, slotIndex) {
    const record = state.materialDefaultBuffers.get(target.sourcePath);
    const material = record?.originalMaterials.find(candidate => candidate.materialIndex === target.materialIndex);
    return materialDefaultScalar(material, key, slotIndex);
}

function canEditSlotSurface(cmd, slot, key) {
    const route = surfaceEditRoute(cmd, slot, key);
    if (route.kind !== "cmd") return route.kind === "default";
    const current = readSurfaceField(cmd.workingBuffer, slot.surface[key]);
    // A field that is already on can always be edited or turned off.
    return !surfaceEditBlockedReason(cmd, slot, key, { activate: !current?.enabled });
}

/** Write one value into every MDF target of a Color 1 setting. True when bytes changed. */
function writeSurfaceDefault(slot, key, targets, value) {
    // Patch every target first so a failing target leaves all MDFs unchanged.
    const patched = new Map();
    for (const target of targets) {
        const record = state.materialDefaultBuffers.get(target.sourcePath);
        if (!record) throw new Error("Load the complete mod ZIP to edit this shared material default.");
        const patch = writeMaterialDefaultScalar(patched.get(target.sourcePath) ?? record.workingBuffer, zipEntryBaseName(target.sourcePath),
            target.name, key, slot.index, value, { materialIndex: target.materialIndex });
        if (patch.changed) patched.set(target.sourcePath, patch.buffer);
    }
    for (const [sourcePath, buffer] of patched) state.materialDefaultBuffers.get(sourcePath).workingBuffer = buffer;
    const changed = patched.size > 0;
    if (changed) {
        refreshMaterialDefaultTargets();
        attachMaterialDefaultEditMetadata();
    }
    return changed;
}

/** Restore the original MDF float of a Color 1 setting in every target. */
function revertSurfaceDefault(slot, key, targets) {
    let changed = false;
    for (const target of targets) {
        const record = state.materialDefaultBuffers.get(target.sourcePath);
        const original = originalMaterialDefaultScalar(target, key, slot.index);
        const current = materialDefaultScalar(target, key, slot.index);
        if (!record || !original || !current || original.dataOffset !== current.dataOffset) continue;
        const bytes = new Uint8Array(record.originalBuffer, original.dataOffset, 4);
        const working = new Uint8Array(record.workingBuffer, original.dataOffset, 4);
        if (bytes.every((byte, index) => byte === working[index])) continue;
        working.set(bytes);
        changed = true;
    }
    if (changed) {
        refreshMaterialDefaultTargets();
        attachMaterialDefaultEditMetadata();
    }
    return changed;
}

/**
 * Write { enabled, value } for one slot setting. Returns true when bytes changed.
 * On the MDF route only the value applies; the CMD setting stays inactive.
 */
function setSlotSurface(cmd, slot, key, { enabled, value } = {}) {
    if (value !== undefined && (typeof value !== "number" || !Number.isFinite(Math.fround(value)))) {
        throw new RangeError(`${surfaceLabel(key)} must be a finite number.`);
    }
    const route = surfaceEditRoute(cmd, slot, key);
    if (route.kind === "blocked") throw new Error(route.reason);
    if (route.kind === "default") {
        if (enabled === false) return false;
        return value === undefined ? false : writeSurfaceDefault(slot, key, route.targets, value);
    }
    const field = slot.surface[key];
    const reason = surfaceEditBlockedReason(cmd, slot, key, { activate: enabled === true });
    if (reason) throw new Error(reason);
    const current = readSurfaceField(cmd.workingBuffer, field);
    const next = {
        enabled: typeof enabled === "boolean" ? enabled : current.enabled,
        value: value === undefined ? current.value : Math.fround(value),
    };
    if (surfaceStatesEqual(current, next)) return false;
    // Keep an untouched stored value byte-for-byte when only Enable changes.
    writeSurfaceField(cmd.workingBuffer, field, {
        enabled: next.enabled,
        value: Object.is(Math.fround(current.value), Math.fround(next.value)) ? undefined : next.value,
    });
    return true;
}

function slotSurfaceChanges(baseline, working, slot) {
    const changes = [];
    for (const key of SURFACE_KEYS) {
        const field = slot?.surface?.[key];
        if (!field || !surfaceFieldBytesDiffer(baseline, working, field)) continue;
        const before = readSurfaceField(baseline, field);
        const after = readSurfaceField(working, field);
        if (!before || !after) continue;
        changes.push({ key, before, after });
    }
    return changes;
}

function revertSlotSurface(cmd, slot) {
    for (const key of SURFACE_KEYS) {
        const field = slot?.surface?.[key];
        if (field) copySurfaceFieldBytes(cmd.workingBuffer, cmdSemanticBaseline(cmd), field);
    }
}

function describeSurfaceChange(change) {
    return `${surfaceLabel(change.key)}: ${formatSurfaceState(change.before, change.key)} → ${formatSurfaceState(change.after, change.key)}`;
}

// Source surface for a copy: the exact stored state of each field.
function readSlotSurfaceStates(cmd, slot) {
    const states = {};
    for (const key of SURFACE_KEYS) {
        const field = slot?.surface?.[key];
        states[key] = field ? readSurfaceField(cmd.workingBuffer, field) : null;
    }
    return states;
}

/**
 * Copy source surface states onto a target slot. Fields the target cannot take
 * (missing, shared, or locked) are counted, never forced. With `allowDefault`,
 * a Color 1 setting kept in the mod's MDF takes the source value there, the
 * same way Color Sync writes Color 1 color defaults; a source that is off has
 * no value of its own, so it leaves the target's default alone.
 */
/**
 * Dry-run the material-file writes a sync copy would make (writeMaterialDefaultScalar
 * returns a patched copy and leaves the record alone), so an unwritable target
 * throws before any color or setting of the sync is applied.
 */
function preflightSlotSurfaceCopy(cmd, slot, states) {
    for (const key of SURFACE_KEYS) {
        const source = states?.[key];
        if (!source?.enabled) continue;
        const route = surfaceEditRoute(cmd, slot, key);
        if (route.kind !== "default") continue;
        for (const target of route.targets) {
            const record = state.materialDefaultBuffers.get(target.sourcePath);
            if (!record) throw new Error("Load the complete mod ZIP to edit this shared material default.");
            writeMaterialDefaultScalar(record.workingBuffer, zipEntryBaseName(target.sourcePath), target.name,
                key, slot.index, source.value, { materialIndex: target.materialIndex });
        }
    }
}

function copySlotSurface(cmd, slot, states, { allowDefault = false } = {}) {
    const result = { changed: 0, skipped: 0 };
    for (const key of SURFACE_KEYS) {
        const source = states?.[key];
        if (!source) continue;
        const route = surfaceEditRoute(cmd, slot, key);
        if (route.kind === "default") {
            if (!source.enabled) continue;
            if (!allowDefault) {
                const current = materialDefaultScalar(route.targets[0], key, slot.index);
                if (!current || !Object.is(Math.fround(current.value), Math.fround(source.value))) result.skipped += 1;
                continue;
            }
            if (writeSurfaceDefault(slot, key, route.targets, source.value)) result.changed += 1;
            continue;
        }
        const field = slot?.surface?.[key];
        const current = field ? readSurfaceField(cmd.workingBuffer, field) : null;
        if (current && surfaceStatesEqual(current, source)) continue;
        if (route.kind === "blocked" || surfaceEditBlockedReason(cmd, slot, key, { activate: source.enabled })) {
            result.skipped += 1;
            continue;
        }
        if (setSlotSurface(cmd, slot, key, { enabled: source.enabled, value: source.value })) result.changed += 1;
    }
    return result;
}


// ============================================================
// @anchor sync-engine
// SYNC ENGINE
// ============================================================

function listMaterialNames(cmdEntry = state.cmdEntries[0]) {
    if (!cmdEntry) return [];
    return cmdEntry.colorClusters
        .filter(c => (c.colors?.length ?? 0) > 0)
        .map(c => c.name);
}

function listSlots(cmdEntry, materialName) {
    const material = getMaterial(cmdEntry, materialName);
    return material ? material.colors.slice() : [];
}

function firstEnabledSlotIndex(slots) {
    const enabled = slots.find(s => isSlotEnabled(s) && isSlotEditable(s));
    if (enabled) return enabled.index;
    return slots[0]?.index ?? 0;
}

function isDuplicatePaletteSource(cmd) {
    const meta = cmd?.metadata;
    return Boolean(
        meta
        && (meta.variant === "standard" || meta.variant === "ex" || meta.variant === "dx")
        && meta.paletteNumber >= 1
        && (meta.variant !== "standard" || meta.paletteNumber <= 10),
    );
}

function duplicatePaletteScopeMatches(source, target) {
    const sourceMeta = source?.metadata;
    const targetMeta = target?.metadata;
    return Boolean(
        sourceMeta
        && targetMeta
        && sourceMeta.esfId === targetMeta.esfId
        && sourceMeta.costumeFolder === targetMeta.costumeFolder
        && sourceMeta.version === targetMeta.version,
    );
}

function listDuplicatePaletteSourceIndexes() {
    return state.cmdEntries
        .map((cmd, index) => ({ cmd, index }))
        .filter(({ cmd }) => isDuplicatePaletteSource(cmd));
}

function listDuplicatePaletteTargetIndexes(sourceIndex = state.paletteDuplicate.sourceCmdIndex) {
    const source = state.cmdEntries[sourceIndex];
    if (!isDuplicatePaletteSource(source)) return [];

    return state.cmdEntries
        .map((cmd, index) => ({ cmd, index }))
        .filter(({ cmd, index }) => (
            index !== sourceIndex
            && isDuplicatePaletteSource(cmd)
            && duplicatePaletteScopeMatches(source, cmd)
        ))
        .map(({ index }) => index);
}

function duplicatePaletteSource() {
    return state.cmdEntries[state.paletteDuplicate.sourceCmdIndex] ?? null;
}

// Slots the source palette can hand over: every parsed, editable slot,
// including disabled ones, because the copy carries the Enable state too.
function listDuplicateScopeSlots(source = duplicatePaletteSource()) {
    return (source?.colorClusters ?? []).flatMap(cluster => (
        (cluster.colors ?? [])
            .filter(color => isSlotEditable(color))
            .map(color => ({ materialName: cluster.name, slotIndex: color.index }))
    ));
}

// Selected slots that still exist in the current source, as lookup keys.
// Returns null while the whole palette is being copied.
function duplicateScopeKeys(source = duplicatePaletteSource()) {
    if (state.paletteDuplicate.scopeMode !== "selected") return null;
    const available = new Set(listDuplicateScopeSlots(source).map(slot => (
        materialSlotKey(slot.materialName, slot.slotIndex)
    )));
    return new Set(
        state.paletteDuplicate.scopeSlots
            .map(slot => materialSlotKey(slot.materialName, slot.slotIndex))
            .filter(key => available.has(key)),
    );
}

function resetDuplicateScope() {
    state.paletteDuplicate.scopeMode = "all";
    state.paletteDuplicate.scopeSlots = [];
    duplicateScopeState.expandedMaterials.clear();
}

function resetSyncSelections() {
    const materials = listMaterialNames().filter(name => {
        const slots = listSlots(state.cmdEntries[0], name);
        return slots.length > 0;
    });
    const first = materials[0] ?? "";
    const firstSlots = listSlots(state.cmdEntries[0], first);
    const sourceIndex = firstEnabledSlotIndex(firstSlots);

    state.colorSync.sourceMaterial = first;
    state.colorSync.targetMaterial = first;
    state.colorSync.sourceSlotIndex = sourceIndex;
    state.colorSync.targetSlotIndexes = [];

    state.patternSync.sourceMaterial = first;
    state.patternSync.targetMaterial = first;
    state.patternSync.sourceSlotIndex = sourceIndex;
    state.patternSync.targetSlotIndexes = [];
    state.patternSync.targetCmdIndexes = state.cmdEntries.map((_, i) => i);

    const duplicateSources = listDuplicatePaletteSourceIndexes();
    const defaultDuplicateSource = duplicateSources.find(({ cmd }) => (
        cmd.metadata.variant === "standard"
        && cmd.metadata.paletteNumber === 1
    )) || duplicateSources[0];
    state.paletteDuplicate.sourceCmdIndex = defaultDuplicateSource?.index ?? null;
    state.paletteDuplicate.targetCmdIndexes = defaultDuplicateSource
        ? listDuplicatePaletteTargetIndexes(defaultDuplicateSource.index)
        : [];
    resetDuplicateScope();
    state.paletteDuplicate.undo = null;
}

function applyColorSync() {
    const cmd = state.cmdEntries[state.activeCmdIndex];
    if (!cmd) throw new Error("No active CMD selected.");

    const {
        sourceMaterial,
        sourceSlotIndex,
        targetMaterial,
        targetSlotIndexes,
    } = state.colorSync;

    if (!sourceMaterial || !targetMaterial) {
        throw new Error("Select source and target materials.");
    }
    if (!targetSlotIndexes.length) {
        throw new Error("Select at least one target slot.");
    }

    const source = getColorSlot(cmd, sourceMaterial, sourceSlotIndex);
    if (!isSlotEditable(source)) {
        throw new Error("Source color slot is not editable.");
    }
    if (!isSlotEnabled(source)) {
            throw new Error(
            "Source slot is inactive (Enable=false). Inactive sources are skipped.",
        );
    }

    const rgba = slotRgba(source);
    const surfaceStates = state.colorSync.copySurface ? readSlotSurfaceStates(cmd, source) : null;
    const results = [];

    targetSlotIndexes.forEach(index => {
        const slot = getColorSlot(cmd, targetMaterial, index);
        if (slot) planColorSlotEdit(cmd, slot, rgba);
        if (slot && surfaceStates) preflightSlotSurfaceCopy(cmd, slot, surfaceStates);
    });

    for (const slotIndex of targetSlotIndexes) {
        const changed = setCmdColorSlot(
            cmd,
            targetMaterial,
            slotIndex,
            rgba,
            { forceEnable: true },
        );
        const surface = surfaceStates
            ? copySlotSurface(cmd, getColorSlot(cmd, targetMaterial, slotIndex), surfaceStates, { allowDefault: true })
            : { changed: 0, skipped: 0 };
        results.push({
            file: cmd.file.name,
            slotIndex,
            changed,
            surfaceChanged: surface.changed,
            surfaceSkipped: surface.skipped,
        });
    }

    state.inspectorDirty = true;
    updateInspectorDirtyUi();
    renderColorClusters(cmd.colorClusters);
    renderCurrentChanges();
    renderSyncPanels();
    updateExportButtons();
    return results;
}

function applyPatternSync() {
    const {
        sourceMaterial,
        sourceSlotIndex,
        targetMaterial,
        targetSlotIndexes,
        targetCmdIndexes,
    } = state.patternSync;

    if (!sourceMaterial || !targetMaterial) {
        throw new Error("Select source and target materials.");
    }
    if (!targetSlotIndexes.length) {
        throw new Error("Select at least one target slot.");
    }
    if (!targetCmdIndexes.length) {
        throw new Error("Select at least one target CMD.");
    }

    const results = [];
    let applied = 0;
    let skippedDisabled = 0;
    let surfaceChanged = 0;
    let surfaceSkipped = 0;

    for (const index of targetCmdIndexes) {
        const cmd = state.cmdEntries[index];
        const source = getColorSlot(cmd, sourceMaterial, sourceSlotIndex);
        if (!isSlotEditable(source) || !isSlotEnabled(source)) continue;
        for (const slotIndex of targetSlotIndexes) {
            const slot = getColorSlot(cmd, targetMaterial, slotIndex);
            if (slot) planColorSlotEdit(cmd, slot, slotRgba(source));
            if (slot && state.patternSync.copySurface) preflightSlotSurfaceCopy(cmd, slot, readSlotSurfaceStates(cmd, source));
        }
    }

    for (const cmdIndex of targetCmdIndexes) {
        const cmd = state.cmdEntries[cmdIndex];
        if (!cmd) continue;

        const source = getColorSlot(cmd, sourceMaterial, sourceSlotIndex);
        if (!isSlotEditable(source)) {
            results.push({
                file: cmd.file.name,
                status: "missing-source",
            });
            continue;
        }

        if (!isSlotEnabled(source)) {
            skippedDisabled += 1;
            results.push({
                file: cmd.file.name,
                status: "skipped-inactive-source",
            });
            continue;
        }

        const rgba = slotRgba(source);
        const surfaceStates = state.patternSync.copySurface ? readSlotSurfaceStates(cmd, source) : null;
        const slotResults = [];

        for (const slotIndex of targetSlotIndexes) {
            const changed = setCmdColorSlot(
                cmd,
                targetMaterial,
                slotIndex,
                rgba,
                { forceEnable: true },
            );
            const surface = surfaceStates
                ? copySlotSurface(cmd, getColorSlot(cmd, targetMaterial, slotIndex), surfaceStates, { allowDefault: true })
                : { changed: 0, skipped: 0 };
            surfaceChanged += surface.changed;
            surfaceSkipped += surface.skipped;
            slotResults.push({ slotIndex, changed, surfaceChanged: surface.changed });
            if (changed) applied += 1;
        }

        results.push({
            file: cmd.file.name,
            status: "applied",
            slots: slotResults,
        });
    }

    if (state.cmdEntries[state.activeCmdIndex]) {
        renderColorClusters(state.cmdEntries[state.activeCmdIndex].colorClusters);
    }

    state.inspectorDirty = true;
    updateInspectorDirtyUi();
    renderCurrentChanges();
    renderSyncPanels();
    updateExportButtons();

    return { results, applied, skippedDisabled, surfaceChanged, surfaceSkipped };
}


// ============================================================
// @anchor palette-duplicate
// DUPLICATE PALETTE
// ============================================================

function rawSlotEnabled(cmd, slot) {
    const offset = slot?.enable?.absoluteOffset;
    const value = enabledAtOffset(cmd?.workingBuffer, offset, slot?.enable?.byteLength);
    return value === null ? isSlotEnabled(slot) : value;
}

function buildPaletteDuplicatePlan(source, target, scopeKeys = null) {
    const operations = [];
    let missingMaterials = 0;
    let missingSlots = 0;
    let skippedNonEditable = 0;

    for (const sourceCluster of source.colorClusters ?? []) {
        if (!sourceCluster.colors?.length) continue;

        const scopedColors = sourceCluster.colors.filter(slot => (
            !scopeKeys || scopeKeys.has(materialSlotKey(sourceCluster.name, slot.index))
        ));
        if (!scopedColors.length) continue;

        const targetCluster = getMaterial(target, sourceCluster.name);
        if (!targetCluster) {
            missingMaterials += scopedColors.filter(isSlotEditable).length;
            continue;
        }

        for (const sourceSlot of scopedColors) {
            if (!isSlotEditable(sourceSlot)) {
                skippedNonEditable += 1;
                continue;
            }

            const targetSlot = targetCluster.colors.find(slot => slot.index === sourceSlot.index);
            if (!isSlotEditable(targetSlot)) {
                missingSlots += 1;
                continue;
            }

            operations.push({
                materialName: sourceCluster.name,
                sourceSlot,
                targetSlot,
                rgba: rgbaAtOffset(source.workingBuffer, sourceSlot.color.absoluteOffset),
                enabled: rawSlotEnabled(source, sourceSlot),
                surface: state.paletteDuplicate?.copySurface ? readSlotSurfaceStates(source, sourceSlot) : null,
            });
        }
    }

    return {
        operations,
        missingMaterials,
        missingSlots,
        skippedNonEditable,
    };
}

function applyPaletteDuplicate() {
    const source = state.cmdEntries[state.paletteDuplicate.sourceCmdIndex];
    if (!isDuplicatePaletteSource(source)) {
        throw new Error("Select a standard, EX, or DX source palette.");
    }

    const selectedTargetIndexes = state.paletteDuplicate.targetCmdIndexes
        .filter(index => listDuplicatePaletteTargetIndexes(state.paletteDuplicate.sourceCmdIndex).includes(index));
    if (!selectedTargetIndexes.length) {
        throw new Error("Select at least one standard target palette.");
    }

    const scopeKeys = duplicateScopeKeys(source);
    if (scopeKeys && !scopeKeys.size) {
        throw new Error("Select at least one material slot to copy, or switch back to the entire palette.");
    }

    const targetPlans = selectedTargetIndexes
        .map(index => ({ index, cmd: state.cmdEntries[index] }))
        .filter(({ cmd }) => cmd)
        .map(({ index, cmd }) => ({
            index,
            cmd,
            plan: buildPaletteDuplicatePlan(source, cmd, scopeKeys),
        }));
    const operationCount = targetPlans.reduce((total, entry) => total + entry.plan.operations.length, 0);
    if (!operationCount) {
        throw new Error("No matching editable color slots were found in the selected targets.");
    }
    for (const { cmd, plan } of targetPlans) for (const operation of plan.operations) {
        if (operation.targetSlot.materialDefaultTargets?.length) {
            throw new Error("Duplicate Palette cannot replace shared material defaults. Edit these slots directly, or use Color Sync, then save a mod ZIP.");
        }
        planColorSlotEdit(cmd, operation.targetSlot, operation.rgba, { forceEnable: false });
    }

    const missingMaterials = targetPlans.reduce((total, entry) => total + entry.plan.missingMaterials, 0);
    const missingSlots = targetPlans.reduce((total, entry) => total + entry.plan.missingSlots, 0);
    const undoOperations = [];

    let copied = 0;
    let changed = 0;
    let enableSkipped = 0;
    let surfaceChanged = 0;
    let surfaceSkipped = 0;
    // One pre-copy buffer per target palette; undo restores surface fields from it.
    const surfaceBefore = new Map();

    for (const { index: cmdIndex, cmd, plan } of targetPlans) {
        if (plan.operations.some(operation => operation.surface)) surfaceBefore.set(cmdIndex, cmd.workingBuffer.slice(0));
        for (const operation of plan.operations) {
            const targetOffset = operation.targetSlot.color.absoluteOffset;
            const beforeRgba = rgbaAtOffset(cmd.workingBuffer, targetOffset);
            const beforeEnabled = rawSlotEnabled(cmd, operation.targetSlot);
            const enableOffset = operation.targetSlot.enable?.absoluteOffset;
            const enableByteLength = operation.targetSlot.enable?.byteLength ?? 1;
            const canSnapshotEnable = Number.isInteger(enableOffset)
                && enableOffset >= 0
                && enableOffset + enableByteLength <= cmd.workingBuffer.byteLength;
            const beforeEnableBytes = canSnapshotEnable
                ? Array.from(new Uint8Array(cmd.workingBuffer, enableOffset, enableByteLength))
                : null;

            writeRgbaAtOffset(cmd.workingBuffer, targetOffset, operation.rgba);
            updateColorModelAtOffset(cmd, targetOffset, operation.rgba);

            let enableChanged = false;
            if (Number.isInteger(operation.targetSlot.enable?.absoluteOffset)) {
                enableChanged = beforeEnabled !== operation.enabled;
                writeEnableAtOffset(
                    cmd.workingBuffer,
                    operation.targetSlot.enable.absoluteOffset,
                    operation.targetSlot.enable.byteLength ?? 1,
                    operation.enabled,
                );
                operation.targetSlot.enabled = operation.enabled;
                operation.targetSlot.enable.value = operation.enabled;
            } else if (beforeEnabled !== operation.enabled) {
                enableSkipped += 1;
            }

            const surface = operation.surface
                ? copySlotSurface(cmd, operation.targetSlot, operation.surface)
                : { changed: 0, skipped: 0 };
            surfaceChanged += surface.changed;
            surfaceSkipped += surface.skipped;

            copied += 1;
            if (!rgbaEquals(beforeRgba, operation.rgba) || enableChanged || surface.changed) {
                changed += 1;
                undoOperations.push({
                    cmdIndex,
                    targetOffset,
                    beforeRgba: beforeRgba.slice(),
                    targetSlot: operation.targetSlot,
                    enableOffset: canSnapshotEnable ? enableOffset : null,
                    enableByteLength,
                    beforeEnabled,
                    beforeEnableBytes,
                    surfaceChanged: surface.changed > 0,
                });
            }
        }
    }

    state.paletteDuplicate.undo = changed > 0
        ? {
            operations: undoOperations,
            targets: targetPlans.length,
            surfaceBefore,
        }
        : null;
    renderDuplicateUndoButton();

    if (changed > 0) {
        state.inspectorDirty = true;
        updateInspectorDirtyUi();
        renderColorClusters(state.cmdEntries[state.activeCmdIndex]?.colorClusters ?? []);
        renderCurrentChanges();
        renderSyncPanels();
        updateExportButtons();
    }

    return {
        copied,
        changed,
        targets: targetPlans.length,
        missingMaterials,
        missingSlots,
        enableSkipped,
        surfaceChanged,
        surfaceSkipped,
    };
}

function surfaceCopyMessage(changed, skipped, enabled) {
    if (!enabled) return "";
    let message = ` Copied ${changed} Blend Rate/Roughness/Metalness setting${changed === 1 ? "" : "s"}.`;
    if (skipped) message += ` ${skipped} could not be copied (Color 1 keeps inactive settings in the mod's material file, or the slot is shared or read only).`;
    return message;
}

/** Restore a slot's surface fields from a saved buffer. True when any bytes changed. */
function restoreSlotSurfaceFrom(buffer, saved, slot) {
    let changed = false;
    for (const key of SURFACE_KEYS) {
        const field = slot?.surface?.[key];
        if (!field || !surfaceFieldBytesDiffer(saved, buffer, field)) continue;
        changed = copySurfaceFieldBytes(buffer, saved, field) || changed;
    }
    return changed;
}

function renderDuplicateUndoButton() {
    if (!duplicatePaletteUndoBtn) return;
    const available = Boolean(state.paletteDuplicate.undo?.operations?.length);
    duplicatePaletteUndoBtn.disabled = !available;
    duplicatePaletteUndoBtn.classList.toggle("hidden", !available);
}

function undoLastPaletteDuplicate() {
    const undo = state.paletteDuplicate.undo;
    if (!undo?.operations?.length) return { changed: 0, targets: 0 };

    let changed = 0;
    for (const operation of undo.operations) {
        const cmd = state.cmdEntries[operation.cmdIndex];
        if (!cmd) continue;

        const currentRgba = rgbaAtOffset(cmd.workingBuffer, operation.targetOffset);
        const currentEnableBytes = operation.enableOffset !== null
            ? Array.from(new Uint8Array(cmd.workingBuffer, operation.enableOffset, operation.enableByteLength))
            : null;
        const enableChanged = operation.beforeEnableBytes !== null
            && !currentEnableBytes.every((value, index) => value === operation.beforeEnableBytes[index]);

        writeRgbaAtOffset(cmd.workingBuffer, operation.targetOffset, operation.beforeRgba);
        updateColorModelAtOffset(cmd, operation.targetOffset, operation.beforeRgba);

        if (operation.enableOffset !== null && operation.beforeEnableBytes !== null) {
            new Uint8Array(cmd.workingBuffer).set(operation.beforeEnableBytes, operation.enableOffset);
            operation.targetSlot.enabled = operation.beforeEnabled;
            if (operation.targetSlot.enable) operation.targetSlot.enable.value = operation.beforeEnabled;
        }

        const surfaceSaved = operation.surfaceChanged ? undo.surfaceBefore?.get(operation.cmdIndex) : null;
        const surfaceRestored = surfaceSaved ? restoreSlotSurfaceFrom(cmd.workingBuffer, surfaceSaved, operation.targetSlot) : false;

        if (!rgbaEquals(currentRgba, operation.beforeRgba) || enableChanged || surfaceRestored) changed += 1;
    }
    for (const cmd of state.cmdEntries) syncSurfaceModels(cmd.workingBuffer, cmd.colorClusters);

    state.paletteDuplicate.undo = null;
    state.inspectorDirty = hasMaterialDefaultEdits() || state.cmdEntries.some(cmd => (
        diffBuffers(cmd.semanticBaselineBuffer ?? cmd.originalBuffer, cmd.workingBuffer).length > 0
    ));
    updateInspectorDirtyUi();
    renderColorClusters(state.cmdEntries[state.activeCmdIndex]?.colorClusters ?? []);
    renderCurrentChanges();
    renderSyncPanels();
    updateExportButtons();

    return { changed, targets: undo.targets };
}


// ============================================================
// @anchor changes-replace
// CHANGES / REVERT
// ============================================================

function getCurrentColorChanges() {
    const result = [];

    state.cmdEntries.forEach((cmd, cmdIndex) => {
        const changes = [];
        const baseline = cmd.semanticBaselineBuffer ?? cmd.originalBuffer;

        for (const cluster of cmd.colorClusters) {
            for (const color of cmdColorSlots(cluster)) {
                const offset = color.color?.absoluteOffset;
                if (!Number.isInteger(offset)) continue;

                const beforeRgba = rgbaAtOffset(baseline, offset);
                const afterRgba = rgbaAtOffset(cmd.workingBuffer, offset);
                const beforeEnabled = enabledAtOffset(baseline, color.enable?.absoluteOffset, color.enable?.byteLength);
                const afterEnabled = enabledAtOffset(cmd.workingBuffer, color.enable?.absoluteOffset, color.enable?.byteLength);
                const colorChanged = !rgbaEquals(beforeRgba, afterRgba) || beforeEnabled !== afterEnabled;
                const surfaceChanges = slotSurfaceChanges(baseline, cmd.workingBuffer, color);
                if (!colorChanged && !surfaceChanges.length) continue;

                changes.push({
                    colorChanged,
                    surfaceChanges,
                    cmdIndex,
                    cluster: cluster.name,
                    slot: color.runtimeName,
                    slotIndex: color.index,
                    offset,
                    before: rgbaToHexString(beforeRgba),
                    after: rgbaToHexString(afterRgba),
                    beforeRgba,
                    afterRgba,
                    beforeEnabled,
                    afterEnabled,
                    colorRef: color,
                });
            }
        }

        if (changes.length) {
            result.push({
                cmdIndex,
                file: cmd.file.name,
                label: cmdDisplayName(cmd),
                changes,
            });
        }
    });

    const materialChanges = getMaterialDefaultChanges();
    if (materialChanges.length) result.push({ label: "Shared material defaults", changes: materialChanges });
    return result;
}

function revertChange(cmdIndex, offset) {
    const cmd = state.cmdEntries[cmdIndex];
    if (!cmd) return;

    const original = rgbaAtOffset(cmd.semanticBaselineBuffer ?? cmd.originalBuffer, offset);
    writeRgbaAtOffset(cmd.workingBuffer, offset, original);
    updateColorModelAtOffset(cmd, offset, original);
    const slot = findSlotByOffset(cmd, offset)?.color;
    const enabled = enabledAtOffset(cmd.semanticBaselineBuffer ?? cmd.originalBuffer, slot?.enable?.absoluteOffset, slot?.enable?.byteLength);
    if (enabled !== null) {
        writeEnableAtOffset(cmd.workingBuffer, slot.enable.absoluteOffset, slot.enable.byteLength, enabled);
        slot.enabled = enabled;
        slot.enable.value = enabled;
    }
    revertSlotSurface(cmd, slot);
    removeSurpriseSnapshotSlot(cmd, offset);
    attachMaterialDefaultEditMetadata();
    state.inspectorDirty = hasMaterialDefaultEdits() || state.cmdEntries.some(hasPendingColorEdits);
    updateInspectorDirtyUi();

    renderColorClusters(state.cmdEntries[state.activeCmdIndex]?.colorClusters ?? []);
    renderCurrentChanges();
    renderSyncPanels();
    updateExportButtons();
}

function rgbaEquals(a, b) {
    if (!a || !b || a.length !== 4 || b.length !== 4) return false;
    return (
        clampByte(a[0]) === clampByte(b[0])
        && clampByte(a[1]) === clampByte(b[1])
        && clampByte(a[2]) === clampByte(b[2])
        && clampByte(a[3]) === clampByte(b[3])
    );
}

function syncReplaceColorField(which) {
    const isFind = which === "find";
    const input = isFind ? replaceFindColorInput : replaceNewColorInput;
    const picker = isFind ? replaceFindPicker : replaceNewPicker;
    const nameEl = isFind ? replaceFindName : replaceNewName;
    const swatchEl = isFind ? replaceFindSwatch : replaceNewSwatch;

    if (!input) return null;

    const rgba = parseRgbaHex(input.value);
    if (!rgba) {
        input.classList.add("invalid");
        if (nameEl) nameEl.textContent = "invalid";
        return null;
    }

    input.classList.remove("invalid");
    const hex = rgbaToHexString(rgba);
    input.value = hex;
    if (picker) picker.style.background = hex;
    if (swatchEl) swatchEl.style.background = hex;
    if (nameEl) nameEl.textContent = describeColorName(rgba);
    return rgba;
}

function renderReplaceColorFields() {
    syncReplaceColorField("find");
    syncReplaceColorField("new");
}

function findExactColorMatches(findRgba, { cmdIndex = null } = {}) {
    const matches = [];
    const indexes =
        cmdIndex === null
            ? state.cmdEntries.map((_, i) => i)
            : [cmdIndex];

    for (const index of indexes) {
        const cmd = state.cmdEntries[index];
        if (!cmd) continue;

        for (const cluster of cmd.colorClusters) {
            for (const color of cmdColorSlots(cluster)) {
                if (!isSlotEditable(color)) continue;
                const current = slotRgba(color);
                if (!rgbaEquals(current, findRgba)) continue;

                matches.push({
                    cmdIndex: index,
                    file: cmd.file.name,
                    label: cmdDisplayName(cmd),
                    cluster: cluster.name,
                    slot: color.runtimeName,
                    slotIndex: color.index,
                    offset: color.color.absoluteOffset,
                    enabled: isSlotEnabled(color),
                    colorRef: color,
                    rgba: current,
                });
            }
        }
    }

    return matches;
}

function applyReplaceEverywhere({ newRgbaOverride = null } = {}) {
    const findRgba = syncReplaceColorField("find");
    const newRgba = newRgbaOverride || syncReplaceColorField("new");

    if (!findRgba || !newRgba) {
        throw new Error("Enter valid #RRGGBBAA values for Find and Replace.");
    }

    if (rgbaEquals(findRgba, newRgba)) {
        throw new Error("Find and Replace colors are identical.");
    }

    const activeIndex = state.activeCmdIndex;
    const activeCmd = state.cmdEntries[activeIndex];
    if (!activeCmd) {
        throw new Error("No active CMD selected.");
    }

    const matches = findExactColorMatches(findRgba, { cmdIndex: activeIndex });
    if (matches.length === 0) {
        return {
            matches: [],
            changed: 0,
            findRgba,
            newRgba,
            scopeLabel: cmdDisplayName(activeCmd),
        };
    }

    const plans = matches.map(match => planColorSlotEdit(state.cmdEntries[match.cmdIndex], match.colorRef, newRgba));
    let changed = 0;
    for (const plan of plans) {
        applyColorSlotEdit(plan);
        changed += 1;
    }

    state.inspectorDirty = true;
    updateInspectorDirtyUi();
    renderColorClusters(state.cmdEntries[state.activeCmdIndex]?.colorClusters ?? []);
    renderCurrentChanges();
    renderSyncPanels();
    updateExportButtons();

    return {
        matches,
        changed,
        findRgba,
        newRgba,
        scopeLabel: cmdDisplayName(activeCmd),
    };
}

function renderReplaceResults(payload) {
    if (!replaceColorResults) return;
    replaceColorResults.innerHTML = "";

    if (!payload) {
        replaceColorResults.innerHTML =
            `<div class="replace-empty">Pick find/replace colors, then run Replace on the active CMD.</div>`;
        return;
    }

    const { matches, changed, findRgba, newRgba, scopeLabel } = payload;
    if (!matches.length) {
        replaceColorResults.innerHTML =
            `<div class="replace-empty">No exact matches on <strong>${scopeLabel ?? "active CMD"}</strong> for `
            + `<span class="color-inline"><span class="swatch-inline" style="background:${rgbaToHexString(findRgba)}"></span>`
            + `${rgbaToHexString(findRgba)} (${describeColorName(findRgba)})</span>.</div>`;
        return;
    }

    const header = document.createElement("div");
    header.className = "replace-results-header";
    header.innerHTML =
        `Replaced <strong>${changed}</strong> slot${changed === 1 ? "" : "s"} on <strong>${scopeLabel ?? "active CMD"}</strong> · `
        + `<span class="color-inline"><span class="swatch-inline" style="background:${rgbaToHexString(findRgba)}"></span>${rgbaToHexString(findRgba)}</span>`
        + ` → `
        + `<span class="color-inline"><span class="swatch-inline" style="background:${rgbaToHexString(newRgba)}"></span>${rgbaToHexString(newRgba)} (${describeColorName(newRgba)})</span>`;
    replaceColorResults.appendChild(header);

    const byFile = new Map();
    for (const match of matches) {
        if (!byFile.has(match.cmdIndex)) {
            byFile.set(match.cmdIndex, {
                label: match.label,
                file: match.file,
                items: [],
            });
        }
        byFile.get(match.cmdIndex).items.push(match);
    }

    for (const group of byFile.values()) {
        const groupEl = document.createElement("div");
        groupEl.className = "replace-result-group";

        const title = document.createElement("h4");
        title.textContent = `${group.label} (${group.items.length})`;
        groupEl.appendChild(title);

        for (const item of group.items) {
            const row = document.createElement("div");
            row.className = "replace-result-row";
            row.innerHTML =
                `<span class="color-inline"><span class="swatch-inline" style="background:${rgbaToHexString(newRgba)}"></span></span>`
                + `<span><strong>${item.cluster}</strong> · ${item.slot}`
                + `${item.enabled ? "" : " · was inactive"}</span>`;
            groupEl.appendChild(row);
        }

        replaceColorResults.appendChild(groupEl);
    }
}

function bindReplaceColorUi() {
    renderReplaceColorFields();
    renderReplaceResults(null);

    const bindField = (which) => {
        const input = which === "find" ? replaceFindColorInput : replaceNewColorInput;
        const picker = which === "find" ? replaceFindPicker : replaceNewPicker;

        input?.addEventListener("input", () => {
            const rgba = parseRgbaHex(input.value);
            if (!rgba) {
                input.classList.add("invalid");
                return;
            }
            input.classList.remove("invalid");
            const hex = rgbaToHexString(rgba);
            if (picker) picker.style.background = hex;
            const nameEl = which === "find" ? replaceFindName : replaceNewName;
            const swatchEl = which === "find" ? replaceFindSwatch : replaceNewSwatch;
            if (swatchEl) swatchEl.style.background = hex;
            if (nameEl) nameEl.textContent = describeColorName(rgba);
        });

        input?.addEventListener("change", () => {
            syncReplaceColorField(which);
        });

        picker?.addEventListener("click", () => {
            const current = syncReplaceColorField(which) ?? [255, 255, 255, 255];
            openCustomColorPicker(picker, current, rgba => {
                if (input) input.value = rgbaToHexString(rgba);
                syncReplaceColorField(which);
            });
        });
    };

    bindField("find");
    bindField("new");

    replaceColorButton?.addEventListener("click", () => {
        try {
            const requestedRgba = syncReplaceColorField("new");
            if (!requestedRgba) throw new Error("Enter a valid #RRGGBBAA replacement color.");
            const result = applyReplaceEverywhere({ newRgbaOverride: requestedRgba });
            renderReplaceResults(result);
            if (result.changed === 0) {
                showStatus(
                    replaceColorStatus,
                    "warn",
                    `No matches for ${rgbaToHexString(result.findRgba ?? [255, 255, 255, 255])}.`,
                );
            } else {
                showStatus(
                    replaceColorStatus,
                    "good",
                    `Replaced ${result.changed} slot${result.changed === 1 ? "" : "s"} on ${result.scopeLabel}.`,
                );
            }
        } catch (error) {
            console.error(error);
            showStatus(replaceColorStatus, "bad", error.message || String(error));
        }
    });
}

function revertAllChanges() {
    revertMaterialDefaults();
    for (const cmd of state.cmdEntries) {
        const baseline = cmd.semanticBaselineBuffer ?? cmd.originalBuffer;
        const working = new Uint8Array(cmd.workingBuffer);
        working.set(new Uint8Array(baseline));

        for (const cluster of cmd.colorClusters) {
            for (const color of cmdColorSlots(cluster)) {
                const offset = color.color?.absoluteOffset;
                if (!Number.isInteger(offset)) continue;
                const rgba = rgbaAtOffset(baseline, offset);
                updateColorModelAtOffset(cmd, offset, rgba);
                const enabled = enabledAtOffset(
                    baseline,
                    color.enable?.absoluteOffset,
                    color.enable?.byteLength,
                );
                if (enabled !== null) {
                    color.enabled = enabled;
                    if (color.enable) color.enable.value = enabled;
                }
            }
        }
        syncSurfaceModels(cmd.workingBuffer, cmd.colorClusters);
    }

    state.surpriseSnapshots.clear();
    state.inspectorDirty = false;
    updateInspectorDirtyUi();
    renderColorClusters(state.cmdEntries[state.activeCmdIndex]?.colorClusters ?? []);
    renderCurrentChanges();
    renderSyncPanels();
    updateExportButtons();
}

function renderCurrentChanges() {
    scheduleMaterialPreview();
    const grouped = getCurrentColorChanges();
    const total = grouped.reduce((n, g) => n + g.changes.length, 0);

    if (revertAllChangesBtn) revertAllChangesBtn.disabled = total === 0;

    if (currentChangesEmpty) {
        currentChangesEmpty.classList.toggle("hidden", total > 0);
        currentChangesEmpty.textContent = total > 0 ? "" : "No changes yet.";
    }

    if (!currentChangesList) return;
    currentChangesList.innerHTML = "";

    for (const group of grouped) {
        const groupEl = document.createElement("div");
        groupEl.className = "current-changes-group";

        const title = document.createElement("h3");
        title.textContent = `${group.label} (${group.changes.length})`;
        groupEl.appendChild(title);

        for (const change of group.changes) {
            const row = document.createElement("div");
            row.className = "current-change-row";

            if (change.kind === "default-surface") {
                // A Color 1 Blend Rate / Roughness / Metalness kept in the mod's MDF.
                row.dataset.materialDefault = "true";
                const meta = document.createElement("div");
                meta.className = "current-change-meta";
                const heading = document.createElement("strong");
                heading.textContent = change.cluster;
                meta.append(heading, ` · ${change.slot}`);
                const line = document.createElement("div");
                line.className = "current-change-surface";
                line.dataset.surfaceKey = change.surfaceKey;
                line.textContent = `${surfaceLabel(change.surfaceKey)} (material file): `
                    + `${formatSurfaceValue(change.beforeValue, change.surfaceKey)} → ${formatSurfaceValue(change.afterValue, change.surfaceKey)}`;
                const scope = document.createElement("div");
                scope.className = "material-default-scope";
                scope.textContent = surfaceDefaultScopeText(change.cluster, change.surfaceKey, change.slotIndex, change.editTargets);
                meta.append(line, scope);
                const spacer = document.createElement("span");
                spacer.className = "current-change-picker-spacer";
                const revertBtn = document.createElement("button");
                revertBtn.type = "button";
                revertBtn.className = "secondary-button small-button";
                revertBtn.textContent = "Revert";
                revertBtn.addEventListener("click", () => revertMaterialDefaultChange(change));
                row.append(meta, spacer, revertBtn);
                groupEl.appendChild(row);
                continue;
            }

            const meta = document.createElement("div");
            meta.className = "current-change-meta";
            meta.innerHTML =
                `<strong>${change.cluster}</strong> · ${change.slot}`
                + (change.colorChanged === false ? "" : (
                    `<div class="current-change-hexes">`
                    + `<span class="color-inline"><span class="swatch-inline" style="background:${change.before}"></span>${change.before} <em>(${describeColorName(change.beforeRgba)})</em></span>`
                    + ` → `
                    + `<span class="color-inline"><span class="swatch-inline" style="background:${change.after}"></span>${change.after} <em>(${describeColorName(change.afterRgba)})</em></span>`
                    + `</div>`
                ));
            for (const surfaceChange of change.surfaceChanges ?? []) {
                const line = document.createElement("div");
                line.className = "current-change-surface";
                line.dataset.surfaceKey = surfaceChange.key;
                line.textContent = describeSurfaceChange(surfaceChange);
                meta.appendChild(line);
            }
            if (change.beforeEnabled !== change.afterEnabled) {
                const activeState = document.createElement("div");
                activeState.textContent = `Active: ${change.beforeEnabled ? "Yes" : "No"} → ${change.afterEnabled ? "Yes" : "No"}`;
                meta.appendChild(activeState);
            }
            if (change.kind === "default") {
                row.dataset.materialDefault = "true";
                const scope = document.createElement("div");
                scope.className = "material-default-scope";
                scope.textContent = materialDefaultScopeText(change.cluster, change.slotIndex, change.editTargets);
                meta.appendChild(scope);
            }

            const afterBtn = document.createElement("button");
            afterBtn.type = "button";
            afterBtn.className = "current-change-picker";
            afterBtn.style.background = change.after;
            afterBtn.title = "Edit color";
            afterBtn.addEventListener("click", () => {
                openCustomColorPicker(afterBtn, change.afterRgba, rgba => {
                    if (change.kind === "default") {
                        const cmd = change.cmd;
                        const slot = change.colorRef;
                        if (!slot) return;
                        applyColorSlotEdit(planColorSlotEdit(cmd, slot, rgba));
                        change.afterRgba = rgba;
                        change.after = rgbaToHexString(rgba);
                        afterBtn.style.background = change.after;
                        updateExportButtons();
                        return;
                    }
                    const cmd = state.cmdEntries[change.cmdIndex];
                    if (!cmd) return;
                    applyColorSlotEdit(planColorSlotEdit(cmd, change.colorRef, rgba));
                    change.afterRgba = rgba;
                    change.after = rgbaToHexString(rgba);
                    afterBtn.style.background = change.after;
                    const hexes = meta.querySelector(".current-change-hexes");
                    if (hexes) {
                        hexes.innerHTML =
                            `<span class="color-inline"><span class="swatch-inline" style="background:${change.before}"></span>${change.before} <em>(${describeColorName(change.beforeRgba)})</em></span>`
                            + ` &rarr; `
                            + `<span class="color-inline"><span class="swatch-inline" style="background:${change.after}"></span>${change.after} <em>(${describeColorName(rgba)})</em></span>`;
                    }
                    updateExportButtons();
                }, () => {
                    const active = state.cmdEntries[state.activeCmdIndex];
                    renderColorClusters(active?.colorClusters ?? []);
                    renderCurrentChanges();
                    renderSyncPanels();
                }, { originalRgba: change.beforeRgba });
            });

            const revertBtn = document.createElement("button");
            revertBtn.type = "button";
            revertBtn.className = "secondary-button small-button";
            revertBtn.textContent = "Revert";
            revertBtn.addEventListener("click", () => {
                if (change.kind === "default") revertMaterialDefaultChange(change);
                else revertChange(change.cmdIndex, change.offset);
            });

            row.append(meta, afterBtn, revertBtn);
            groupEl.appendChild(row);
        }

        currentChangesList.appendChild(groupEl);
    }
}


// ============================================================
// @anchor color-state
// PORTABLE COLOR-STATE SAVE / RESUME
// ============================================================

const COLOR_STATE_FORMAT = "sf6-cmd-color-state";
const COLOR_STATE_VERSION = 2;
const MAX_COLOR_STATE_BYTES = 16 * 1024 * 1024;

function editableColorStateSlots(cmd) {
    return cmd.colorClusters.flatMap((cluster, clusterIndex) => cmdColorSlots(cluster)
        .filter(slot => slot && !slot.error && slot.color && Number.isInteger(slot.color.absoluteOffset))
        .map(slot => ({ cluster, clusterIndex, slot })));
}

function buildColorStateDocument() {
    if (!state.cmdEntries.length) throw new Error("Load a mod ZIP or CMD files before saving a color state.");

    return {
        format: COLOR_STATE_FORMAT,
        version: COLOR_STATE_VERSION,
        createdAt: new Date().toISOString(),
        source: {
            characterId: state.detectedEsfId,
            characterName: state.detectedCharacterName,
            costume: state.detectedCostume,
            archiveName: state.importedMod?.sourceName ?? null,
        },
        materialDefaults: getMaterialDefaultChanges().map(change => (change.kind === "default-surface"
            ? {
                // A Color 1 Blend Rate / Roughness / Metalness kept in the mod MDF.
                material: change.cluster,
                slotIndex: change.slotIndex,
                surface: change.surfaceKey,
                value: change.afterValue,
                targets: change.editTargets.map(target => ({
                    sourcePath: target.sourcePath, materialIndex: target.materialIndex,
                    originalValue: originalMaterialDefaultScalar(target, change.surfaceKey, change.slotIndex).value,
                    value: materialDefaultScalar(target, change.surfaceKey, change.slotIndex).value,
                })),
            }
            : {
                material: change.cluster,
                slotIndex: change.slotIndex,
                rgba: change.afterRgba.slice(),
                targets: change.editTargets.map(target => ({
                    sourcePath: target.sourcePath, materialIndex: target.materialIndex,
                    originalLinearRgba: originalMaterialDefaultColor(target, change.slotIndex).linearRgba.slice(),
                    linearRgba: target.customizeColors.find(color => color.index === change.slotIndex).linearRgba.slice(),
                })),
            })),
        commands: state.cmdEntries.map(cmd => ({
            identity: cmdIdentityKey(cmd.metadata),
            filename: cmd.file.name,
            metadata: {
                esfId: cmd.metadata.esfId,
                costumeFolder: cmd.metadata.costumeFolder,
                variant: cmd.metadata.variant,
                paletteFolder: cmd.metadata.paletteFolder,
                version: cmd.metadata.version,
            },
            slots: editableColorStateSlots(cmd).map(({ cluster, clusterIndex, slot }) => ({
                clusterIndex,
                material: cluster.name,
                slotIndex: slot.index,
                runtimeName: slot.runtimeName,
                rgba: rgbaAtOffset(cmd.workingBuffer, slot.color.absoluteOffset),
                enabled: enabledAtOffset(
                    cmd.workingBuffer,
                    slot.enable?.absoluteOffset,
                    slot.enable?.byteLength,
                ),
                // Roughness / Metalness Option fields; null when the slot has none.
                surface: Object.fromEntries(SURFACE_KEYS.map(key => {
                    const current = slot.surface?.[key] ? readSurfaceField(cmd.workingBuffer, slot.surface[key]) : null;
                    return [key, current ? { enabled: current.enabled, value: current.value } : null];
                })),
            })),
        })),
    };
}

function colorStateFilename() {
    const sourceName = state.importedMod?.sourceName || state.cmdEntries[0]?.file.name || "sf6-colors";
    const stem = sourceName
        .replace(/\.zip$/i, "")
        .replace(/\.user\.\d+$/i, "")
        .replace(/[<>:"/\\|?*]+/g, "_")
        .trim() || "sf6-colors";
    return `${stem}.sf6colors.json`;
}

async function saveCurrentColorState() {
    const document = buildColorStateDocument();
    const bytes = new TextEncoder().encode(`${JSON.stringify(document, null, 2)}\n`);
    const filename = colorStateFilename();
    const destination = await saveExportFile("state", bytes, filename, { type: "application/json" });
    const slotCount = document.commands.reduce((total, cmd) => total + cmd.slots.length, 0);
    return { destination, filename, commandCount: document.commands.length, slotCount };
}

function validateColorStateDocument(document) {
    if (!document || typeof document !== "object" || Array.isArray(document)) {
        throw new Error("This is not a valid SF6 Color Sync state file.");
    }
    if (document.format !== COLOR_STATE_FORMAT || ![1, COLOR_STATE_VERSION].includes(document.version)) {
        throw new Error("This color state uses an unsupported format or version.");
    }
    if (!Array.isArray(document.commands) || !document.commands.length) {
        throw new Error("This color state contains no CMD color data.");
    }
    if (!state.cmdEntries.length) {
        throw new Error("Load the original mod ZIP or CMD files before loading a color state.");
    }

    const loadedByIdentity = new Map(state.cmdEntries.map(cmd => [cmdIdentityKey(cmd.metadata), cmd]));
    const savedByIdentity = new Map();
    for (const savedCmd of document.commands) {
        if (!savedCmd || typeof savedCmd.identity !== "string" || savedByIdentity.has(savedCmd.identity)) {
            throw new Error("The color state contains an invalid or duplicate CMD identity.");
        }
        savedByIdentity.set(savedCmd.identity, savedCmd);
    }

    const missingFromLoaded = [...savedByIdentity.keys()].filter(key => !loadedByIdentity.has(key));
    const missingFromState = [...loadedByIdentity.keys()].filter(key => !savedByIdentity.has(key));
    if (missingFromLoaded.length || missingFromState.length) {
        throw new Error(
            "The loaded ZIP/CMD set does not match this color state. Load the same character, outfit, variants, and palettes used when it was saved.",
        );
    }

    const operations = [];
    for (const [identity, savedCmd] of savedByIdentity) {
        const cmd = loadedByIdentity.get(identity);
        if (!Array.isArray(savedCmd.slots)) {
            throw new Error(`Color data is missing for ${savedCmd.filename || identity}.`);
        }

        const expectedSlots = editableColorStateSlots(cmd);
        const listedLater = slotsListedLater(cmd, expectedSlots, savedCmd.slots.length);
        if (savedCmd.slots.length !== expectedSlots.length - listedLater.length) {
            throw new Error(
                `${savedCmd.filename || identity} has a different editable material/slot structure than the loaded CMD.`,
            );
        }

        const seenTargets = new Set();
        for (const savedSlot of savedCmd.slots) {
            const { clusterIndex, material, slotIndex, rgba, enabled } = savedSlot || {};
            const address = normalizeCmdColorParameter(`CustomizeColor_${slotIndex}`);
            if (!Number.isInteger(clusterIndex) || clusterIndex < 0 || !Number.isInteger(slotIndex) || !address) {
                throw new Error(`The color state has an invalid slot address in ${savedCmd.filename || identity}.`);
            }
            const cluster = clusterIndex < (listedLater[0]?.clusterIndex ?? Infinity) ? cmd.colorClusters[clusterIndex] : null;
            const slot = cluster?.colors.find(candidate => candidate.index === slotIndex);
            const targetKey = `${clusterIndex}|${address.parameter}`;
            if (!cluster || cluster.name !== material || !slot || slot.error || !slot.color || seenTargets.has(targetKey)) {
                throw new Error(
                    `${savedCmd.filename || identity} has a different editable material/slot structure than the loaded CMD.`,
                );
            }
            if (!Array.isArray(rgba) || rgba.length !== 4
                || rgba.some(value => !Number.isInteger(value) || value < 0 || value > 255)) {
                throw new Error(`The color state contains invalid RGBA data in ${savedCmd.filename || identity}.`);
            }
            if (enabled !== null && typeof enabled !== "boolean") {
                throw new Error(`The color state contains an invalid active state in ${savedCmd.filename || identity}.`);
            }
            if (enabled !== null && (!slot.enable || !Number.isInteger(slot.enable.absoluteOffset))) {
                throw new Error(`The loaded CMD cannot restore an active state recorded in ${savedCmd.filename || identity}.`);
            }
            seenTargets.add(targetKey);
            const baseline = cmd.semanticBaselineBuffer ?? cmd.originalBuffer;
            const baselineRgba = rgbaAtOffset(baseline, slot.color.absoluteOffset);
            const baselineEnabled = enabledAtOffset(baseline, slot.enable?.absoluteOffset, slot.enable?.byteLength);
            const changesBaseline = !rgbaEquals(baselineRgba, rgba) || baselineEnabled !== enabled;
            // This color was saved while its material was still filed under the wrong part, where the
            // game ignored it. The slot now edits the mod's material file, so it cannot be restored.
            if (changesBaseline && slot.materialDefaultTargets?.length && cmd.partRepairMovedIds?.has(cluster.instanceId)) {
                operations.skippedSlots = (operations.skippedSlots ?? 0) + 1;
                operations.push(baselineSlotOperation(cmd, slot, savedCmd.filename || identity));
                continue;
            }
            if (changesBaseline && slot.materialEditBlockedReason) throw new Error(slot.materialEditBlockedReason);
            if (changesBaseline && slot.materialDefaultTargets?.length) {
                throw new Error("This saved state enables or overwrites a slot that now uses a shared material default. Edit that default directly and save a new state.");
            }
            const surface = validateSavedSlotSurface(cmd, slot, savedSlot.surface, savedCmd.filename || identity);
            operations.push({ cmd, slot, rgba: rgba.slice(), enabled, surface });
        }
        for (const { slot } of listedLater) operations.push(baselineSlotOperation(cmd, slot, savedCmd.filename || identity));
    }
    return operations;
}

/** Saved-state operation that puts a slot back to how it was loaded. */
function baselineSlotOperation(cmd, slot, label) {
    const baseline = cmdSemanticBaseline(cmd);
    return {
        cmd, slot,
        rgba: rgbaAtOffset(baseline, slot.color.absoluteOffset),
        enabled: enabledAtOffset(baseline, slot.enable?.absoluteOffset, slot.enable?.byteLength),
        surface: validateSavedSlotSurface(cmd, slot, undefined, label),
    };
}

// States saved before Blend Rate/Roughness/Metalness editing have no `surface`: those
// slots return to their original surface bytes. New states restore each field.
function validateSavedSlotSurface(cmd, slot, saved, label) {
    const baseline = cmdSemanticBaseline(cmd);
    const result = [];
    if (saved !== undefined && (saved === null || typeof saved !== "object" || Array.isArray(saved))) {
        throw new Error(`The color state contains invalid Blend Rate/Roughness/Metalness data in ${label}.`);
    }
    for (const key of SURFACE_KEYS) {
        const field = slot.surface?.[key];
        const entry = saved?.[key];
        if (saved !== undefined && entry !== null && entry !== undefined) {
            if (typeof entry !== "object" || typeof entry.enabled !== "boolean"
                || typeof entry.value !== "number" || !Number.isFinite(Math.fround(entry.value))) {
                throw new Error(`The color state contains an invalid ${surfaceLabel(key)} value in ${label}.`);
            }
            if (!field) throw new Error(`${label} has a different editable material/slot structure than the loaded CMD.`);
        }
        if (!field) continue;
        const original = readSurfaceField(baseline, field);
        if (!original) continue;
        const next = saved === undefined || entry === null || entry === undefined
            ? original
            : { enabled: entry.enabled, value: Math.fround(entry.value) };
        if (!surfaceStatesEqual(original, next)) {
            const reason = surfaceEditBlockedReason(cmd, slot, key, { activate: next.enabled });
            if (reason) throw new Error(`${label}: ${reason}`);
        }
        result.push({ key, field, state: next, original: next === original });
    }
    return result;
}

function applyColorStateDocument(document) {
    const operations = validateColorStateDocument(document);
    const defaultState = validateMaterialDefaultState(document);
    let changedSlots = 0;

    for (const { cmd, slot, rgba, enabled, surface } of operations) {
        const currentRgba = rgbaAtOffset(cmd.workingBuffer, slot.color.absoluteOffset);
        const currentEnabled = enabledAtOffset(
            cmd.workingBuffer,
            slot.enable?.absoluteOffset,
            slot.enable?.byteLength,
        );
        let surfaceChanged = false;
        for (const entry of surface ?? []) {
            const before = readSurfaceField(cmd.workingBuffer, entry.field);
            if (entry.original) {
                // Exact original bytes, so an unchanged field stays byte-identical.
                copySurfaceFieldBytes(cmd.workingBuffer, cmdSemanticBaseline(cmd), entry.field);
            } else if (!surfaceStatesEqual(before, entry.state)) {
                writeSurfaceField(cmd.workingBuffer, entry.field, entry.state);
            }
            if (!surfaceStatesEqual(before, readSurfaceField(cmd.workingBuffer, entry.field))) surfaceChanged = true;
        }
        if (!rgbaEquals(currentRgba, rgba) || currentEnabled !== enabled || surfaceChanged) changedSlots += 1;

        writeRgbaAtOffset(cmd.workingBuffer, slot.color.absoluteOffset, rgba);
        updateColorModelAtOffset(cmd, slot.color.absoluteOffset, rgba);
        if (enabled !== null) {
            writeEnableAtOffset(
                cmd.workingBuffer,
                slot.enable.absoluteOffset,
                slot.enable.byteLength ?? 1,
                enabled,
            );
            slot.enabled = enabled;
            slot.enable.value = enabled;
        }
    }

    for (const [path, record] of state.materialDefaultBuffers) {
        record.workingBuffer = defaultState.materialBuffers.get(path) || record.originalBuffer.slice(0);
    }
    refreshMaterialDefaultTargets();
    attachMaterialDefaultEditMetadata();
    changedSlots += defaultState.slotCount;

    state.surpriseSnapshots.clear();
    state.inspectorDirty = hasMaterialDefaultEdits() || state.cmdEntries.some(cmd => (
        diffBuffers(cmd.semanticBaselineBuffer ?? cmd.originalBuffer, cmd.workingBuffer).length > 0
    ));
    updateInspectorDirtyUi();
    renderColorClusters(state.cmdEntries[state.activeCmdIndex]?.colorClusters ?? []);
    renderCurrentChanges();
    renderSyncPanels();
    updateExportButtons();
    return { commandCount: document.commands.length, slotCount: operations.length, changedSlots, skippedSlots: operations.skippedSlots ?? 0 };
}

function validateMaterialDefaultState(document) {
    const materialBuffers = new Map();
    if (document.version === 1) return { materialBuffers, slotCount: 0 };
    if (!Array.isArray(document.materialDefaults)) throw new Error("The color state is missing its material defaults.");
    const seen = new Set();
    for (const saved of document.materialDefaults) {
        if (saved?.surface !== undefined) {
            validateSavedMaterialDefaultScalar(saved, seen, materialBuffers);
            continue;
        }
        if (typeof saved?.material !== "string" || !Number.isInteger(saved.slotIndex) || saved.slotIndex < 0
            || !Array.isArray(saved.rgba) || saved.rgba.length !== 4
            || saved.rgba.some(value => !Number.isInteger(value) || value < 0 || value > 255)
            || !Array.isArray(saved.targets) || !saved.targets.length) {
            throw new Error("The color state contains an invalid material default.");
        }
        const key = JSON.stringify([saved.material, saved.slotIndex, saved.targets.map(target => [target.sourcePath, target.materialIndex]).sort()]);
        if (seen.has(key)) throw new Error("The color state contains a duplicate material default.");
        seen.add(key);
        const seenPaths = new Set();
        for (const savedTarget of saved.targets) {
            const target = state.materialDefaultTargets.find(target => (
                target.name === saved.material && target.customizeColorIndexes.includes(saved.slotIndex)
                && target.sourcePath === savedTarget?.sourcePath && target.materialIndex === savedTarget?.materialIndex
            ));
            const identity = JSON.stringify([savedTarget?.sourcePath, savedTarget?.materialIndex]);
            if (!target || seenPaths.has(identity)) throw new Error("The loaded material files do not match this color state.");
            seenPaths.add(identity);
            const original = originalMaterialDefaultColor(target, saved.slotIndex);
            if (JSON.stringify(original.linearRgba) !== JSON.stringify(savedTarget.originalLinearRgba)) {
                throw new Error("The original material colors differ from this saved state. Load the ZIP used when it was saved.");
            }
            const propertyKey = JSON.stringify([target.sourcePath, target.materialIndex, saved.slotIndex]);
            if (seen.has(propertyKey)) throw new Error("The color state contains overlapping material defaults.");
            seen.add(propertyKey);
            const record = state.materialDefaultBuffers.get(target.sourcePath);
            const buffer = materialBuffers.get(target.sourcePath) || record.originalBuffer;
            const patch = savedTarget.linearRgba === undefined
                ? writeMaterialDefaultColor(buffer, zipEntryBaseName(target.sourcePath), target.name, saved.slotIndex, saved.rgba,
                    { materialIndex: target.materialIndex })
                : writeMaterialDefaultLinearColor(buffer, zipEntryBaseName(target.sourcePath), target.name, saved.slotIndex, savedTarget.linearRgba,
                    { materialIndex: target.materialIndex });
            materialBuffers.set(target.sourcePath, patch.buffer);
        }
    }
    return { materialBuffers, slotCount: document.materialDefaults.length };
}

/** A saved Color 1 Blend Rate / Roughness / Metalness in the mod MDF. */
function validateSavedMaterialDefaultScalar(saved, seen, materialBuffers) {
    if (typeof saved.material !== "string" || !Number.isInteger(saved.slotIndex) || saved.slotIndex < 0
        || !SURFACE_KEYS.includes(saved.surface) || typeof saved.value !== "number" || !Number.isFinite(Math.fround(saved.value))
        || !Array.isArray(saved.targets) || !saved.targets.length) {
        throw new Error("The color state contains an invalid material default.");
    }
    const key = JSON.stringify([saved.material, saved.surface, saved.slotIndex,
        saved.targets.map(target => [target?.sourcePath, target?.materialIndex]).sort()]);
    if (seen.has(key)) throw new Error("The color state contains a duplicate material default.");
    seen.add(key);
    for (const savedTarget of saved.targets) {
        const target = state.materialDefaultTargets.find(target => (
            target.name === saved.material && target.sourcePath === savedTarget?.sourcePath
            && target.materialIndex === savedTarget?.materialIndex
            && materialDefaultScalar(target, saved.surface, saved.slotIndex)
        ));
        if (!target) throw new Error("The loaded material files do not match this color state.");
        const original = originalMaterialDefaultScalar(target, saved.surface, saved.slotIndex);
        if (!original || !Object.is(Math.fround(original.value), Math.fround(savedTarget.originalValue))) {
            throw new Error("The original material values differ from this saved state. Load the ZIP used when it was saved.");
        }
        const propertyKey = JSON.stringify([target.sourcePath, target.materialIndex, saved.surface, saved.slotIndex]);
        if (seen.has(propertyKey)) throw new Error("The color state contains overlapping material defaults.");
        seen.add(propertyKey);
        const value = typeof savedTarget.value === "number" ? savedTarget.value : saved.value;
        const record = state.materialDefaultBuffers.get(target.sourcePath);
        const buffer = materialBuffers.get(target.sourcePath) || record.originalBuffer;
        const patch = writeMaterialDefaultScalar(buffer, zipEntryBaseName(target.sourcePath), target.name,
            saved.surface, saved.slotIndex, value, { materialIndex: target.materialIndex });
        materialBuffers.set(target.sourcePath, patch.buffer);
    }
}

async function loadColorStateFile(file) {
    if (!file) throw new Error("Choose a color-state file.");
    if (file.size > MAX_COLOR_STATE_BYTES) throw new Error("Color-state files are limited to 16 MiB.");
    let document;
    try {
        document = JSON.parse(await file.text());
    } catch {
        throw new Error("The selected file is not valid JSON.");
    }
    return applyColorStateDocument(document);
}


// ============================================================
// @anchor freecam-import
// FREECAM / EMV COLOR TRANSFER
// ============================================================

function resetFreecamPreview() {
    freecamImport = null;
    freecamPreview?.replaceChildren();
    if (freecamApplyBtn) freecamApplyBtn.disabled = true;
}

function updateFreecamButtons() {
    const cmd = state.cmdEntries[state.activeCmdIndex];
    for (const button of [freecamPasteBtn, freecamPreviewBtn, freecamFileBtn]) {
        if (button) button.disabled = !cmd;
    }
    if (freecamImport && freecamImport.cmd !== cmd) resetFreecamPreview();
    if (freecamUndo && !state.cmdEntries.includes(freecamUndo.cmd)) freecamUndo = null;
    if (freecamApplyBtn) freecamApplyBtn.disabled = !freecamImport
        || !freecamImport.plan.operations.some(operation => operation.changed);
    if (freecamUndoBtn) freecamUndoBtn.disabled = !freecamUndo || freecamUndo.cmd !== cmd;
    updateColorStringExportButtons();
}

function freecamColorCell(rgba, enabled = true) {
    const cell = document.createElement("td");
    const swatch = document.createElement("span");
    swatch.className = "swatch-inline";
    swatch.style.background = rgbaToHexString(rgba);
    const text = document.createElement("span");
    text.textContent = `${rgbaToHexString(rgba)} · ${describeColorName(rgba)}${enabled ? "" : " (inactive)"}`;
    cell.append(swatch, text);
    return cell;
}

// Freecam routes that write a shared material default: a color vector ("default")
// or a Blend Rate / Roughness / Metalness float ("default-surface").
const MATERIAL_DEFAULT_ROUTES = new Set(["default", "default-surface"]);
function isMaterialDefaultRoute(route) {
    return MATERIAL_DEFAULT_ROUTES.has(route);
}

function prepareFreecamColorImport(documentData, cmd) {
    const sourcePlan = planFreecamColorImport(documentData, cmd);
    const issues = sourcePlan.issues.slice();
    const operations = [];
    for (const operation of sourcePlan.operations) {
        try {
            if (operation.kind === "surface") {
                const route = surfaceEditRoute(cmd, operation.slot, operation.surfaceKey);
                if (route.kind === "blocked") throw new Error(route.reason);
                if (route.kind === "default") {
                    // Color 1 keeps this setting in the mod MDF: import into that float.
                    const defaultWrites = route.targets.map(target => {
                        const record = state.materialDefaultBuffers.get(target.sourcePath);
                        if (!record) throw new Error("Load the complete mod ZIP to edit this shared material default.");
                        return { target, ...writeMaterialDefaultScalar(record.workingBuffer, zipEntryBaseName(target.sourcePath),
                            target.name, operation.surfaceKey, operation.slotIndex, operation.value, { materialIndex: target.materialIndex }) };
                    });
                    operations.push({ ...operation, route: "default-surface", defaultWrites,
                        beforeDefaultValue: materialDefaultScalar(route.targets[0], operation.surfaceKey, operation.slotIndex)?.value,
                        changed: defaultWrites.some(write => write.changed) });
                    continue;
                }
                const reason = surfaceEditBlockedReason(cmd, operation.slot, operation.surfaceKey, { activate: true });
                if (reason) throw new Error(reason);
                operations.push({ ...operation, route: "surface" });
                continue;
            }
            if (operation.slot.materialEditBlockedReason) throw new Error(operation.slot.materialEditBlockedReason);
            if (!operation.slot.materialDefaultTargets?.length) {
                planColorSlotEdit(cmd, operation.slot, operation.rgba);
                operations.push({ ...operation, route: "cmd" });
                continue;
            }
            const defaultWrites = operation.slot.materialDefaultTargets.map(target => {
                const record = state.materialDefaultBuffers.get(target.sourcePath);
                if (!record) throw new Error("Load the complete mod ZIP to edit this shared material default.");
                return { target, ...writeMaterialDefaultLinearColor(record.workingBuffer,
                    zipEntryBaseName(target.sourcePath), target.name, operation.slotIndex, operation.linearRgba,
                    { materialIndex: target.materialIndex }) };
            });
            operations.push({ ...operation, route: "default", defaultWrites, rgba: defaultWrites[0].rgba,
                beforeRgba: slotRgba(operation.slot), beforeEnabled: false,
                changed: defaultWrites.some(write => write.changed),
            });
        } catch (error) {
            issues.push({ ...operation, reason: error.message || String(error) });
        }
    }
    const conflicts = new Set();
    const defaultOperations = operations.filter(operation => isMaterialDefaultRoute(operation.route));
    for (let i = 0; i < defaultOperations.length; i += 1) for (let j = i + 1; j < defaultOperations.length; j += 1) {
        const left = defaultOperations[i];
        const right = defaultOperations[j];
        for (const a of left.defaultWrites) for (const b of right.defaultWrites) {
            if (a.target.sourcePath !== b.target.sourcePath) continue;
            const start = Math.max(a.dataOffset, b.dataOffset);
            const end = Math.min(a.dataOffset + a.componentCount * 4, b.dataOffset + b.componentCount * 4);
            if (start >= end) continue;
            const aBytes = new Uint8Array(a.buffer, start, end - start);
            const bBytes = new Uint8Array(b.buffer, start, end - start);
            if (aBytes.some((value, index) => value !== bBytes[index])) { conflicts.add(left); conflicts.add(right); }
        }
    }
    for (const operation of conflicts) issues.push({ ...operation, reason: "Conflicting imported values overlap the same material default." });
    const supported = operations.filter(operation => !conflicts.has(operation));
    const cmdBuffer = cmd.workingBuffer.slice(0);
    const materialBuffers = new Map();
    const materialBeforeBuffers = new Map();
    for (const operation of supported) {
        if (operation.route === "surface") {
            if (operation.changed) writeSurfaceBytes(cmdBuffer, operation.field, { enabled: true, value: operation.value });
            continue;
        }
        if (isMaterialDefaultRoute(operation.route)) {
            for (const write of operation.defaultWrites) {
                const { target } = write;
                const record = state.materialDefaultBuffers.get(target.sourcePath);
                if (!materialBeforeBuffers.has(target.sourcePath)) materialBeforeBuffers.set(target.sourcePath, record.workingBuffer.slice(0));
                if (!operation.changed) continue;
                const buffer = materialBuffers.get(target.sourcePath) || record.workingBuffer;
                materialBuffers.set(target.sourcePath, (operation.route === "default-surface"
                    ? writeMaterialDefaultScalar(buffer, zipEntryBaseName(target.sourcePath), target.name,
                        operation.surfaceKey, operation.slotIndex, operation.value, { materialIndex: target.materialIndex })
                    : writeMaterialDefaultLinearColor(buffer, zipEntryBaseName(target.sourcePath), target.name,
                        operation.slotIndex, operation.linearRgba, { materialIndex: target.materialIndex })).buffer);
            }
        } else if (operation.changed) {
            writeRgbaAtOffset(cmdBuffer, operation.slot.color.absoluteOffset, operation.rgba);
            if (operation.slot.enable) {
                const enabled = writeEnableAtOffset(cmdBuffer, operation.slot.enable.absoluteOffset,
                    operation.slot.enable.byteLength ?? 1, true);
                if (!enabled) throw new Error("The CMD active-state field could not be updated safely.");
            }
        }
    }
    return { operations: supported, issues, duplicates: sourcePlan.duplicates, cmdBuffer, materialBuffers, materialBeforeBuffers };
}

function materialBuffersMatch(snapshot) {
    return [...snapshot].every(([path, buffer]) => {
        const record = state.materialDefaultBuffers.get(path);
        return record && !diffBuffers(buffer, record.workingBuffer).length;
    });
}

function freecamRouteSignature(plan) {
    return JSON.stringify(plan.operations.map(operation => [operation.material, operation.parameter, operation.route,
        operation.defaultWrites?.map(write => [write.target.sourcePath, write.target.materialIndex]) || []]));
}

function previewFreecamColors() {
    resetFreecamPreview();
    const documentData = parseFreecamColorTransfer(freecamInput.value);
    const cmd = state.cmdEntries[state.activeCmdIndex];
    const plan = prepareFreecamColorImport(documentData, cmd);
    freecamImport = { documentData, cmd, plan, importedMod: state.importedMod,
        clusters: cmd.colorClusters, beforeBuffer: cmd.workingBuffer.slice(0), text: freecamInput.value };
    const title = document.createElement("p");
    title.className = "freecam-preview-heading";
    title.textContent = `Import matching colors for ${cmdDisplayName(cmd)}.`
        + (documentData.source.object ? ` Source: ${documentData.source.object}.` : "");
    freecamPreview.append(title);
    const changed = plan.operations.filter(operation => operation.changed);
    const summary = document.createElement("p");
    const defaults = changed.filter(operation => isMaterialDefaultRoute(operation.route)).length;
    const surfaces = changed.filter(operation => operation.route === "surface").length;
    const cmdColors = changed.length - defaults - surfaces;
    summary.textContent = `${cmdColors} CMD color${cmdColors === 1 ? "" : "s"}, ${surfaces} Blend Rate/Roughness/Metalness setting${surfaces === 1 ? "" : "s"} and ${defaults} shared default${defaults === 1 ? "" : "s"} to update; ${plan.operations.length - changed.length} already match; ${plan.issues.length} skipped.`
        + (plan.duplicates ? ` ${plan.duplicates} identical mesh duplicates combined.` : "")
        + (documentData.skippedFields ? ` The export omitted ${documentData.skippedFields} unsupported or out-of-range fields.` : "");
    freecamPreview.append(summary);
    if (changed.length) {
        const scroll = document.createElement("div");
        scroll.className = "freecam-preview-scroll";
        const table = document.createElement("table");
        table.className = "freecam-preview-table";
        const head = document.createElement("thead");
        const headings = document.createElement("tr");
        for (const label of ["Material / slot", "Current", "Imported", "Destination"]) {
            const cell = document.createElement("th");
            cell.scope = "col";
            cell.textContent = label;
            headings.append(cell);
        }
        head.append(headings);
        const body = document.createElement("tbody");
        for (const operation of changed) {
            const row = document.createElement("tr");
            row.dataset.freecamRoute = operation.route;
            const name = document.createElement("td");
            name.textContent = `${operation.material} / ${operation.parameter}`;
            if (operation.route === "default-surface") {
                const before = document.createElement("td");
                before.textContent = `${surfaceLabel(operation.surfaceKey)} ${formatSurfaceValue(operation.beforeDefaultValue, operation.surfaceKey)} (material file)`;
                const after = document.createElement("td");
                after.textContent = `${surfaceLabel(operation.surfaceKey)} ${formatSurfaceValue(operation.value, operation.surfaceKey)}`;
                row.append(name, before, after);
            } else if (operation.route === "surface") {
                const before = document.createElement("td");
                before.textContent = `${surfaceLabel(operation.surfaceKey)} ${formatSurfaceState(operation.beforeSurface, operation.surfaceKey)}`;
                const after = document.createElement("td");
                after.textContent = `${surfaceLabel(operation.surfaceKey)} ${formatSurfaceValue(operation.value, operation.surfaceKey)}`;
                row.append(name, before, after);
            } else {
                row.append(name, freecamColorCell(operation.beforeRgba, operation.beforeEnabled), freecamColorCell(operation.rgba));
            }
            const destination = document.createElement("td");
            const isDefault = isMaterialDefaultRoute(operation.route);
            destination.textContent = isDefault ? "Shared material default" : cmdDisplayName(cmd);
            if (operation.route === "default-surface") {
                const scope = document.createElement("p");
                scope.className = "material-default-scope";
                scope.textContent = surfaceDefaultScopeText(operation.material, operation.surfaceKey, operation.slotIndex,
                    operation.defaultWrites.map(write => write.target));
                destination.appendChild(scope);
            } else if (operation.route === "default") {
                const scope = document.createElement("p");
                scope.className = "material-default-scope";
                scope.textContent = materialDefaultScopeText(operation.material, operation.slotIndex,
                    operation.defaultWrites.map(write => write.target));
                destination.appendChild(scope);
            }
            row.appendChild(destination);
            body.append(row);
        }
        table.append(head, body);
        scroll.append(table);
        freecamPreview.append(scroll);
    }
    if (plan.issues.length) {
        const details = document.createElement("details");
        const label = document.createElement("summary");
        label.textContent = `Review ${plan.issues.length} skipped material/slot matches`;
        const list = document.createElement("ul");
        for (const issue of plan.issues) {
            const item = document.createElement("li");
            item.textContent = `${issue.material} / ${issue.parameter}: ${issue.reason}`;
            list.append(item);
        }
        details.append(label, list);
        freecamPreview.append(details);
    }
    showStatus(freecamStatus, plan.issues.length ? "warn" : "good",
        changed.length ? (defaults
            ? "Preview ready. Shared defaults keep their CMD slots inactive and need a mod ZIP; CMD colors update the selected palette."
            : "Preview ready. Imported CMD slots will be active after applying.")
            : (plan.issues.length ? "No supported colors can be applied. Review the skipped matches." : "No matching colors need to change."));
    updateFreecamButtons();
}

function refreshAfterFreecamImport() {
    updateInspectorDirtyUi();
    renderColorClusters(state.cmdEntries[state.activeCmdIndex]?.colorClusters ?? []);
    renderCurrentChanges();
    renderSyncPanels();
    updateExportButtons();
}

function applyFreecamColors() {
    const pending = freecamImport;
    const cmd = state.cmdEntries[state.activeCmdIndex];
    if (!pending || pending.cmd !== cmd || pending.text !== freecamInput.value) throw new Error("Preview this export for the active CMD first.");
    if (pending.importedMod !== state.importedMod || pending.clusters !== cmd.colorClusters
        || diffBuffers(pending.beforeBuffer, cmd.workingBuffer).length || !materialBuffersMatch(pending.plan.materialBeforeBuffers)) {
        previewFreecamColors();
        showStatus(freecamStatus, "warn", "Colors changed since the preview. Review the updated preview, then apply again.");
        return;
    }
    const plan = prepareFreecamColorImport(pending.documentData, cmd);
    if (freecamRouteSignature(plan) !== freecamRouteSignature(pending.plan)) {
        previewFreecamColors();
        showStatus(freecamStatus, "warn", "The matching material files changed. Review the updated preview, then apply again.");
        return;
    }
    const operations = plan.operations.filter(operation => operation.changed);
    if (!operations.length) throw new Error("No matching colors need to change.");
    const beforeBuffer = cmd.workingBuffer.slice(0);
    const beforeMaterialBuffers = new Map([...plan.materialBuffers].map(([path]) => [path, state.materialDefaultBuffers.get(path).workingBuffer.slice(0)]));
    cmd.workingBuffer = plan.cmdBuffer;
    for (const [path, buffer] of plan.materialBuffers) state.materialDefaultBuffers.get(path).workingBuffer = buffer;
    syncSurfaceModels(cmd.workingBuffer, cmd.colorClusters);
    for (const operation of operations) {
        if (operation.route === "cmd") {
            updateColorModelAtOffset(cmd, operation.slot.color.absoluteOffset, operation.rgba);
            const enabled = enabledAtOffset(cmd.workingBuffer, operation.slot.enable?.absoluteOffset, operation.slot.enable?.byteLength);
            if (enabled !== null) { operation.slot.enabled = enabled; operation.slot.enable.value = enabled; }
            removeSurpriseSnapshotSlot(cmd, operation.slot.color.absoluteOffset);
        }
    }
    refreshMaterialDefaultTargets();
    attachMaterialDefaultEditMetadata();
    freecamUndo = { cmd, importedMod: state.importedMod, clusters: cmd.colorClusters, beforeBuffer, afterBuffer: cmd.workingBuffer.slice(0),
        beforeMaterialBuffers, afterMaterialBuffers: new Map([...plan.materialBuffers].map(([path, buffer]) => [path, buffer.slice(0)])),
        slots: operations.filter(operation => operation.route === "cmd").map(operation => operation.slot) };
    state.inspectorDirty = true;
    resetFreecamPreview();
    refreshAfterFreecamImport();
    const defaults = operations.filter(operation => isMaterialDefaultRoute(operation.route)).length;
    const surfaces = operations.filter(operation => operation.route === "surface").length;
    const cmdColors = operations.length - defaults - surfaces;
    showStatus(freecamStatus, "good", `Applied ${cmdColors} CMD color${cmdColors === 1 ? "" : "s"}, ${surfaces} Blend Rate/Roughness/Metalness setting${surfaces === 1 ? "" : "s"} and ${defaults} shared default${defaults === 1 ? "" : "s"}. `
        + (defaults ? "Build a mod ZIP to save the material defaults." : "Export the CMD or mod ZIP to save them.")
        + (plan.issues.length ? ` ${plan.issues.length} unsupported match${plan.issues.length === 1 ? " was" : "es were"} skipped.` : ""));
}

function undoFreecamColors() {
    const undo = freecamUndo;
    if (!undo || undo.cmd !== state.cmdEntries[state.activeCmdIndex]) return;
    if (undo.importedMod !== state.importedMod || undo.clusters !== undo.cmd.colorClusters
        || diffBuffers(undo.afterBuffer, undo.cmd.workingBuffer).length || !materialBuffersMatch(undo.afterMaterialBuffers)) {
        throw new Error("Colors changed after this import. Undo is unavailable to preserve your later edits; use Current Changes to revert individual colors.");
    }
    new Uint8Array(undo.cmd.workingBuffer).set(new Uint8Array(undo.beforeBuffer));
    for (const [path, buffer] of undo.beforeMaterialBuffers) state.materialDefaultBuffers.get(path).workingBuffer = buffer.slice(0);
    for (const slot of undo.slots) {
        if (!slot.color) continue;
        updateColorModelAtOffset(undo.cmd, slot.color.absoluteOffset, rgbaAtOffset(undo.beforeBuffer, slot.color.absoluteOffset));
        const enabled = enabledAtOffset(undo.beforeBuffer, slot.enable?.absoluteOffset, slot.enable?.byteLength);
        if (enabled !== null) { slot.enabled = enabled; slot.enable.value = enabled; }
    }
    syncSurfaceModels(undo.cmd.workingBuffer, undo.cmd.colorClusters);
    refreshMaterialDefaultTargets();
    attachMaterialDefaultEditMetadata();
    recomputeInspectorDirty();
    freecamUndo = null;
    resetFreecamPreview();
    refreshAfterFreecamImport();
    showStatus(freecamStatus, "good", "Undid the last color import. Earlier color edits were preserved.");
}

// ============================================================
// @anchor color-string-export
// ACTIVE CMD COLORS AS A COPYABLE IMPORT STRING
// ============================================================

function resetColorStringExport() {
    colorStringExport = null;
    if (colorStringOutput) colorStringOutput.value = "";
    hideStatus(colorStringStatus);
}

function updateColorStringExportButtons() {
    const cmd = state.cmdEntries[state.activeCmdIndex];
    for (const button of [colorStringGenerateBtn, colorStringCopyBtn]) {
        if (button) button.disabled = !cmd;
    }
    if (colorStringExport && (colorStringExport.cmd !== cmd || colorStringExport.clusters !== cmd.colorClusters
        || diffBuffers(colorStringExport.buffer, cmd.workingBuffer).length)) {
        resetColorStringExport();
        if (cmd) showStatus(colorStringStatus, "", "The active CMD changed. Generate or copy its current colors again.");
    }
}

function generateColorString() {
    resetColorStringExport();
    const cmd = state.cmdEntries[state.activeCmdIndex];
    const result = exportCmdColorTransfer(cmd, cmd ? cmdDisplayName(cmd) : undefined);
    colorStringOutput.value = result.text;
    colorStringOutput.setSelectionRange(0, 0);
    colorStringOutput.scrollTop = 0;
    colorStringOutput.scrollLeft = 0;
    colorStringExport = { cmd, clusters: cmd.colorClusters, buffer: cmd.workingBuffer.slice(0) };
    showStatus(colorStringStatus, result.skippedSlots ? "warn" : "good",
        `Ready: ${result.slotCount} active color slot${result.slotCount === 1 ? "" : "s"}`
        + (result.surfaceCount ? ` and ${result.surfaceCount} edited Blend Rate/Roughness/Metalness setting${result.surfaceCount === 1 ? "" : "s"}` : "")
        + ` from ${cmdDisplayName(cmd)}.`
        + (result.inactiveSlots ? ` ${result.inactiveSlots} inactive slot${result.inactiveSlots === 1 ? " was" : "s were"} omitted.` : "")
        + (result.skippedSlots ? ` ${result.skippedSlots} unsupported slot${result.skippedSlots === 1 ? " was" : "s were"} skipped.` : ""));
    return result;
}

// ============================================================
// @anchor export
// EXPORT
// ============================================================

function diffBuffers(original, working) {
    const a = new Uint8Array(original);
    const b = new Uint8Array(working);
    const diff = [];
    for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
        if (a[i] !== b[i]) {
            diff.push({ offset: i, before: a[i], after: b[i] });
        }
    }
    return diff;
}

function importedCmdPaths(cmd) {
    const paths = state.importedMod?.cmdPaths?.[cmdIdentityKey(cmd.metadata)];
    return Array.isArray(paths) ? paths : (paths ? [paths] : []);
}

function exportBaseline(cmd) {
    return state.importedMod?.lastZipExportBuffers?.[cmdIdentityKey(cmd.metadata)] || cmd.originalBuffer;
}

function enabledAtOffset(buffer, offset, byteLength = 1) {
    if (!Number.isInteger(offset) || offset < 0) return null;
    return new Uint8Array(buffer, offset, Math.max(1, byteLength)).some(byte => byte !== 0);
}

function isUnrepairedLayout(cmd, buffer) {
    return Boolean(cmd.partRepairClusterIds) && planMaterialPartRepair(
        inspectCmdBuffer(buffer).instanceParse.parsedInstances, state.expectedMaterialParts,
    ).moves.length > 0;
}

/**
 * Slots a saved state has no entry for because its file did not list those materials yet. They are
 * always the last ones, and they stay as loaded.
 */
function slotsListedLater(cmd, expectedSlots, savedCount) {
    const extra = expectedSlots.slice(savedCount);
    if (!extra.length || expectedSlots[savedCount - 1]?.clusterIndex === extra[0].clusterIndex) return [];
    const parts = clusterPartTypes(cmd.instanceParse.parsedInstances);
    const known = new Set(state.expectedMaterialParts.materials.map(material => `${material.partType}|${material.name}`));
    return extra.every(({ cluster }) => known.has(`${parts.get(cluster.instanceId)}|${cluster.name}`)) ? extra : [];
}

function semanticChangesSince(cmd, baseline) {
    const changes = [];
    // A file from before the part repair has its slots at other offsets, even at the same length.
    const colorBaseline = baseline.byteLength === cmd.workingBuffer.byteLength && !isUnrepairedLayout(cmd, baseline)
        ? baseline
        : (cmd.semanticBaselineBuffer ?? baseline);
    for (const cluster of cmd.colorClusters) for (const slot of cmdColorSlots(cluster)) {
        const offset = slot.color?.absoluteOffset;
        if (!Number.isInteger(offset)) continue;
        const beforeRgba = rgbaAtOffset(colorBaseline, offset);
        const afterRgba = rgbaAtOffset(cmd.workingBuffer, offset);
        const beforeEnabled = enabledAtOffset(colorBaseline, slot.enable?.absoluteOffset, slot.enable?.byteLength);
        const afterEnabled = enabledAtOffset(cmd.workingBuffer, slot.enable?.absoluteOffset, slot.enable?.byteLength);
        const surfaceChanges = colorBaseline.byteLength === cmd.workingBuffer.byteLength
            ? slotSurfaceChanges(colorBaseline, cmd.workingBuffer, slot)
            : [];
        if (!rgbaEquals(beforeRgba, afterRgba) || beforeEnabled !== afterEnabled || surfaceChanges.length) {
            changes.push({ cluster: cluster.name, slot: slot.runtimeName, beforeRgba, afterRgba, beforeEnabled, afterEnabled, surfaceChanges });
        }
    }
    return changes;
}

function buildExportChangelog(changedCmds) {
    const lines = ["SF6 Color Sync export", `Created: ${new Date().toLocaleString()}`, ""];
    for (const { cmd, changes } of changedCmds) {
        lines.push(`${cmdDisplayName(cmd)}: ${cmd.file.name}`);
        for (const change of changes) {
            const colorChanged = !rgbaEquals(change.beforeRgba, change.afterRgba) || change.beforeEnabled !== change.afterEnabled;
            lines.push(colorChanged
                ? `- ${change.cluster} · ${change.slot}: ${describeColorName(change.beforeRgba)} ${rgbaToHexString(change.beforeRgba)} → ${describeColorName(change.afterRgba)} ${rgbaToHexString(change.afterRgba)}`
                : `- ${change.cluster} · ${change.slot}`);
            if (change.beforeEnabled !== change.afterEnabled) lines.push(`  Active: ${change.beforeEnabled ? "Yes" : "No"} → ${change.afterEnabled ? "Yes" : "No"}`);
            for (const surfaceChange of change.surfaceChanges ?? []) lines.push(`  ${describeSurfaceChange(surfaceChange)}`);
        }
        lines.push("");
    }
    for (const target of state.materialDefaultTargets) {
        const record = state.materialDefaultBuffers.get(target.sourcePath);
        const baseline = parseMdfMaterialNames(record.lastExportBuffer, zipEntryBaseName(target.sourcePath))
            .find(material => material.materialIndex === target.materialIndex);
        for (const color of target.customizeColors) {
            const before = baseline.customizeColors.find(previous => previous.index === color.index);
            if (rgbaEquals(before.cmdRgba, color.cmdRgba)) continue;
            lines.push(`Shared material default: ${target.sourcePath}`,
                `- ${target.name} · CustomizeColor_${color.index}: ${rgbaToHexString(before.cmdRgba)} → ${rgbaToHexString(color.cmdRgba)}`, "");
        }
        for (const scalar of target.customizeScalars ?? []) {
            const before = materialDefaultScalar(baseline, scalar.key, scalar.index);
            if (!before || Object.is(Math.fround(before.value), Math.fround(scalar.value))) continue;
            lines.push(`Shared material default: ${target.sourcePath}`,
                `- ${target.name} · ${scalar.parameter}: ${formatSurfaceValue(before.value, scalar.key)} → ${formatSurfaceValue(scalar.value, scalar.key)}`, "");
        }
    }
    return new TextEncoder().encode(`${lines.join("\n")}\n`);
}

function updateExportButtons() {
    const hasChanges = hasMaterialDefaultEdits({ sinceExport: true }) || state.cmdEntries.some(cmd => diffBuffers(exportBaseline(cmd), cmdExportBuffer(cmd)).length > 0);
    const hasCmds = state.cmdEntries.length > 0;
    const exportsUnedited = includeUneditedColorsInput?.checked === true && Boolean(state.importedMod) && hasCmds;
    if (buildButton) buildButton.disabled = !hasChanges && !exportsUnedited;
    if (exportCmdButton) {
        exportCmdButton.disabled = !hasChanges || hasMaterialDefaultEdits();
        exportCmdButton.title = hasMaterialDefaultEdits() ? "Shared material defaults need a mod ZIP, which includes the material files." : "Export modified CMD files";
    }
    if (exportColorsZipButton) exportColorsZipButton.disabled = !state.importedMod || state.cmdEntries.length === 0;
    if (saveColorStateBtn) saveColorStateBtn.disabled = !hasCmds;
    if (loadColorStateBtn) loadColorStateBtn.disabled = !hasCmds;
    updateFreecamButtons();
}

function updateZipFileNameField() {
    zipFileNameField?.classList.toggle("hidden", !state.importedMod);
    zipTargetReminder?.classList.toggle("hidden", !state.importedMod?.requiredTargetSelection);
    exportColorsZipButton?.classList.toggle("hidden", !state.importedMod);
}

async function exportModifiedCmdFiles() {
    if (hasMaterialDefaultEdits()) throw new Error("These edits include shared material defaults. Export a mod ZIP to keep the material files with your colors.");
    const exported = [];

    for (const cmd of state.cmdEntries) {
        if (diffBuffers(cmd.originalBuffer, cmdExportBuffer(cmd)).length === 0) continue;
        if (cmdExportBuffer(cmd) !== cmd.unrepairedBuffer) synchronizeCmdInstanceCrcs(cmd);
        const exportBuffer = cmdExportBuffer(cmd);
        const changes = diffBuffers(cmd.originalBuffer, exportBuffer);
        const destination = await saveExportFile(
            "cmd",
            new Uint8Array(exportBuffer),
            cmd.file.name,
            { replaceExisting: Boolean(replaceDuplicateExportsInput?.checked) },
        );
        if (destination.mode === "cancelled") continue;
        exported.push({
            file: cmd.file.name,
            changedBytes: changes.length,
            ...destination,
        });
    }

    if (exported.length === 0) {
        throw new Error("No changes to export.");
    }
    return exported;
}

async function buildModZip({ colorsOnly = false } = {}) {
    const importedModSnapshot = state.importedMod;
    if (colorsOnly && !state.importedMod) {
        throw new Error("Load a mod ZIP before exporting a colors-only ZIP.");
    }
    const includeColorBackups = includeColorBackupsInput?.checked !== false;
    // On: every loaded CMD goes in, stock SF6 Colors.zip palettes included.
    const includeUnedited = includeUneditedColorsInput?.checked === true;
    const modinfoPath = state.importedMod?.modinfoPath || "modinfo.ini";
    const modRoot = zipEntryDirectory(modinfoPath);
    const requiredMaterialPaths = new Set([...state.materialDefaultBuffers.entries()]
        .filter(([, record]) => diffBuffers(record.originalBuffer, record.workingBuffer).length > 0)
        .map(([path]) => path));
    if (colorsOnly && [...requiredMaterialPaths].some(path => !path.toLowerCase().startsWith(modRoot.toLowerCase()))) {
        throw new Error("These shared defaults belong to separate mod variants. Build the full mod ZIP to preserve their meshes, textures, and component dependencies.");
    }
    const files = colorsOnly
        ? Object.fromEntries(Object.entries(state.importedMod.entries).filter(([path]) => (
            isColorBackupPath(path)
            && path.toLowerCase().startsWith(modRoot.toLowerCase())
        )))
        : state.importedMod
            ? { ...state.importedMod.entries }
            : {};

    if (!includeColorBackups) {
        for (const path of Object.keys(files)) {
            if (
                path.toLowerCase().startsWith(modRoot.toLowerCase())
                && isColorBackupPath(path)
            ) {
                delete files[path];
            }
        }
    }

    const exported = [];
    const includedCmds = [];
    const changedCmds = [];
    const materialPaths = colorsOnly ? requiredMaterialPaths : new Set(state.materialDefaultTargets.map(target => target.sourcePath));
    const changedMaterialSources = [...state.materialDefaultBuffers.entries()].filter(([, record]) => (
        diffBuffers(record.lastExportBuffer, record.workingBuffer).length > 0
    ));
    const materialRoots = new Set(state.materialDefaultTargets.filter(target => requiredMaterialPaths.has(target.sourcePath)).map(target => target.root));
    const includesSharedComponents = materialRoots.size > 1 || [...materialRoots].some(root => root !== modRoot);
    for (const [path, record] of state.materialDefaultBuffers) {
        if ((colorsOnly && requiredMaterialPaths.has(path)) || (!colorsOnly && diffBuffers(record.lastExportBuffer, record.workingBuffer).length > 0)) {
            files[path] = new Uint8Array(record.workingBuffer.slice(0));
        }
    }

    for (const cmd of state.cmdEntries) {
        const baseline = exportBaseline(cmd);
        const semanticChanges = semanticChangesSince(cmd, baseline);
        const changed = diffBuffers(baseline, cmdExportBuffer(cmd)).length > 0;
        if (changed && cmdExportBuffer(cmd) !== cmd.unrepairedBuffer) synchronizeCmdInstanceCrcs(cmd);
        const exportBuffer = cmdExportBuffer(cmd);
        const changes = diffBuffers(baseline, exportBuffer);

        let paths = importedCmdPaths(cmd);
        // EX/DX palettes pulled in from SF6 Colors.zip are only exported once
        // edited, so exports don't fill up with stock copies (unless the
        // "Include unedited colors" toggle is on).
        if (
            !includeUnedited
            && cmd.metadata.variant !== "standard"
            && !paths.some(path => state.importedMod?.hadLiveCmd?.[path])
            && diffBuffers(cmd.semanticBaselineBuffer || cmd.originalBuffer, cmd.workingBuffer).length === 0
        ) continue;
        if (colorsOnly) {
            const ownedPaths = paths.filter(path => path.toLowerCase().startsWith(modRoot.toLowerCase()));
            if (ownedPaths.length) paths = ownedPaths;
        }
        if (!paths.length) paths.push(`${colorsOnly ? modRoot : ""}natives/STM/Product/Model/esf/`
                + `${cmd.metadata.esfId}/`
                + `${cmd.metadata.costumeFolder}/`
                + cmd.file.name);

        if (colorsOnly || changed || includeUnedited) {
            paths.forEach(path => { files[path] = new Uint8Array(exportBuffer.slice(0)); });
            includedCmds.push({ cmd, paths });
            exported.push({
                file: cmd.file.name,
                changedBytes: changes.length,
            });
        }
        if (changed) changedCmds.push({ cmd, paths, baseline, changes: semanticChanges });
    }

    for (const [path, record] of changedMaterialSources) exported.push({
        file: zipEntryBaseName(path), changedBytes: diffBuffers(record.lastExportBuffer, record.workingBuffer).length,
    });
    if (exported.length === 0) {
        throw new Error(colorsOnly ? "No CMD colors are loaded." : "Nothing changed.");
    }

    const requestedName = modNameInput?.value?.trim() || "SF6 Colors";
    const name = includesSharedComponents
        ? (parseModinfoValue(state.importedMod?.modinfoText, "name") || requestedName)
        : colorsOnly ? withOnlyColorsSuffix(requestedName) : requestedName;
    const description =
        modDescriptionInput?.value?.trim() || "Created with SF6 Color Sync";
    const author = modAuthorInput?.value?.trim() || "ZZtai";

    let screenshotEntry = null;
    if (state.screenshotFile) {
        const shotBuf = new Uint8Array(await state.screenshotFile.arrayBuffer());
        screenshotEntry =
            state.screenshotZipName
            || screenshotZipEntryName(state.screenshotFile);
        files[screenshotEntry] = shotBuf;
    }

    if (includeColorBackups) {
        const createdAt = new Date().toISOString();
        const originalSources = state.importedMod
            ? (colorsOnly ? includedCmds : state.cmdEntries.map(cmd => ({ cmd, paths: importedCmdPaths(cmd) })))
                .flatMap(({ cmd, paths }) => paths.map(path => ({ path, buffer: cmd.originalBuffer })))
            : changedCmds.flatMap(({ cmd, paths }) => paths.map(path => ({ path, buffer: cmd.originalBuffer })));
        const historySources = changedCmds.flatMap(({ paths, baseline }) => paths
            .filter(path => state.importedMod?.hadLiveCmd?.[path])
            .map(path => ({ path, buffer: baseline })));
        for (const path of materialPaths) originalSources.push({ path, buffer: state.materialDefaultBuffers.get(path).originalBuffer });
        for (const [path, record] of changedMaterialSources) {
            if (!colorsOnly || materialPaths.has(path)) historySources.push({ path, buffer: record.lastExportBuffer });
        }
        writeColorBackupSnapshots({
            files,
            modRoot,
            manifest: state.importedMod?.colorBackupManifest || emptyColorBackupManifest(),
            originalSources,
            historySources,
            customMaterials: state.customMaterialMappings,
            changelogBytes: historySources.length ? buildExportChangelog(changedCmds) : null,
            createdAt,
        });
    }

    const modinfoScreenshot = screenshotEntry?.startsWith(modRoot)
        ? screenshotEntry.slice(modRoot.length)
        : screenshotEntry;
    files[modinfoPath] = new TextEncoder().encode(buildModinfo(
        state.importedMod?.modinfoText,
        { name, description, author, screenshot: modinfoScreenshot },
    ));

    setZipExportProgress(0);
    await waitForBrowserPaint();
    const zip = await createCompressedZip(files, {
        level: 6,
        onProgress(completed, total) {
            const percent = (completed / total) * 100;
            setZipExportProgress(percent);
            showStatus(buildStatus, "", `Compressing mod ZIP… ${Math.round(percent)}%`);
        },
    });
    const requestedZipName = zipFileNameInput?.value?.trim();
    const cleanedZipName = requestedZipName
        ? zipEntryBaseName(requestedZipName).replace(/[<>:"/\\|?*]+/g, "_")
        : "";
    const exportZipName = cleanedZipName
        ? (cleanedZipName.toLowerCase().endsWith(".zip") ? cleanedZipName : `${cleanedZipName}.zip`)
        : state.importedMod?.sourceName
            || `${name.replace(/[<>:"/\\|?*]+/g, "_")}.zip`;
    const finalZipName = colorsOnly ? colorsOnlyZipFilename(exportZipName) : exportZipName;
    const destination = await saveExportFile(
        "zip",
        zip,
        finalZipName,
        {
            type: "application/zip",
            replaceExisting: Boolean(replaceDuplicateExportsInput?.checked),
        },
    );
    if (destination.mode === "cancelled") throw new Error("ZIP export cancelled.");
    if (state.importedMod && state.importedMod === importedModSnapshot && !colorsOnly) {
        state.importedMod.entries = files;
        state.importedMod.colorBackupManifest = readColorBackupManifest(files, modRoot);
        for (const { cmd, paths } of changedCmds) {
            const bytes = files[paths[0]];
            state.importedMod.lastZipExportBuffers[cmdIdentityKey(cmd.metadata)] = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
            paths.forEach(path => { state.importedMod.hadLiveCmd[path] = true; });
        }
        for (const [path, record] of state.materialDefaultBuffers) {
            const bytes = files[path];
            if (bytes) record.lastExportBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        }
        renderColorBackupPanel();
    }
    return { exported, destination, colorsOnly };
}


// ============================================================
// @anchor color-picker
// COLOR PICKER
// ============================================================

function rgbToHsv(r, g, b) {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const d = max - min;
    let h = 0;
    const s = max === 0 ? 0 : d / max;
    const v = max;

    if (d !== 0) {
        switch (max) {
            case rn: h = ((gn - bn) / d + (gn < bn ? 6 : 0)); break;
            case gn: h = (bn - rn) / d + 2; break;
            default: h = (rn - gn) / d + 4; break;
        }
        h *= 60;
    }
    return { h, s, v };
}

function hsvToRgb(h, s, v) {
    const c = v * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = v - c;
    let rp = 0;
    let gp = 0;
    let bp = 0;

    if (h < 60) [rp, gp, bp] = [c, x, 0];
    else if (h < 120) [rp, gp, bp] = [x, c, 0];
    else if (h < 180) [rp, gp, bp] = [0, c, x];
    else if (h < 240) [rp, gp, bp] = [0, x, c];
    else if (h < 300) [rp, gp, bp] = [x, 0, c];
    else [rp, gp, bp] = [c, 0, x];

    return [
        Math.round((rp + m) * 255),
        Math.round((gp + m) * 255),
        Math.round((bp + m) * 255),
    ];
}

function renderRuntimeColorReadout(visualRgba) {
    const runtimeRgba = cmdRgbaToRuntimeRgba(visualRgba);
    const runtimeHex = rgbaToHexString(runtimeRgba);

    if (colorPickerRuntimeSwatch) {
        colorPickerRuntimeSwatch.style.background = runtimeHex;
        colorPickerRuntimeSwatch.title = runtimeHex;
    }
    if (colorPickerRuntimeHex) colorPickerRuntimeHex.textContent = runtimeHex;
    if (colorPickerRuntimeName) {
        colorPickerRuntimeName.textContent = describeColorName(runtimeRgba);
    }
}

function renderOriginalColorReadout() {
    const originalRgba = colorPickerState.originalRgba;
    const originalHex = rgbaToHexString(originalRgba);
    if (colorPickerOriginalSwatch) {
        colorPickerOriginalSwatch.style.background = originalHex;
        colorPickerOriginalSwatch.title = originalHex;
    }
    if (colorPickerOriginalHex) colorPickerOriginalHex.textContent = originalHex;
    if (colorPickerOriginalName) colorPickerOriginalName.textContent = describeColorName(originalRgba);
    if (colorPickerOriginalRestore) {
        colorPickerOriginalRestore.disabled = rgbaEquals(colorPickerState.rgba, originalRgba);
    }
}

function syncPickerFromRgba(rgba, { skipHex = false } = {}) {
    colorPickerState.rgba = rgba.map(clampByte);
    colorPickerState.hsv = rgbToHsv(rgba[0], rgba[1], rgba[2]);

    const hex = rgbaToHexString(colorPickerState.rgba);
    if (colorPickerPreview) colorPickerPreview.style.background = hex;
    if (colorPickerHex && !skipHex) colorPickerHex.value = hex;
    if (colorPickerR) colorPickerR.value = colorPickerState.rgba[0];
    if (colorPickerG) colorPickerG.value = colorPickerState.rgba[1];
    if (colorPickerB) colorPickerB.value = colorPickerState.rgba[2];
    if (colorPickerA) colorPickerA.value = colorPickerState.rgba[3];
    if (colorPickerHue) colorPickerHue.value = String(Math.round(colorPickerState.hsv.h));
    renderRuntimeColorReadout(colorPickerState.rgba);
    renderOriginalColorReadout();

    if (colorPickerSv) {
        const hueRgb = hsvToRgb(colorPickerState.hsv.h, 1, 1);
        colorPickerSv.style.background =
            `linear-gradient(to top, #000, transparent),`
            + `linear-gradient(to right, #fff, rgb(${hueRgb.join(",")}))`;
    }

    if (colorPickerSvCursor && colorPickerSv) {
        const rect = colorPickerSv.getBoundingClientRect();
        const w = rect.width || 180;
        const h = rect.height || 140;
        colorPickerSvCursor.style.left = `${colorPickerState.hsv.s * w}px`;
        colorPickerSvCursor.style.top = `${(1 - colorPickerState.hsv.v) * h}px`;
    }
}

// Surprise Me inside the color box: the same style and strength as the Surprise Me menu, applied
// to the one color being edited. It is an ordinary edit, so Revert and Current Changes cover it.
function renderColorPickerSurprise() {
    const { preset, intensity } = state.surpriseConfig;
    const percent = Math.max(5, Math.round(intensity * 100));
    if (colorPickerSurpriseStyles) {
        if (!colorPickerSurpriseStyles.childElementCount) {
            for (const option of SURPRISE_PRESETS) {
                const chip = document.createElement("button");
                chip.type = "button";
                chip.className = "color-picker-surprise-style";
                chip.dataset.preset = option.id;
                chip.title = option.label;
                chip.setAttribute("aria-label", `${option.label} style`);
                chip.style.background = `linear-gradient(135deg, ${option.sample})`;
                chip.addEventListener("click", () => {
                    state.surpriseConfig.preset = option.id;
                    saveSurpriseConfig();
                    renderColorPickerSurprise();
                    updateSurpriseButtonStates();
                });
                colorPickerSurpriseStyles.appendChild(chip);
            }
        }
        for (const chip of colorPickerSurpriseStyles.children) {
            chip.setAttribute("aria-pressed", String(chip.dataset.preset === preset));
        }
    }
    if (colorPickerSurpriseStrength) {
        colorPickerSurpriseStrength.value = String(percent);
        colorPickerSurpriseStrength.style.setProperty("--fill", `${percent}%`);
    }
    if (colorPickerSurpriseValue) {
        const label = SURPRISE_PRESETS.find(option => option.id === preset)?.label ?? "Random";
        colorPickerSurpriseValue.textContent = `${label} · ${percent}%`;
    }
}

function rollColorPickerSurprise() {
    if (!colorPickerState.open) return;
    // Rolling again starts from the color before the first roll, so low strengths do not drift.
    const continuing = colorPickerState.surpriseLast && rgbaEquals(colorPickerState.rgba, colorPickerState.surpriseLast);
    const base = continuing ? colorPickerState.surpriseBase : colorPickerState.rgba.slice();
    const intensity = Math.max(0.05, state.surpriseConfig.intensity);
    const rgba = mixSurpriseRgb(base, createSurpriseRoll(state.surpriseConfig.preset)(base), intensity);
    colorPickerState.surpriseBase = base;
    colorPickerState.surpriseLast = rgba;
    syncPickerFromRgba(rgba);
    emitPickerChange();
}

function emitPickerChange() {
    if (typeof colorPickerState.onChange === "function") {
        colorPickerState.onChange(colorPickerState.rgba.slice());
    }
}

function clampColorPickerBounds(bounds) {
    const pad = 8;
    const maxWidth = Math.max(1, window.innerWidth - (pad * 2));
    const maxHeight = Math.max(1, window.innerHeight - (pad * 2));
    const minWidth = Math.min(240, maxWidth);
    const minHeight = Math.min(420, maxHeight);
    const width = Math.min(maxWidth, Math.max(minWidth, Number(bounds.width) || minWidth));
    const height = Math.min(maxHeight, Math.max(minHeight, Number(bounds.height) || minHeight));
    const left = Math.min(
        window.innerWidth - width - pad,
        Math.max(pad, Number(bounds.left) || pad),
    );
    const top = Math.min(
        window.innerHeight - height - pad,
        Math.max(pad, Number(bounds.top) || pad),
    );
    return { left, top, width, height };
}

function applySavedColorPickerBounds() {
    if (!customColorPicker || !colorPickerState.savedBounds) return false;
    const bounds = clampColorPickerBounds(colorPickerState.savedBounds);
    colorPickerState.savedBounds = bounds;
    customColorPicker.style.left = `${bounds.left}px`;
    customColorPicker.style.top = `${bounds.top}px`;
    customColorPicker.style.width = `${bounds.width}px`;
    customColorPicker.style.height = `${bounds.height}px`;
    return true;
}

function saveCurrentColorPickerBounds() {
    if (!customColorPicker || customColorPicker.classList.contains("hidden")) return;
    const rect = customColorPicker.getBoundingClientRect();
    const bounds = clampColorPickerBounds({
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
    });
    colorPickerState.savedBounds = bounds;
    saveUiState({ colorPickerBounds: bounds });
}

function resetColorPickerLayout() {
    colorPickerState.savedBounds = null;
    saveUiState({ colorPickerBounds: null });
    if (!customColorPicker) return;
    customColorPicker.style.width = "";
    customColorPicker.style.height = "";
    positionColorPicker(colorPickerState.anchor, { ignoreSaved: true });
}

function positionRuntimeColorTooltip() {
    if (!colorPickerRuntimeInfo || !colorPickerRuntimeTooltip) return;
    const anchorRect = colorPickerRuntimeInfo.getBoundingClientRect();
    const tooltipRect = colorPickerRuntimeTooltip.getBoundingClientRect();
    const pad = 8;
    const gap = 8;
    const left = Math.min(
        window.innerWidth - tooltipRect.width - pad,
        Math.max(pad, anchorRect.left + (anchorRect.width - tooltipRect.width) / 2),
    );
    let top = anchorRect.top - tooltipRect.height - gap;
    if (top < pad) top = anchorRect.bottom + gap;
    top = Math.min(window.innerHeight - tooltipRect.height - pad, Math.max(pad, top));
    colorPickerRuntimeTooltip.style.left = `${left}px`;
    colorPickerRuntimeTooltip.style.top = `${top}px`;
}

function showRuntimeColorTooltip() {
    if (!colorPickerRuntimeTooltip) return;
    positionRuntimeColorTooltip();
    colorPickerRuntimeTooltip.classList.add("visible");
    colorPickerRuntimeTooltip.setAttribute("aria-hidden", "false");
}

function hideRuntimeColorTooltip() {
    colorPickerRuntimeTooltip?.classList.remove("visible");
    colorPickerRuntimeTooltip?.setAttribute("aria-hidden", "true");
}

function positionColorPicker(anchor, { ignoreSaved = false } = {}) {
    if (!customColorPicker || !anchor) return;
    if (!ignoreSaved && applySavedColorPickerBounds()) return;
    const rect = anchor.getBoundingClientRect();
    const pad = 8;
    const contentGap = 12;
    const pw = customColorPicker.offsetWidth || 220;
    const ph = customColorPicker.offsetHeight || 280;

    let left = rect.left;
    let top = rect.bottom + pad;

    // Material rows have a wide descriptive-name lane between the swatch and
    // hex input. Prefer that lane so the picker leaves the useful color boxes
    // and exact hex values visible; friendly names may sit behind the picker.
    const slotRow = anchor.closest?.(".cluster-slot-row");
    const rowHexInput = slotRow?.querySelector(".cluster-slot-hex");
    if (rowHexInput) {
        const hexRect = rowHexInput.getBoundingClientRect();
        const controlsShareLine = Math.abs(hexRect.top - rect.top) < Math.max(rect.height, hexRect.height);
        const laneLeft = rect.right + contentGap;
        const laneRight = hexRect.left - contentGap;

        if (controlsShareLine && laneRight - laneLeft >= pw) {
            // Sit as far right as possible inside the name lane.
            left = laneRight - pw;
        } else if (hexRect.right + contentGap + pw <= window.innerWidth - pad) {
            left = hexRect.right + contentGap;
        } else if (rect.left - contentGap - pw >= pad) {
            left = rect.left - contentGap - pw;
        }
    }

    if (left + pw > window.innerWidth - pad) {
        left = Math.max(pad, window.innerWidth - pw - pad);
    }
    if (top + ph > window.innerHeight - pad) {
        top = Math.max(pad, rect.top - ph - pad);
    }

    customColorPicker.style.left = `${left}px`;
    customColorPicker.style.top = `${top}px`;
}

function openCustomColorPicker(anchor, rgba, onChange, onClose = null, { originalRgba = rgba } = {}) {
    if (colorPickerState.open && colorPickerState.anchor === anchor) {
        closeCustomColorPicker();
        return;
    }
    colorPickerState.open = true;
    colorPickerState.anchor = anchor;
    colorPickerState.onChange = onChange;
    colorPickerState.onClose = onClose;
    colorPickerState.originalRgba = (originalRgba ?? rgba ?? [255, 255, 255, 255]).map(clampByte);
    colorPickerState.surpriseBase = null;
    colorPickerState.surpriseLast = null;
    renderColorPickerSurprise();
    syncPickerFromRgba(rgba ?? [255, 255, 255, 255]);
    customColorPicker?.classList.remove("hidden");
    positionColorPicker(anchor);
    // The picker was hidden during the first sync, so refresh geometry now
    // that its restored or default size is measurable.
    syncPickerFromRgba(colorPickerState.rgba, { skipHex: true });
}

function closeCustomColorPicker() {
    const onClose = colorPickerState.onClose;
    hideRuntimeColorTooltip();
    colorPickerState.open = false;
    colorPickerState.anchor = null;
    colorPickerState.onChange = null;
    colorPickerState.onClose = null;
    colorPickerState.originalRgba = [255, 255, 255, 255];
    colorPickerState.draggingWindow = false;
    colorPickerState.resizingWindow = false;
    customColorPicker?.classList.remove("is-dragging");
    customColorPicker?.classList.remove("is-resizing");
    customColorPicker?.classList.add("hidden");
    onClose?.();
}

function bindColorPickerEvents() {
    if (!customColorPicker) return;

    const movePickerWindow = (left, top) => {
        const pad = 8;
        const width = customColorPicker.offsetWidth;
        const height = customColorPicker.offsetHeight;
        const maxLeft = Math.max(pad, window.innerWidth - width - pad);
        const maxTop = Math.max(pad, window.innerHeight - height - pad);
        customColorPicker.style.left = `${Math.min(maxLeft, Math.max(pad, left))}px`;
        customColorPicker.style.top = `${Math.min(maxTop, Math.max(pad, top))}px`;
    };

    customColorPicker.addEventListener("pointerdown", e => {
        if (e.button !== 0) return;
        if (e.target.closest("input, button, .color-picker-sv")) return;

        const rect = customColorPicker.getBoundingClientRect();
        colorPickerState.draggingWindow = true;
        colorPickerState.dragOffsetX = e.clientX - rect.left;
        colorPickerState.dragOffsetY = e.clientY - rect.top;
        customColorPicker.classList.add("is-dragging");
        customColorPicker.setPointerCapture(e.pointerId);
        e.preventDefault();
    });

    customColorPicker.addEventListener("pointermove", e => {
        if (!colorPickerState.draggingWindow) return;
        movePickerWindow(
            e.clientX - colorPickerState.dragOffsetX,
            e.clientY - colorPickerState.dragOffsetY,
        );
    });

    const stopDraggingPickerWindow = () => {
        const wasDragging = colorPickerState.draggingWindow;
        colorPickerState.draggingWindow = false;
        customColorPicker.classList.remove("is-dragging");
        if (wasDragging) saveCurrentColorPickerBounds();
    };
    customColorPicker.addEventListener("pointerup", stopDraggingPickerWindow);
    customColorPicker.addEventListener("pointercancel", stopDraggingPickerWindow);

    colorPickerResize?.addEventListener("pointerdown", event => {
        if (event.button !== 0) return;
        const rect = customColorPicker.getBoundingClientRect();
        colorPickerState.resizingWindow = true;
        colorPickerState.resizeStartX = event.clientX;
        colorPickerState.resizeStartY = event.clientY;
        colorPickerState.resizeStartWidth = rect.width;
        colorPickerState.resizeStartHeight = rect.height;
        colorPickerResize.setPointerCapture(event.pointerId);
        customColorPicker.classList.add("is-resizing");
        event.preventDefault();
        event.stopPropagation();
    });

    colorPickerResize?.addEventListener("pointermove", event => {
        if (!colorPickerState.resizingWindow) return;
        const rect = customColorPicker.getBoundingClientRect();
        const pad = 8;
        const maxWidth = Math.max(1, window.innerWidth - rect.left - pad);
        const maxHeight = Math.max(1, window.innerHeight - rect.top - pad);
        const minWidth = Math.min(240, maxWidth);
        const minHeight = Math.min(420, maxHeight);
        const width = Math.min(
            maxWidth,
            Math.max(minWidth, colorPickerState.resizeStartWidth + event.clientX - colorPickerState.resizeStartX),
        );
        const height = Math.min(
            maxHeight,
            Math.max(minHeight, colorPickerState.resizeStartHeight + event.clientY - colorPickerState.resizeStartY),
        );
        customColorPicker.style.width = `${width}px`;
        customColorPicker.style.height = `${height}px`;
        syncPickerFromRgba(colorPickerState.rgba, { skipHex: true });
    });

    const stopResizingPickerWindow = () => {
        const wasResizing = colorPickerState.resizingWindow;
        colorPickerState.resizingWindow = false;
        customColorPicker.classList.remove("is-resizing");
        if (wasResizing) saveCurrentColorPickerBounds();
    };
    colorPickerResize?.addEventListener("pointerup", stopResizingPickerWindow);
    colorPickerResize?.addEventListener("pointercancel", stopResizingPickerWindow);
    colorPickerResetLayout?.addEventListener("click", resetColorPickerLayout);
    colorPickerSurpriseRoll?.addEventListener("click", rollColorPickerSurprise);
    colorPickerSurpriseStrength?.addEventListener("input", () => {
        state.surpriseConfig.intensity = Math.max(0.05, Math.min(1, Number(colorPickerSurpriseStrength.value) / 100));
        saveSurpriseConfig();
        renderColorPickerSurprise();
        updateSurpriseButtonStates();
    });
    colorPickerRuntimeInfo?.addEventListener("mouseenter", showRuntimeColorTooltip);
    colorPickerRuntimeInfo?.addEventListener("mouseleave", hideRuntimeColorTooltip);
    colorPickerRuntimeInfo?.addEventListener("focus", showRuntimeColorTooltip);
    colorPickerRuntimeInfo?.addEventListener("blur", hideRuntimeColorTooltip);
    customColorPicker.addEventListener("scroll", () => {
        if (colorPickerRuntimeTooltip?.classList.contains("visible")) {
            positionRuntimeColorTooltip();
        }
    });

    colorPickerHue?.addEventListener("input", () => {
        colorPickerState.hsv.h = Number(colorPickerHue.value) || 0;
        const [r, g, b] = hsvToRgb(
            colorPickerState.hsv.h,
            colorPickerState.hsv.s,
            colorPickerState.hsv.v,
        );
        syncPickerFromRgba([r, g, b, colorPickerState.rgba[3]]);
        emitPickerChange();
    });

    const onSv = (clientX, clientY) => {
        if (!colorPickerSv) return;
        const rect = colorPickerSv.getBoundingClientRect();
        const s = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
        const v = Math.min(1, Math.max(0, 1 - (clientY - rect.top) / rect.height));
        colorPickerState.hsv.s = s;
        colorPickerState.hsv.v = v;
        const [r, g, b] = hsvToRgb(
            colorPickerState.hsv.h,
            colorPickerState.hsv.s,
            colorPickerState.hsv.v,
        );
        syncPickerFromRgba([r, g, b, colorPickerState.rgba[3]]);
        emitPickerChange();
    };

    colorPickerSv?.addEventListener("pointerdown", e => {
        colorPickerState.draggingSv = true;
        colorPickerSv.setPointerCapture(e.pointerId);
        onSv(e.clientX, e.clientY);
    });
    colorPickerSv?.addEventListener("pointermove", e => {
        if (!colorPickerState.draggingSv) return;
        onSv(e.clientX, e.clientY);
    });
    colorPickerSv?.addEventListener("pointerup", () => {
        colorPickerState.draggingSv = false;
    });

    const onChannel = () => {
        const rgba = [
            Number(colorPickerR?.value),
            Number(colorPickerG?.value),
            Number(colorPickerB?.value),
            Number(colorPickerA?.value),
        ].map(clampByte);
        syncPickerFromRgba(rgba);
        emitPickerChange();
    };

    colorPickerR?.addEventListener("change", onChannel);
    colorPickerG?.addEventListener("change", onChannel);
    colorPickerB?.addEventListener("change", onChannel);
    colorPickerA?.addEventListener("change", onChannel);

    colorPickerHex?.addEventListener("change", () => {
        const rgba = parseRgbaHex(colorPickerHex.value);
        if (!rgba) return;
        syncPickerFromRgba(rgba);
        emitPickerChange();
    });
    // Apply as soon as the field holds a complete #RRGGBB or #RRGGBBAA (typed or
    // pasted), without rewriting the text being edited. Enter/blur still normalize it.
    colorPickerHex?.addEventListener("input", () => {
        const text = colorPickerHex.value.trim();
        if (!/^#?(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(text)) return;
        const rgba = parseRgbaHex(text);
        if (!rgba || rgbaEquals(rgba, colorPickerState.rgba)) return;
        syncPickerFromRgba(rgba, { skipHex: true });
        emitPickerChange();
    });

    colorPickerRuntimePaste?.addEventListener("click", async () => {
        let succeeded = false;
        try {
            const runtimeRgba = parseRgbaHex(await navigator.clipboard.readText());
            if (runtimeRgba) {
                syncPickerFromRgba(runtimeRgbaToCmdRgba(runtimeRgba));
                emitPickerChange();
                succeeded = true;
            }
        } catch {
            // Clipboard permission failures use the same brief visual feedback
            // as invalid clipboard contents.
        }

        colorPickerRuntimePaste.classList.add(succeeded ? "paste-succeeded" : "paste-failed");
        setTimeout(() => {
            colorPickerRuntimePaste.classList.remove("paste-succeeded", "paste-failed");
        }, 800);
    });

    colorPickerOriginalRestore?.addEventListener("click", () => {
        syncPickerFromRgba(colorPickerState.originalRgba);
        emitPickerChange();
    });

    document.addEventListener("pointerdown", e => {
        if (!colorPickerState.open) return;
        if (customColorPicker.contains(e.target)) return;
        // Let a left-click on the opening swatch reach its click handler so it
        // toggles the picker. Right-clicking that swatch dismisses immediately.
        if (e.button === 0 && colorPickerState.anchor?.contains?.(e.target)) return;
        // Shift/Ctrl presses and drags on the 3D preview move its camera and keep the picker open.
        dismissUnlessPreviewCamera(e, closeCustomColorPicker);
    });

    document.addEventListener("contextmenu", e => {
        if (!colorPickerState.open || customColorPicker.contains(e.target)) return;
        // Right drag pans the 3D preview (and Ctrl+click is a right click on a Mac).
        if (isPreviewCanvas(e.target)) return;
        closeCustomColorPicker();
    });

    document.addEventListener("keydown", e => {
        if (!colorPickerState.open || e.key !== "Escape") return;
        e.preventDefault();
        closeCustomColorPicker();
    });

    window.addEventListener("resize", () => {
        if (colorPickerState.open) positionColorPicker(colorPickerState.anchor);
        if (colorPickerRuntimeTooltip?.classList.contains("visible")) {
            positionRuntimeColorTooltip();
        }
    });
}


// ============================================================
// @anchor reference-viewer
// REFERENCE VIEWER
// ============================================================

async function loadReferenceImages() {
    state.referenceLoading = true;
    const generated = buildSf6ReferenceImages(state.cmdEntries);
    state.referenceImages = await validateReferenceImages(generated);
    const modReferencePath = state.importedMod?.referenceImagePath;
    if (modReferencePath && state.screenshotObjectUrl) {
        state.referenceImages.unshift({
            src: state.screenshotObjectUrl,
            label: `Mod image: ${zipEntryBaseName(modReferencePath)}`,
            type: "custom",
        });
    }
    state.referenceImageIndex = 0;
    state.referenceLoading = false;
    renderReferenceViewer();
}

function applyReferenceViewerSize() {
    const width = state.referenceWidth;
    const target = referenceViewerShell || referenceViewerImageWrap || referenceViewer;
    if (!target) return;

    if (Number.isFinite(width) && width > 0) {
        target.style.width = `${width}px`;
    } else {
        target.style.width = "";
    }
}

function renderReferenceViewer() {
    const images = state.referenceImages;
    if (!referenceViewer) return;

    if (!images.length) {
        referenceViewer.classList.add("hidden");
        referenceViewerRestore?.classList.add("hidden");
        return;
    }

    if (state.referenceMinimized) {
        referenceViewer.classList.add("hidden");
        referenceViewerRestore?.classList.remove("hidden");
        return;
    }

    referenceViewer.classList.remove("hidden");
    referenceViewerRestore?.classList.add("hidden");
    applyReferenceViewerSize();

    const image = images[state.referenceImageIndex] ?? images[0];
    if (referenceViewerImage) {
        referenceViewerImage.src = image.src;
        referenceViewerImage.alt = image.label;
    }
    if (referenceViewerLabel) referenceViewerLabel.textContent = image.label;
    if (referenceViewerCredit) referenceViewerCredit.hidden = image.type !== "official";
    if (referenceViewerCount) {
        referenceViewerCount.textContent =
            `${state.referenceImageIndex + 1}/${images.length}`;
    }

    // Always keep arrows present + clickable (wrap-around). Hover CSS controls visibility.
    referenceViewerPrev?.classList.remove("hidden");
    referenceViewerNext?.classList.remove("hidden");
    if (referenceViewerPrev) referenceViewerPrev.disabled = false;
    if (referenceViewerNext) referenceViewerNext.disabled = false;
}

function closeReferenceUrlForm() {
    referenceViewerUrlForm?.classList.add("hidden");
    referenceViewerAddUrl?.setAttribute("aria-expanded", "false");
    if (referenceViewerUrlStatus) {
        referenceViewerUrlStatus.textContent = "";
        referenceViewerUrlStatus.classList.remove("bad");
    }
}

function remoteReferenceLabel(url) {
    const filename = decodeURIComponent(url.pathname.split("/").pop() || "image");
    return `Linked image: ${filename}`;
}

function loadRemoteReferenceImage(value) {
    let url;
    try {
        url = new URL(String(value ?? "").trim());
        if (url.protocol !== "https:" || url.username || url.password) throw new Error();
    } catch {
        return Promise.reject(new Error("Enter a direct HTTPS image URL."));
    }

    return new Promise((resolve, reject) => {
        const probe = new Image();
        probe.referrerPolicy = "no-referrer";
        probe.onload = () => resolve(url);
        probe.onerror = () => reject(new Error("That URL did not load as an image."));
        probe.src = url.href;
    });
}

function bindReferenceViewerResize() {
    if (!referenceViewerResize) return;

    let dragging = false;
    let startX = 0;
    let startWidth = 0;

    const onMove = (event) => {
        if (!dragging) return;
        const delta = event.clientX - startX;
        // Handle is on the bottom-left; drag left grows, drag right shrinks.
        const next = Math.max(180, Math.min(640, startWidth - delta));
        state.referenceWidth = next;
        applyReferenceViewerSize();
    };

    const onUp = () => {
        if (!dragging) return;
        dragging = false;
        document.body.classList.remove("is-resizing-reference");
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        saveUiState({ referenceWidth: state.referenceWidth });
    };

    referenceViewerResize.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        const shell = referenceViewerShell || referenceViewerImageWrap;
        if (!shell) return;
        dragging = true;
        startX = event.clientX;
        startWidth = shell.getBoundingClientRect().width;
        document.body.classList.add("is-resizing-reference");
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
    });
}


// ============================================================
// @anchor ui-file-inspector
// UI: FILE SUMMARY / INSPECTOR
// ============================================================

function renderFileSummary() {
    if (!fileSummary) return;

    const hasAccepted = state.cmdEntries.length > 0;
    const hasRejected = state.rejectedFiles.length > 0;

    if (!hasAccepted && !hasRejected) {
        fileSummary.classList.add("hidden");
        return;
    }

    fileSummary.classList.remove("hidden");

    if (detectedCharacter) {
        if (hasAccepted) {
            detectedCharacter.textContent =
                `${state.detectedCharacterName} · Outfit ${state.detectedCostume}`
                + ` (${state.detectedEsfId})`;
        } else {
            detectedCharacter.textContent = "No valid CMD set loaded.";
        }
    }

    if (!fileList) return;
    fileList.innerHTML = "";
    if (unloadAllCmdsBtn) unloadAllCmdsBtn.disabled = state.cmdEntries.length === 0;

    state.cmdEntries.forEach((cmd, index) => {
        const row = document.createElement("div");
        row.className = "file-list-item";
        row.innerHTML =
            `<strong>${cmdDisplayName(cmd)}</strong>`
            + `<span>${cmd.file.name} · ${formatBytes(cmd.file.size)}</span>`
            + `<span>${cmd.colorClusters.length} materials</span>`;
        const unload = document.createElement("button");
        unload.type = "button";
        unload.className = "secondary-button file-unload-button";
        unload.dataset.unloadCmd = String(index);
        unload.textContent = "Unload";
        row.appendChild(unload);
        fileList.appendChild(row);
    });

    for (const rejected of state.rejectedFiles) {
        const row = document.createElement("div");
        row.className = "file-list-item rejected";
        row.innerHTML =
            `<strong>${rejected.file.name}</strong>`
            + `<span>${rejected.reason}</span>`;
        fileList.appendChild(row);
    }
}

function snapshotFilesForLoadedCmds(snapshot) {
    const byIdentity = new Map(state.cmdEntries.map(cmd => [cmdIdentityKey(cmd.metadata), cmd]));
    const matched = new Map();
    for (const file of snapshot.files) {
        if (state.materialDefaultBuffers.has(file.livePath)) {
            matched.set(`material:${file.livePath}`, { ...file, materialPath: file.livePath });
            continue;
        }
        const metadata = parseCmdFilename(zipEntryBaseName(file.livePath));
        const identity = cmdIdentityKey(metadata);
        const cmd = metadata ? byIdentity.get(identity) : null;
        if (cmd && !matched.has(identity)) matched.set(identity, { ...file, cmd });
    }
    return [...matched.values()];
}

function renderColorBackupPanel() {
    if (!colorBackupPanel || !colorBackupList) return;
    const snapshots = state.importedMod?.colorBackupManifest?.snapshots || [];
    const usable = snapshots
        .map(snapshot => ({ snapshot, targets: snapshotFilesForLoadedCmds(snapshot) }))
        .filter(item => item.targets.length > 0)
        .sort((a, b) => {
            if (a.snapshot.kind !== b.snapshot.kind) return a.snapshot.kind === "history" ? -1 : 1;
            return String(b.snapshot.createdAt).localeCompare(String(a.snapshot.createdAt));
        });

    colorBackupPanel.classList.toggle("hidden", usable.length === 0);
    colorBackupList.innerHTML = "";
    hideStatus(colorBackupStatus);
    if (colorBackupCount) colorBackupCount.textContent = `${usable.length} backup${usable.length === 1 ? "" : "s"}`;

    for (const { snapshot, targets } of usable) {
        const row = document.createElement("div");
        row.className = "color-backup-item";
        const copy = document.createElement("div");
        copy.className = "color-backup-copy";
        const title = document.createElement("strong");
        title.textContent = colorBackupDateLabel(snapshot);
        const description = document.createElement("span");
        description.textContent = snapshot.kind === "original"
            ? `First color set preserved by Color Sync · ${targets.length} color file${targets.length === 1 ? "" : "s"}`
            : `Colors immediately before this export · ${targets.length} CMD or material file${targets.length === 1 ? "" : "s"} backed up`;
        copy.append(title, description);

        const changelogPath = safeArchiveRelativePath(snapshot.changelogPath);
        const changelogBytes = changelogPath
            ? state.importedMod.entries[changelogPath]
            : null;
        if (changelogBytes) {
            const details = document.createElement("details");
            details.className = "color-backup-changes";
            const summary = document.createElement("summary");
            summary.textContent = "View changes made after this backup";
            const pre = document.createElement("pre");
            pre.textContent = new TextDecoder().decode(changelogBytes);
            details.append(summary, pre);
            copy.append(details);
        }

        const button = document.createElement("button");
        button.type = "button";
        button.className = "secondary-button color-backup-restore";
        button.dataset.restoreColorBackup = snapshot.id;
        button.textContent = "Restore";
        row.append(copy, button);
        colorBackupList.appendChild(row);
    }
}

function customMaterialTemplateNames(material) {
    const requiredIndex = Math.max(...material.customizeColorIndexes, -1);
    const customCmdEntries = state.cmdEntries.filter(cmd => !preservesDefaultCmdStructure(cmd));
    const firstCmd = customCmdEntries[0];
    if (!firstCmd) return [];
    const names = [];
    const seen = new Set();
    const discoveredNames = new Set([
        ...state.customMaterialMappings.map(mapping => mapping.name),
        ...state.customMdfMaterials
            .filter(candidate => !state.cmdEntries.every(cmd => (
                cmd.colorClusters.some(cluster => cluster.name === candidate.name)
            )))
            .map(candidate => candidate.name),
    ]);
    for (const cluster of firstCmd.colorClusters) {
        if (
            !cluster.name
            || cluster.name === material.name
            || discoveredNames.has(cluster.name)
            || seen.has(cluster.name)
            || cluster.colors.length <= requiredIndex
        ) continue;
        const availableEverywhere = customCmdEntries.every(cmd => (
            cmd.colorClusters.some(candidate => (
                candidate.name === cluster.name
                && candidate.colors.length > requiredIndex
            ))
        ));
        if (!availableEverywhere) continue;
        seen.add(cluster.name);
        names.push(cluster.name);
    }
    return names;
}

function orderAutoInsertedMaterials(clusters, mappings = state.customMaterialMappings) {
    if (!Array.isArray(clusters) || !mappings.length) return clusters;
    const order = new Map(mappings.flatMap((mapping, index) => (
        mapping.templateName !== mapping.name
            ? [[mapping.name.toLowerCase(), index]]
            : []
    )));
    if (!order.size) return clusters;
    const inserted = [];
    const regular = [];
    for (const cluster of clusters) {
        if (order.has(String(cluster.name || "").toLowerCase())) inserted.push(cluster);
        else regular.push(cluster);
    }
    if (!inserted.length) return clusters;
    inserted.sort((left, right) => (
        order.get(left.name.toLowerCase()) - order.get(right.name.toLowerCase())
    ));
    return inserted.concat(regular);
}

function automaticCustomMaterialTemplateName(material) {
    const candidates = customMaterialTemplateNames(material);
    if (!candidates.length) return "";
    const requiredCount = Math.max(...material.customizeColorIndexes, -1) + 1;
    const targetParts = material.name.toLowerCase().split("_");
    const targetFamily = targetParts.slice(0, 2).join("_");
    const targetAlpha = targetParts.includes("alpha");
    const commonPrefixLength = name => {
        const left = material.name.toLowerCase();
        const right = name.toLowerCase();
        let length = 0;
        while (length < left.length && length < right.length && left[length] === right[length]) length += 1;
        return length;
    };
    const score = name => {
        const parts = name.toLowerCase().split("_");
        const familyMatch = parts.slice(0, 2).join("_") === targetFamily ? 1 : 0;
        const alphaMatch = parts.includes("alpha") === targetAlpha ? 1 : 0;
        const extraSlots = state.cmdEntries.reduce((total, cmd) => {
            const cluster = cmd.colorClusters.find(candidate => candidate.name === name);
            return total + Math.max(0, (cluster?.colors.length ?? requiredCount) - requiredCount);
        }, 0);
        return { familyMatch, alphaMatch, extraSlots, prefix: commonPrefixLength(name) };
    };
    return candidates.slice().sort((left, right) => {
        const a = score(left);
        const b = score(right);
        return b.familyMatch - a.familyMatch
            || b.alphaMatch - a.alphaMatch
            || a.extraSlots - b.extraSlots
            || b.prefix - a.prefix
            || left.localeCompare(right);
    })[0];
}

function customMaterialPaletteSlots(mapping, cmd) {
    return mapping?.paletteSlots?.[String(cmd?.metadata?.paletteNumber)] || null;
}

function customMaterialMdfDefaultSlots(mapping) {
    const material = state.customMdfMaterials.find(candidate => candidate.name === mapping?.name);
    const variant = material?.defaultVariants?.[0];
    if (!variant?.customizeColors?.length) return null;
    const byIndex = new Map(variant.customizeColors.map(color => [color.index, color]));
    const colorCount = Math.max(...mapping.customizeColorIndexes, -1) + 1;
    return Array.from({ length: colorCount }, (_, index) => {
        const fallback = byIndex.get(index);
        return fallback ? { rgba: fallback.cmdRgba.slice(), enabled: false } : null;
    });
}

function customMaterialInitialSlots(mapping, cmd) {
    return customMaterialPaletteSlots(mapping, cmd) || customMaterialMdfDefaultSlots(mapping);
}

function initializeCustomMaterialSlots(buffer, mapping, cmd) {
    return initializeCustomMaterialSlotsFrom(buffer, mapping, cmd, 0);
}

function initializeCustomMaterialSlotsFrom(buffer, mapping, cmd, startIndex) {
    const sourceSlots = customMaterialInitialSlots(mapping, cmd);
    if (!sourceSlots?.length) return buffer;
    const current = inspectCmdBuffer(buffer);
    const cluster = current.colorClusters.find(candidate => candidate.name === mapping.name);
    if (!cluster || cluster.colors.length < sourceSlots.length) {
        throw new Error(`${cmdDisplayName(cmd)} could not initialize ${mapping.name} from its source colors.`);
    }
    sourceSlots.forEach((source, index) => {
        if (!source || index < startIndex) return;
        const target = cluster.colors[index];
        writeRgbaAtOffset(buffer, target.color.absoluteOffset, source.rgba);
        if (Number.isInteger(target.enable?.absoluteOffset)) {
            writeEnableAtOffset(buffer, target.enable.absoluteOffset, target.enable.byteLength, source.enabled);
        }
    });
    return buffer;
}

function hasPendingColorEdits(cmd) {
    const baseline = cmd.semanticBaselineBuffer ?? cmd.originalBuffer;
    return diffBuffers(baseline, cmd.workingBuffer).length > 0;
}

function isStandardDefaultPalette(cmd) {
    return cmd?.metadata?.variant === "standard" && cmd.metadata.paletteNumber === 1;
}

function preservesDefaultCmdStructure(cmd) {
    return isStandardDefaultPalette(cmd) && state.materialDefaultTargets.length > 0;
}

function applyCustomMappingsToCmdEntry(cmd, mappings = state.customMaterialMappings) {
    // A supplied mod MDF keeps Color 1 on its material defaults. Ordinary
    // palettes can still prepare the slots declared by bundled stock MDF data.
    if (preservesDefaultCmdStructure(cmd)) return cmd;
    if (!mappings.length) return cmd;
    const startingBuffer = cmd.workingBuffer;
    let buffer = startingBuffer;
    let changed = false;
    for (const mapping of mappings) {
        const current = inspectCmdBuffer(buffer);
        const sourceSlots = customMaterialInitialSlots(mapping, cmd);
        const colorCount = sourceSlots?.length || Math.max(...mapping.customizeColorIndexes, -1) + 1;
        const existing = current.colorClusters.find(cluster => cluster.name === mapping.name);
        if (existing?.colors.length >= colorCount) continue;
        if (existing) {
            const previousCount = existing.colors.length;
            buffer = extendMaterialClusterColorSlots({
                buffer,
                ...current,
                typeRegistry,
                clusterInstanceId: existing.instanceId,
                colorCount,
            });
            buffer = initializeCustomMaterialSlotsFrom(buffer, mapping, cmd, previousCount);
            changed = true;
            continue;
        }
        const template = current.colorClusters.find(cluster => (
            cluster.name === mapping.templateName
            && cluster.colors.length >= colorCount
        ));
        // A mapping to itself only adds slots. Without the material there is nothing to extend, and
        // the part repair lists it afterwards.
        if (!template && mapping.templateName === mapping.name) continue;
        if (!template) {
            throw new Error(`${cmdDisplayName(cmd)} does not contain a compatible ${mapping.templateName} template.`);
        }
        buffer = addCustomMaterialCluster({
            buffer,
            ...current,
            typeRegistry,
            templateClusterInstanceId: template.instanceId,
            materialName: mapping.name,
            colorCount,
        });
        buffer = initializeCustomMaterialSlots(buffer, mapping, cmd);
        changed = true;
    }
    if (!changed) {
        cmd.colorClusters = orderAutoInsertedMaterials(cmd.colorClusters, mappings);
        return cmd;
    }
    const parsed = inspectCmdBuffer(buffer);
    cmd.preCustomMaterialBuffer = startingBuffer.slice(0);
    cmd.workingBuffer = buffer;
    cmd.semanticBaselineBuffer = buffer.slice(0);
    cmd.usrInspection = parsed.usrInspection;
    cmd.rszInspection = parsed.rszInspection;
    cmd.instanceParse = parsed.instanceParse;
    cmd.colorClusters = orderAutoInsertedMaterials(parsed.colorClusters, mappings);
    cmd.summary = parsed.summary;
    return cmd;
}

async function addDiscoveredCustomMaterial(materialName, templateName, sourceMapping = {}) {
    const material = state.customMdfMaterials.find(candidate => candidate.name === materialName);
    if (!material) throw new Error("Custom MDF material is no longer available.");
    if (!templateName) throw new Error("No compatible CMD color-slot structure was found.");
    if (state.cmdEntries.some(hasPendingColorEdits)) {
        throw new Error("Add custom materials before editing colors. Reload the mod ZIP to change the material structure after color edits.");
    }

    const nextMapping = {
        name: material.name,
        templateName,
        customizeColorIndexes: material.customizeColorIndexes.slice(),
        ...sourceMapping,
    };
    const rebuiltEntries = [];
    for (const cmd of state.cmdEntries) {
        if (preservesDefaultCmdStructure(cmd)) continue;
        const current = inspectCmdBuffer(cmd.workingBuffer);
        const sourceSlots = customMaterialInitialSlots(nextMapping, cmd);
        const colorCount = sourceSlots?.length || Math.max(...material.customizeColorIndexes, -1) + 1;
        const existing = current.colorClusters.find(cluster => cluster.name === material.name);
        if (existing?.colors.length >= colorCount) {
            rebuiltEntries.push({ cmd, buffer: cmd.workingBuffer, parsed: current });
            continue;
        }
        if (existing) {
            const buffer = extendMaterialClusterColorSlots({
                buffer: cmd.workingBuffer,
                ...current,
                typeRegistry,
                clusterInstanceId: existing.instanceId,
                colorCount,
            });
            initializeCustomMaterialSlotsFrom(buffer, nextMapping, cmd, existing.colors.length);
            const parsed = inspectCmdBuffer(buffer);
            rebuiltEntries.push({ cmd, buffer, parsed });
            continue;
        }
        const template = current.colorClusters.find(cluster => (
            cluster.name === templateName
            && cluster.colors.length >= colorCount
        ));
        if (!template) {
            throw new Error(`${cmdDisplayName(cmd)} does not contain a compatible ${templateName} template.`);
        }
        const buffer = addCustomMaterialCluster({
            buffer: cmd.workingBuffer,
            ...current,
            typeRegistry,
            templateClusterInstanceId: template.instanceId,
            materialName: material.name,
            colorCount,
        });
        initializeCustomMaterialSlots(buffer, nextMapping, cmd);
        const parsed = inspectCmdBuffer(buffer);
        rebuiltEntries.push({ cmd, buffer, parsed });
    }

    const nextMappings = state.customMaterialMappings.concat(nextMapping);
    for (const { cmd, buffer, parsed } of rebuiltEntries) {
        if (!cmd.preCustomMaterialBuffer) {
            cmd.preCustomMaterialBuffer = cmd.workingBuffer.slice(0);
        }
        if (buffer !== cmd.workingBuffer) cmd.unrepairedBuffer = null;
        cmd.workingBuffer = buffer;
        cmd.semanticBaselineBuffer = buffer.slice(0);
        cmd.usrInspection = parsed.usrInspection;
        cmd.rszInspection = parsed.rszInspection;
        cmd.instanceParse = parsed.instanceParse;
        cmd.colorClusters = orderAutoInsertedMaterials(parsed.colorClusters, nextMappings);
        cmd.summary = parsed.summary;
    }
    state.customMaterialMappings = nextMappings;
    state.colorClusters = state.cmdEntries[state.activeCmdIndex]?.colorClusters ?? [];
    state.surpriseSnapshots.clear();
    resetSyncSelections();
    renderColorClusters(state.colorClusters);
    renderSyncPanels();
    renderCurrentChanges();
    updateExportButtons();
}

async function restoreColorBackup(snapshotId) {
    const snapshot = state.importedMod?.colorBackupManifest?.snapshots?.find(item => item.id === snapshotId);
    if (!snapshot) throw new Error("That color backup is no longer available.");
    const targets = snapshotFilesForLoadedCmds(snapshot);
    if (!targets.length) throw new Error("This backup has no files matching the loaded colors.");

    const label = colorBackupDateLabel(snapshot);
    const accepted = window.confirm(
        `Restore “${label}” across ${targets.length} color file${targets.length === 1 ? "" : "s"}?\n\n`
        + "This replaces current color changes in those files.",
    );
    if (!accepted) return false;
    if (typeRegistry === null) typeRegistry = await loadSf6TypeRegistry();
    const restoreMappings = state.customMaterialMappings.length
        ? state.customMaterialMappings
        : (state.importedMod?.colorBackupManifest?.customMaterials || []);

    const parsedTargets = await Promise.all(targets.map(async target => {
        const backupPath = safeArchiveRelativePath(target.backupPath);
        const bytes = state.importedMod.entries[backupPath];
        if (!bytes) throw new Error(`Backup file is missing: ${target.backupPath}`);
        if (target.materialPath) {
            const materialBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
            const parsed = parseMdfMaterialNames(materialBuffer, zipEntryBaseName(target.materialPath));
            const current = state.materialDefaultTargets.filter(material => material.sourcePath === target.materialPath);
            if (current.some(material => !parsed.some(restored => restored.name === material.name
                && restored.materialIndex === material.materialIndex
                && JSON.stringify(restored.customizeColorIndexes) === JSON.stringify(material.customizeColorIndexes)))) {
                throw new Error(`Backup material structure differs: ${target.materialPath}`);
            }
            return { target, materialBuffer };
        }
        const restored = applyCustomMappingsToCmdEntry(await parseCmdEntry({
            file: new File([bytes], target.cmd.file.name, { type: "application/octet-stream" }),
            metadata: target.cmd.metadata,
        }), restoreMappings);
        repairCmdMaterialParts(restored);
        for (const cluster of target.cmd.colorClusters) for (const slot of cmdColorSlots(cluster)) {
            const restoredCluster = restored.colorClusters.find(candidate => candidate.instanceId === cluster.instanceId && candidate.name === cluster.name);
            const restoredSlot = restoredCluster?.colors.find(candidate => candidate.index === slot.index);
            if (slot.surfaceDefaultLocked && restoredSlot) {
                for (const key of SURFACE_KEYS) {
                    const before = readSurfaceField(cmdSemanticBaseline(target.cmd), slot.surface?.[key]);
                    const after = readSurfaceField(restored.workingBuffer, restoredSlot.surface?.[key]);
                    if (before && after && !before.enabled && after.enabled) {
                        throw new Error(`This backup turns on a ${surfaceLabel(key)} setting that Color 1 keeps in the mod's material file. Restore a backup made with the current tool.`);
                    }
                }
            }
            if (!slot.materialDefaultTargets?.length && !slot.materialEditBlockedReason) continue;
            if (!restoredSlot) throw new Error("This older backup changes a guarded material's structure. Restore a backup made with the current tool.");
            const restoredParts = restored.instanceParse.parsedInstances.filter(instance => (
                instance.typeName === "app.CostumeMaterialData.MaterialData"
                && instance.fields?.Clusters?.values?.some(reference => reference.instanceId === restoredCluster.instanceId)
            )).map(instance => instance.fields?.Type?.value).sort();
            if (JSON.stringify(restoredParts) !== JSON.stringify((cluster.materialPartTypes || []).slice().sort())) {
                throw new Error("This older backup moves a guarded material to another costume part. Restore a backup made with the current tool.");
            }
            const baseline = target.cmd.semanticBaselineBuffer ?? target.cmd.originalBuffer;
            if (!rgbaEquals(rgbaAtOffset(baseline, slot.color.absoluteOffset), rgbaAtOffset(restored.workingBuffer, restoredSlot.color.absoluteOffset))
                || enabledAtOffset(baseline, slot.enable?.absoluteOffset, slot.enable?.byteLength) !== restoredSlot.enabled) {
                throw new Error("This older backup enables an unsupported material slot. Restore a backup made with the current tool, or edit the shared material default directly.");
            }
        }
        return { target, restored };
    }));

    for (const { target, restored, materialBuffer } of parsedTargets) {
        if (target.materialPath) {
            state.materialDefaultBuffers.get(target.materialPath).workingBuffer = materialBuffer;
            continue;
        }
        target.cmd.workingBuffer = restored.workingBuffer;
        target.cmd.usrInspection = restored.usrInspection;
        target.cmd.rszInspection = restored.rszInspection;
        target.cmd.instanceParse = restored.instanceParse;
        target.cmd.colorClusters = restored.colorClusters;
        target.cmd.summary = restored.summary;
        // The baseline needs the same structure as the restored file, whichever of them was saved
        // before its materials were put in the right part.
        const originalStructure = applyCustomMappingsToCmdEntry({
            file: target.cmd.file,
            metadata: target.cmd.metadata,
            originalBuffer: target.cmd.originalBuffer,
            workingBuffer: target.cmd.originalBuffer.slice(0),
            ...inspectCmdBuffer(target.cmd.originalBuffer),
        }, restoreMappings);
        repairCmdMaterialParts(originalStructure);
        for (const key of ["semanticBaselineBuffer", "unrepairedBuffer", "partRepairClusterIds", "partRepairMovedIds"]) {
            if (originalStructure[key]) target.cmd[key] = originalStructure[key];
            else delete target.cmd[key];
        }
        if (restored.preCustomMaterialBuffer) {
            target.cmd.preCustomMaterialBuffer = restored.preCustomMaterialBuffer;
        } else {
            delete target.cmd.preCustomMaterialBuffer;
        }
    }

    refreshMaterialDefaultTargets();
    attachMdfFallbackColorsToCmdEntries();

    state.colorClusters = state.cmdEntries[state.activeCmdIndex]?.colorClusters || [];
    state.inspectorDirty = false;
    resetSyncSelections();
    await loadReferenceImages();
    renderColorClusters(state.colorClusters);
    renderActiveCmdControls();
    renderSyncPanels();
    renderCurrentChanges();
    updateExportButtons();
    showStatus(colorBackupStatus, "good", `Restored “${label}” for ${targets.length} color file${targets.length === 1 ? "" : "s"}. Review Current Changes, then build a new ZIP to keep it.`);
    return true;
}

async function unloadCmd(index) {
    const cmd = state.cmdEntries[index];
    if (!cmd) return;

    closeSurpriseMenu();
    resetSurpriseTargeting();
    state.surpriseSnapshots.delete(cmd);
    state.cmdEntries.splice(index, 1);
    state.files.splice(index, 1);
    state.rejectedFiles = [];
    refreshColorLibraryPromptAfterUnload();

    if (state.cmdEntries.length === 0) {
        state.activeCmdIndex = 0;
        state.colorClusters = [];
        state.detectedEsfId = null;
        state.detectedCharacterName = null;
        state.detectedCostume = null;
        state.importedMod = null;
        if (includeColorBackupsInput) includeColorBackupsInput.checked = colorBackupsPreference;
        state.customMdfMaterials = [];
        state.expectedMaterialParts = expectedMaterialParts();
        state.hairHighlights = new Map();
        state.defaultFileColors = null;
        state.stockMaterialColors = null;
        state.customMaterialMappings = [];
        state.materialDefaultTargets = [];
        state.materialDefaultBuffers.clear();
        clearReferenceImages();
        clearScreenshot();
        if (zipFileNameInput) zipFileNameInput.value = "";
        updateZipFileNameField();
        colorPanel?.classList.add("hidden");
        colorReplacePanel?.classList.add("hidden");
        currentChangesPanel?.classList.add("hidden");
        outputPanel?.classList.add("hidden");
    } else {
        state.activeCmdIndex = Math.min(index, state.cmdEntries.length - 1);
        state.colorClusters = state.cmdEntries[state.activeCmdIndex].colorClusters;
        state.inspectorDirty = false;
        resetSyncSelections();
        await loadReferenceImages();
        renderColorClusters(state.colorClusters);
        renderSyncPanels();
    }

    renderFileSummary();
    renderColorBackupPanel();
    renderActiveCmdControls();
    renderCurrentChanges();
    updateExportButtons();
    showStatus(parserStatus, "good", `Unloaded ${cmdDisplayName(cmd)}.`);
}

async function unloadAllCmds() {
    if (state.cmdEntries.length === 0) return;
    while (state.cmdEntries.length) {
        await unloadCmd(0);
    }
}

async function refreshExportDestinationUi() {
    const [cmdFolder, zipFolder] = await Promise.all([
        exportFolderName("cmd"),
        exportFolderName("zip"),
    ]);
    if (cmdExportFolderName) cmdExportFolderName.textContent = cmdFolder || "Browser downloads";
    if (zipExportFolderName) zipExportFolderName.textContent = zipFolder || "Browser downloads";
    if (clearCmdExportFolderBtn) clearCmdExportFolderBtn.disabled = !cmdFolder;
    if (clearZipExportFolderBtn) clearZipExportFolderBtn.disabled = !zipFolder;
}

function updateInspectorDirtyUi() {
    const dirty = state.inspectorDirty;
    if (saveCmdInspectorBtn) saveCmdInspectorBtn.disabled = !dirty;
    if (discardCmdInspectorBtn) discardCmdInspectorBtn.disabled = !dirty;
    cmdInspectorDirtyIndicator?.classList.toggle("hidden", !dirty);
}

function loadActiveCmd(index) {
    const i = Number(index);
    if (!state.cmdEntries[i]) return;

    state.activeCmdIndex = i;
    const cmd = state.cmdEntries[i];
    state.colorClusters = cmd.colorClusters;
    state.inspectorDirty = false;
    updateInspectorDirtyUi();
    renderColorClusters(cmd.colorClusters);
    renderSyncPanels();
    renderActiveCmdControls();
}

function renderActiveCmdControls() {
    const multi = state.cmdEntries.length > 1;

    cmdInspectorControls?.classList.toggle("hidden", state.cmdEntries.length === 0);
    multiCmdInspectorNotice?.classList.toggle("hidden", !multi);
    inspectorToolbar?.classList.toggle("hidden", state.cmdEntries.length === 0);

    renderActiveCmdDropdown(activeCmdSelect);
    updateDxReferenceWarning();
    updateFreecamButtons();
}

function updateDxReferenceWarning() {
    // EX/DX palettes are ordinary editable palettes, so there is no warning.
    if (!dxReferenceWarning) return;
    dxReferenceWarning.classList.add("hidden");
    dxReferenceWarning.textContent = "";
}

function stepActiveCmd(delta) {
    const total = state.cmdEntries.length;
    if (total < 2) return;
    loadActiveCmd((state.activeCmdIndex + delta + total) % total);
}

function createActiveCmdStepButton(direction, {
    label = "active color",
    onStep = stepActiveCmd,
} = {}) {
    const isPrevious = direction < 0;
    const button = document.createElement("button");
    button.type = "button";
    button.className = `active-cmd-step active-cmd-step-${isPrevious ? "previous" : "next"}`;
    button.setAttribute("aria-label", `${isPrevious ? "Previous" : "Next"} ${label}`);
    button.innerHTML = isPrevious
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 6.5 9 12l5.5 5.5"/></svg>'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 6.5 5.5 5.5-5.5 5.5"/></svg>';

    button.addEventListener("pointerdown", event => {
        if (!event.isPrimary || event.button !== 0 || button.disabled) return;
        event.preventDefault();
        event.stopPropagation();
        onStep(direction);
    });
    button.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        if (event.detail === 0 && !button.disabled) onStep(direction);
    });
    return button;
}

function ensureActiveCmdStepper(select, options = {}) {
    if (!select) return null;
    const existing = select.closest(".active-cmd-stepper");
    if (existing) return existing;

    const stepper = document.createElement("div");
    stepper.className = "active-cmd-stepper";
    const previous = createActiveCmdStepButton(-1, options);
    const next = createActiveCmdStepButton(1, options);
    select.before(stepper);
    stepper.append(previous, select, next);
    return stepper;
}

function renderActiveCmdDropdown(select) {
    if (!select) return;
    const stepper = ensureActiveCmdStepper(select);
    const trigger = select.querySelector(".custom-select-trigger");
    const dropdown = select.querySelector(".custom-select-dropdown");
    const text = trigger?.querySelector(".cs-text");
    if (!trigger || !dropdown) return;

    const activeCmd = state.cmdEntries[state.activeCmdIndex];
    if (text) text.textContent = activeCmd ? cmdDisplayName(activeCmd) : "No CMD files";
    trigger.disabled = !activeCmd;
    trigger.classList.remove("open");
    trigger.setAttribute("aria-expanded", "false");

    const total = state.cmdEntries.length;
    const previous = stepper?.querySelector(".active-cmd-step-previous");
    const next = stepper?.querySelector(".active-cmd-step-next");
    const canStep = total > 1;
    if (previous) {
        previous.disabled = !canStep;
        const previousIndex = (state.activeCmdIndex - 1 + total) % Math.max(total, 1);
        previous.title = canStep
            ? `Previous: ${cmdDisplayName(state.cmdEntries[previousIndex])}`
            : "Previous active color";
    }
    if (next) {
        next.disabled = !canStep;
        const nextIndex = (state.activeCmdIndex + 1) % Math.max(total, 1);
        next.title = canStep
            ? `Next: ${cmdDisplayName(state.cmdEntries[nextIndex])}`
            : "Next active color";
    }

    dropdown.innerHTML = "";
    state.cmdEntries.forEach((cmd, index) => {
        const option = document.createElement("button");
        option.type = "button";
        option.className = "custom-select-option";
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", String(index === state.activeCmdIndex));
        option.textContent = cmdDisplayName(cmd);
        if (index === state.activeCmdIndex) option.classList.add("selected");
        option.addEventListener("click", () => {
            dropdown.classList.add("hidden");
            trigger.classList.remove("open");
            trigger.setAttribute("aria-expanded", "false");
            if (index === state.activeCmdIndex) return;
            loadActiveCmd(index);
        });
        dropdown.appendChild(option);
    });

    trigger.onclick = event => {
        event.stopPropagation();
        const open = dropdown.classList.toggle("hidden") === false;
        trigger.classList.toggle("open", open);
        trigger.setAttribute("aria-expanded", String(open));
    };
    updateInspectorDirtyUi();
}

function surpriseRandomUnit() {
    if (globalThis.crypto?.getRandomValues) {
        const value = new Uint32Array(1);
        crypto.getRandomValues(value);
        return value[0] / 0x100000000;
    }
    return Math.random();
}

function surpriseRandomBetween(min, max) {
    return min + (max - min) * surpriseRandomUnit();
}

// Saturation and brightness ranges per style; warm and cool also limit the hue.
const SURPRISE_STYLE_RANGES = {
    random: { s: [0.3, 0.95], v: [0.16, 1] },
    light: { s: [0.12, 0.55], v: [0.78, 1] },
    dark: { s: [0.22, 0.9], v: [0.08, 0.34] },
    pastel: { s: [0.18, 0.48], v: [0.82, 1] },
    neon: { s: [0.82, 1], v: [0.78, 1] },
    // Wraps across red so warm spans reds, oranges and yellows.
    warm: { h: [345, 80], s: [0.48, 0.95], v: [0.48, 1] },
    cool: { h: [150, 135], s: [0.42, 0.92], v: [0.42, 1] },
};
// Hue offsets from one base hue, so a roll reads as a palette instead of unrelated colors.
const SURPRISE_HARMONIES = [
    [0, 28, -28],
    [0, 180, 24, 204],
    [0, 120, 240],
    [0, 150, 210],
    [0, 40, 180],
];

// One roll = one click of Surprise Me. Within a roll:
// - hues come from one color harmony (or the style's hue range),
// - a slot keeps roughly its place from dark to bright, so shading and trim still read,
// - slots that shared a color before share the new one.
function createSurpriseRoll(preset) {
    const range = SURPRISE_STYLE_RANGES[preset] ?? SURPRISE_STYLE_RANGES.random;
    const baseHue = surpriseRandomBetween(0, 360);
    const harmony = SURPRISE_HARMONIES[Math.floor(surpriseRandomUnit() * SURPRISE_HARMONIES.length)];
    const assigned = new Map();
    return current => {
        const key = `${current[0]},${current[1]},${current[2]}`;
        let rgb = assigned.get(key);
        if (!rgb) {
            const hue = range.h
                ? range.h[0] + surpriseRandomBetween(0, range.h[1])
                : baseHue + harmony[Math.floor(surpriseRandomUnit() * harmony.length)] + surpriseRandomBetween(-12, 12);
            const brightness = Math.max(current[0], current[1], current[2]) / 255;
            const place = 0.6 * brightness + 0.4 * surpriseRandomUnit();
            rgb = hsvToRgb(
                ((hue % 360) + 360) % 360,
                surpriseRandomBetween(range.s[0], range.s[1]),
                range.v[0] + (range.v[1] - range.v[0]) * place,
            );
            assigned.set(key, rgb);
        }
        return [rgb[0], rgb[1], rgb[2], current[3]];
    };
}

function mixSurpriseRgb(current, target, intensity) {
    const rgba = [
        Math.round(current[0] + (target[0] - current[0]) * intensity),
        Math.round(current[1] + (target[1] - current[1]) * intensity),
        Math.round(current[2] + (target[2] - current[2]) * intensity),
        current[3],
    ];
    if (
        intensity > 0
        && rgba[0] === current[0]
        && rgba[1] === current[1]
        && rgba[2] === current[2]
    ) {
        rgba[0] = rgba[0] < 250 ? rgba[0] + 1 : rgba[0] - 1;
    }
    return rgba;
}

function surpriseColorForSlot(color, roll) {
    const current = slotRgba(color) ?? [0, 0, 0, 255];
    const { intensity } = state.surpriseConfig;
    if (intensity <= 0) return current;
    return mixSurpriseRgb(current, roll(current), intensity);
}

function materialSlotKey(materialName, slotIndex) {
    return `${materialName}\u0000${slotIndex}`;
}

function findSurpriseCluster(cmd, materialName) {
    return cmd?.colorClusters?.find(cluster => cluster.name === materialName) ?? null;
}

function activeEditableSurpriseSlots(cluster) {
    return (cluster?.colors ?? []).filter(color => isSlotEnabled(color) && isSlotEditable(color));
}

function getSurpriseTargets(cluster, cmd = state.cmdEntries[state.activeCmdIndex]) {
    if (!cmd) return [];
    if (state.surpriseConfig.targetMode === "selected") {
        const seen = new Set();
        return state.surpriseConfig.targets.flatMap(target => {
            const targetCluster = findSurpriseCluster(cmd, target.materialName);
            const color = targetCluster?.colors?.find(slot => slot.index === target.slotIndex);
            const key = materialSlotKey(target.materialName, target.slotIndex);
            if (!color || !isSlotEnabled(color) || !isSlotEditable(color) || seen.has(key)) return [];
            seen.add(key);
            return [{ cluster: targetCluster, color }];
        });
    }
    const targetCluster = findSurpriseCluster(cmd, cluster?.name);
    return activeEditableSurpriseSlots(targetCluster).map(color => ({
        cluster: targetCluster,
        color,
    }));
}

function recomputeInspectorDirty() {
    state.inspectorDirty = hasMaterialDefaultEdits() || state.cmdEntries.some(cmd => (
        diffBuffers(cmd.semanticBaselineBuffer ?? cmd.originalBuffer, cmd.workingBuffer).length > 0
    ));
}

function removeSurpriseSnapshotSlot(cmd, offset) {
    const cmdSnapshots = state.surpriseSnapshots.get(cmd);
    if (!cmdSnapshots) return;
    for (const [materialName, snapshot] of cmdSnapshots) {
        snapshot.slots = snapshot.slots.filter(slot => slot.offset !== offset);
        if (!snapshot.slots.length) cmdSnapshots.delete(materialName);
    }
    if (!cmdSnapshots.size) state.surpriseSnapshots.delete(cmd);
}

function isSurpriseSnapshotSlotRestorable(cmd, slot) {
    return Boolean(
        cmd
        && slot?.lastSurpriseRgba
        && rgbaEquals(rgbaAtOffset(cmd.workingBuffer, slot.offset), slot.lastSurpriseRgba)
    );
}

function hasRestorableSurpriseSlots(cmd, snapshot) {
    return Boolean(snapshot?.slots?.some(slot => isSurpriseSnapshotSlotRestorable(cmd, slot)));
}

function updateSurpriseButtonStates() {
    const cmd = state.cmdEntries[state.activeCmdIndex];
    document.querySelectorAll(".cluster-surprise-button").forEach(button => {
        const cluster = findSurpriseCluster(cmd, button.dataset.clusterName);
        const hasTargets = state.surpriseConfig.targetMode === "selected"
            ? getSurpriseTargets(null, cmd).length > 0
            : activeEditableSurpriseSlots(cluster).length > 0;
        const enabled = state.surpriseConfig.intensity > 0 && hasTargets;
        button.disabled = !enabled;
        button.title = state.surpriseConfig.targetMode === "selected"
            ? "Randomize the selected active material slots"
            : "Randomize active colors in this material";
        button.setAttribute("aria-label", state.surpriseConfig.targetMode === "selected"
            ? "Surprise Me: randomize the selected active material slots"
            : `Surprise Me: randomize active colors in ${button.dataset.clusterName}`);
    });
}

// Material/slot tree shared by the Surprise Me menu and Duplicate Palette.
function renderMaterialSlotPicker(container, {
    cmd,
    selectedKeys,
    expandedMaterials,
    emptyMessage,
    isSlotSelectable = color => isSlotEnabled(color) && isSlotEditable(color),
    describeSlot = (color, selectable) => (selectable
        ? `${describeColorName(slotRgba(color))} · ${slotHex(color) ?? "#00000000"}`
        : "Inactive"),
    countLabel = (selected, total) => `${selected}/${total} active slots`,
    emptyCountLabel = "No active slots",
    onToggle,
    onExpandedChange,
}) {
    if (!container) return;
    const previousScrollTop = container.scrollTop;
    container.innerHTML = "";
    if (!cmd?.colorClusters?.length) {
        const empty = document.createElement("span");
        empty.className = "muted-inline";
        empty.textContent = emptyMessage;
        container.appendChild(empty);
        return;
    }

    for (const cluster of cmd.colorClusters) {
        const material = document.createElement("div");
        material.className = "slot-picker-material";
        const selectableSlots = (cluster.colors ?? []).filter(color => isSlotSelectable(color));
        const selectedCount = selectableSlots.filter(color => (
            selectedKeys.has(materialSlotKey(cluster.name, color.index))
        )).length;
        const expanded = expandedMaterials.has(cluster.name);

        const heading = document.createElement("div");
        heading.className = "slot-picker-material-header";

        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "slot-picker-material-toggle";
        toggle.setAttribute("aria-expanded", String(expanded));
        toggle.setAttribute("aria-label", `${expanded ? "Collapse" : "Expand"} ${cluster.name} slots`);
        toggle.textContent = expanded ? "▾" : "▸";
        toggle.addEventListener("click", event => {
            event.stopPropagation();
            if (expanded) expandedMaterials.delete(cluster.name);
            else expandedMaterials.add(cluster.name);
            onExpandedChange();
        });

        const materialLabel = document.createElement("label");
        materialLabel.className = "slot-picker-material-select";
        const materialCheck = document.createElement("input");
        materialCheck.type = "checkbox";
        materialCheck.checked = selectableSlots.length > 0 && selectedCount === selectableSlots.length;
        materialCheck.indeterminate = selectedCount > 0 && selectedCount < selectableSlots.length;
        materialCheck.disabled = selectableSlots.length === 0;
        materialCheck.setAttribute("aria-label", `Select all slots in ${cluster.name}`);
        materialCheck.addEventListener("change", () => {
            onToggle(
                selectableSlots.map(color => ({ materialName: cluster.name, slotIndex: color.index })),
                materialCheck.checked,
            );
        });

        const materialName = document.createElement("strong");
        materialName.className = "slot-picker-material-name";
        materialName.textContent = cluster.name;
        const materialCount = document.createElement("small");
        materialCount.textContent = selectableSlots.length
            ? countLabel(selectedCount, selectableSlots.length)
            : emptyCountLabel;
        materialLabel.append(materialCheck, materialName, materialCount);
        heading.append(toggle, materialLabel);
        material.appendChild(heading);

        if (!expanded) {
            container.appendChild(material);
            continue;
        }

        const slots = document.createElement("div");
        slots.className = "slot-picker-material-slots";

        for (const color of cluster.colors) {
            const selectable = isSlotSelectable(color);
            const label = document.createElement("label");
            label.className = "slot-picker-item";
            if (!selectable) label.classList.add("inactive-slot");
            label.addEventListener("click", event => event.stopPropagation());

            const check = document.createElement("input");
            check.type = "checkbox";
            check.checked = selectable && selectedKeys.has(materialSlotKey(cluster.name, color.index));
            check.disabled = !selectable;
            check.addEventListener("click", event => event.stopPropagation());
            check.addEventListener("change", () => {
                onToggle([{ materialName: cluster.name, slotIndex: color.index }], check.checked);
            });

            const swatch = document.createElement("span");
            swatch.className = "target-slot-swatch";
            swatch.style.background = slotHex(color) ?? "#00000000";

            const text = document.createElement("span");
            text.className = "slot-picker-item-text";
            const name = document.createElement("strong");
            name.textContent = color.runtimeName;
            const value = document.createElement("small");
            value.textContent = describeSlot(color, selectable);
            text.append(name, value);
            label.append(check, swatch, text);
            slots.appendChild(label);
        }
        material.appendChild(slots);
        container.appendChild(material);
    }
    container.scrollTop = previousScrollTop;
}

// Adds or removes material/slot entries in a selection list, keyed by material
// name and slot index so repeated toggles cannot duplicate an entry.
function toggleMaterialSlotSelection(selection, entries, checked) {
    const next = new Map(selection.map(target => [
        materialSlotKey(target.materialName, target.slotIndex),
        target,
    ]));
    for (const entry of entries) {
        const key = materialSlotKey(entry.materialName, entry.slotIndex);
        if (checked) next.set(key, { materialName: entry.materialName, slotIndex: entry.slotIndex });
        else next.delete(key);
    }
    return [...next.values()];
}

function renderSurpriseTargetList() {
    renderMaterialSlotPicker(surpriseTargetList, {
        cmd: state.cmdEntries[state.activeCmdIndex],
        selectedKeys: new Set(state.surpriseConfig.targets.map(target => (
            materialSlotKey(target.materialName, target.slotIndex)
        ))),
        expandedMaterials: surpriseMenuState.expandedMaterials,
        emptyMessage: "Load a CMD palette to choose target slots.",
        onToggle: (entries, checked) => {
            state.surpriseConfig.targets = toggleMaterialSlotSelection(
                state.surpriseConfig.targets,
                entries,
                checked,
            );
            renderSurpriseMenu();
        },
        onExpandedChange: () => {
            renderSurpriseTargetList();
            if (surpriseMenuState.open) positionSurpriseMenu(surpriseMenuState.anchor);
        },
    });
}

function renderSurpriseMenu() {
    if (!surpriseMenu) return;
    const selectedPreset = state.surpriseConfig.preset;
    if (surprisePresetGrid) {
        surprisePresetGrid.innerHTML = "";
        for (const option of SURPRISE_PRESETS) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "surprise-preset-button";
            const sample = document.createElement("span");
            sample.className = "surprise-preset-sample";
            sample.style.background = `linear-gradient(90deg, ${option.sample})`;
            const label = document.createElement("span");
            label.textContent = option.label;
            button.append(sample, label);
            button.dataset.preset = option.id;
            button.classList.toggle("is-selected", option.id === selectedPreset);
            button.setAttribute("aria-pressed", String(option.id === selectedPreset));
            button.addEventListener("click", event => {
                event.preventDefault();
                event.stopPropagation();
                state.surpriseConfig.preset = option.id;
                saveSurpriseConfig();
                renderSurpriseMenu();
            });
            surprisePresetGrid.appendChild(button);
        }
    }

    const intensityPercent = Math.round(state.surpriseConfig.intensity * 100);
    if (surpriseIntensity) surpriseIntensity.value = String(intensityPercent);
    if (surpriseIntensityValue) surpriseIntensityValue.textContent = `${intensityPercent}%`;
    surpriseIntensity?.style.setProperty("--fill", `${intensityPercent}%`);
    document.querySelectorAll("input[name='surprise-target-mode']").forEach(input => {
        input.checked = input.value === state.surpriseConfig.targetMode;
    });

    const surpriseTargets = getSurpriseTargets(surpriseMenuState.cluster);
    const count = surpriseTargets.length;
    const countLabel = `${count} slot${count === 1 ? "" : "s"}`;
    const chosenMode = state.surpriseConfig.targetMode === "selected";
    if (surpriseMenuSummary) {
        const materialCount = new Set(surpriseTargets.map(target => target.cluster.name)).size;
        surpriseMenuSummary.textContent = chosenMode
            ? `${countLabel} in ${materialCount} material${materialCount === 1 ? "" : "s"}`
            : `${countLabel} in ${surpriseMenuState.cluster?.name || "this material"}`;
    }
    if (surpriseTargetSummary) {
        surpriseTargetSummary.textContent = count ? `${countLabel} chosen` : "No slots chosen yet";
        surpriseTargetSummary.parentElement?.classList.toggle("hidden", !chosenMode);
    }
    if (surpriseApply) surpriseApply.disabled = count === 0 || state.surpriseConfig.intensity <= 0;
    if (surpriseEditTargets) {
        surpriseEditTargets.textContent = surpriseMenuState.targetPickerOpen
            ? "Hide slots"
            : "Choose slots";
    }
    if (!chosenMode) surpriseMenuState.targetPickerOpen = false;
    surpriseTargetPicker?.classList.toggle("hidden", !surpriseMenuState.targetPickerOpen);
    if (surpriseTargetListToggle) {
        const expanded = !surpriseMenuState.targetListCollapsed;
        surpriseTargetListToggle.setAttribute("aria-expanded", String(expanded));
        const icon = surpriseTargetListToggle.querySelector("span");
        if (icon) icon.textContent = expanded ? "▾" : "▸";
    }
    surpriseTargetList?.classList.toggle("hidden", surpriseMenuState.targetListCollapsed);
    if (surpriseMenuState.targetPickerOpen && !surpriseMenuState.targetListCollapsed) {
        renderSurpriseTargetList();
    }

    const activeCmd = state.cmdEntries[state.activeCmdIndex];
    const cmdSnapshots = state.surpriseSnapshots.get(activeCmd);
    const restorableMaterials = cmdSnapshots
        ? [...cmdSnapshots.entries()].filter(([, snapshot]) => hasRestorableSurpriseSlots(activeCmd, snapshot))
        : [];
    const currentMaterialSnapshot = cmdSnapshots?.get(surpriseMenuState.cluster?.name);
    const canResetCurrentMaterial = hasRestorableSurpriseSlots(activeCmd, currentMaterialSnapshot);
    const showResetMore = restorableMaterials.some(
        ([materialName]) => materialName !== surpriseMenuState.cluster?.name,
    );
    if (surpriseResetColors) {
        surpriseResetColors.disabled = !canResetCurrentMaterial;
        surpriseResetColors.title = canResetCurrentMaterial
            ? `Undo Surprise Me in ${surpriseMenuState.cluster?.name || "this material"}`
            : "Nothing to undo in this material";
    }
    surpriseResetGroup?.classList.toggle("has-more", showResetMore);
    surpriseResetMore?.classList.toggle("hidden", !showResetMore);
    if (!showResetMore) surpriseMenuState.resetMenuOpen = false;
    if (surpriseResetMore) surpriseResetMore.setAttribute("aria-expanded", String(surpriseMenuState.resetMenuOpen));
    surpriseResetMenu?.classList.toggle("hidden", !surpriseMenuState.resetMenuOpen);
    if (surpriseResetAll) surpriseResetAll.disabled = restorableMaterials.length === 0;
    updateSurpriseButtonStates();
}

function positionSurpriseMenu(anchor) {
    if (!surpriseMenu || !anchor) return;
    const rect = anchor.getBoundingClientRect();
    const pad = 10;
    const gap = 8;
    const width = surpriseMenu.offsetWidth || 390;
    const height = surpriseMenu.offsetHeight || 420;
    let left = rect.right - width;
    let top = rect.bottom + gap;
    if (top + height > window.innerHeight - pad) top = rect.top - height - gap;
    left = Math.min(window.innerWidth - width - pad, Math.max(pad, left));
    top = Math.min(window.innerHeight - height - pad, Math.max(pad, top));
    surpriseMenu.style.left = `${left}px`;
    surpriseMenu.style.top = `${top}px`;
}

function closeSurpriseMenu() {
    surpriseMenuState.anchor?.setAttribute("aria-expanded", "false");
    surpriseMenuState.open = false;
    surpriseMenuState.anchor = null;
    surpriseMenuState.cluster = null;
    surpriseMenuState.targetPickerOpen = false;
    surpriseMenuState.resetMenuOpen = false;
    surpriseMenu?.classList.add("hidden");
}

function openSurpriseMenu(anchor, cluster) {
    if (surpriseMenuState.open && surpriseMenuState.anchor === anchor) {
        closeSurpriseMenu();
        return;
    }
    closeCustomColorPicker();
    surpriseMenuState.open = true;
    surpriseMenuState.anchor = anchor;
    surpriseMenuState.cluster = cluster;
    surpriseMenuState.targetPickerOpen = state.surpriseConfig.targetMode === "selected";
    surpriseMenuState.resetMenuOpen = false;
    anchor.setAttribute("aria-expanded", "true");
    surpriseMenu?.classList.remove("hidden");
    renderSurpriseMenu();
    positionSurpriseMenu(anchor);
}

function captureSurpriseMenuView() {
    return {
        targetPickerOpen: surpriseMenuState.targetPickerOpen,
        targetListCollapsed: surpriseMenuState.targetListCollapsed,
        menuScrollTop: surpriseMenu?.scrollTop ?? 0,
        targetListScrollTop: surpriseTargetList?.scrollTop ?? 0,
    };
}

function reopenSurpriseMenuAfterRender(cmd, clusterName, view) {
    if (!clusterName) return;
    const updatedCluster = findSurpriseCluster(cmd, clusterName);
    const updatedAnchor = [...document.querySelectorAll(".cluster-surprise-settings")]
        .find(button => button.dataset.clusterName === clusterName);
    if (!updatedCluster || !updatedAnchor) return;
    openSurpriseMenu(updatedAnchor, updatedCluster);
    surpriseMenuState.targetPickerOpen = view?.targetPickerOpen ?? false;
    surpriseMenuState.targetListCollapsed = view?.targetListCollapsed ?? false;
    renderSurpriseMenu();
    positionSurpriseMenu(updatedAnchor);
    if (surpriseTargetList && !surpriseMenuState.targetListCollapsed) {
        surpriseTargetList.scrollTop = view?.targetListScrollTop ?? 0;
    }
    if (surpriseMenu) surpriseMenu.scrollTop = view?.menuScrollTop ?? 0;
}

function resetSurpriseColors({ keepMenuOpen = false } = {}) {
    const cmd = state.cmdEntries[state.activeCmdIndex];
    const cmdSnapshots = state.surpriseSnapshots.get(cmd);
    if (!cmd || !cmdSnapshots?.size) return 0;
    const reopenClusterName = keepMenuOpen ? surpriseMenuState.cluster?.name : null;
    const reopenView = keepMenuOpen ? captureSurpriseMenuView() : null;

    let restored = 0;
    for (const snapshot of cmdSnapshots.values()) {
        for (const slot of snapshot.slots) {
            // A later manual/sync edit supersedes Surprise Me. Reset must not
            // overwrite it; only restore colors still equal to our last result.
            if (!isSurpriseSnapshotSlotRestorable(cmd, slot)) continue;
            writeRgbaAtOffset(cmd.workingBuffer, slot.offset, slot.rgba);
            updateColorModelAtOffset(cmd, slot.offset, slot.rgba);
            restored += 1;
        }
    }
    state.surpriseSnapshots.delete(cmd);
    recomputeInspectorDirty();
    updateInspectorDirtyUi();
    closeSurpriseMenu();
    renderColorClusters(cmd.colorClusters);
    renderCurrentChanges();
    renderSyncPanels();
    updateExportButtons();
    reopenSurpriseMenuAfterRender(cmd, reopenClusterName, reopenView);
    return restored;
}

function surpriseMaterialColors(cluster, { keepMenuOpen = false } = {}) {
    const cmd = state.cmdEntries[state.activeCmdIndex];
    if (!cmd || !cluster) return 0;
    const targets = getSurpriseTargets(cluster, cmd);
    if (!targets.length) return 0;
    const reopenClusterName = keepMenuOpen ? cluster.name : null;
    const reopenView = keepMenuOpen ? captureSurpriseMenuView() : null;

    let cmdSnapshots = state.surpriseSnapshots.get(cmd);
    let changed = 0;
    const roll = createSurpriseRoll(state.surpriseConfig.preset);

    for (const { cluster: targetCluster, color } of targets) {
        const current = slotRgba(color);
        const rgba = surpriseColorForSlot(color, roll);
        if (!current || rgbaEquals(current, rgba)) continue;
        if (!cmdSnapshots) {
            cmdSnapshots = new Map();
            state.surpriseSnapshots.set(cmd, cmdSnapshots);
        }
        let snapshot = cmdSnapshots.get(targetCluster.name);
        if (!snapshot) {
            snapshot = { slots: [] };
            cmdSnapshots.set(targetCluster.name, snapshot);
        }
        let slotSnapshot = snapshot.slots.find(slot => slot.offset === color.color.absoluteOffset);
        if (!slotSnapshot) {
            slotSnapshot = {
                offset: color.color.absoluteOffset,
                rgba: current,
                lastSurpriseRgba: rgba,
            };
            snapshot.slots.push(slotSnapshot);
        } else {
            slotSnapshot.lastSurpriseRgba = rgba;
        }
        writeRgbaAtOffset(cmd.workingBuffer, color.color.absoluteOffset, rgba);
        updateColorModelAtOffset(cmd, color.color.absoluteOffset, rgba);
        changed += 1;
    }

    if (!changed) return 0;

    state.inspectorDirty = true;
    updateInspectorDirtyUi();
    closeSurpriseMenu();
    renderColorClusters(cmd.colorClusters);
    renderCurrentChanges();
    renderSyncPanels();
    updateExportButtons();
    reopenSurpriseMenuAfterRender(cmd, reopenClusterName, reopenView);
    return changed;
}

function discardSurpriseMaterialColors(cluster, { keepMenuOpen = false } = {}) {
    const cmd = state.cmdEntries[state.activeCmdIndex];
    const cmdSnapshots = state.surpriseSnapshots.get(cmd);
    const snapshot = cmdSnapshots?.get(cluster?.name);
    if (!cmd || !snapshot) return 0;
    const reopenClusterName = keepMenuOpen ? cluster.name : null;
    const reopenView = keepMenuOpen ? captureSurpriseMenuView() : null;

    let restored = 0;
    for (const slot of snapshot.slots) {
        if (!isSurpriseSnapshotSlotRestorable(cmd, slot)) continue;
        writeRgbaAtOffset(cmd.workingBuffer, slot.offset, slot.rgba);
        updateColorModelAtOffset(cmd, slot.offset, slot.rgba);
        restored += 1;
    }
    cmdSnapshots.delete(cluster.name);
    if (!cmdSnapshots.size) state.surpriseSnapshots.delete(cmd);

    recomputeInspectorDirty();
    updateInspectorDirtyUi();
    renderColorClusters(cmd.colorClusters);
    renderCurrentChanges();
    renderSyncPanels();
    updateExportButtons();
    reopenSurpriseMenuAfterRender(cmd, reopenClusterName, reopenView);
    return restored;
}

function resetSurpriseSettings() {
    state.surpriseConfig = {
        ...SURPRISE_DEFAULTS,
        targets: [],
    };
    surpriseMenuState.expandedMaterials.clear();
    surpriseMenuState.targetListCollapsed = false;
    surpriseMenuState.resetMenuOpen = false;
    saveSurpriseConfig();
    saveUiState({ surpriseTargetListCollapsed: false });
    surpriseMenuState.targetPickerOpen = false;
    renderSurpriseMenu();
}

function bindSurpriseMenuEvents() {
    surpriseMenuClose?.addEventListener("click", closeSurpriseMenu);
    surpriseApply?.addEventListener("click", () => {
        surpriseMaterialColors(surpriseMenuState.cluster, { keepMenuOpen: true });
    });
    surpriseEditTargets?.addEventListener("click", () => {
        surpriseMenuState.targetPickerOpen = !surpriseMenuState.targetPickerOpen;
        renderSurpriseMenu();
        if (surpriseMenuState.open) positionSurpriseMenu(surpriseMenuState.anchor);
    });
    surpriseTargetListToggle?.addEventListener("click", () => {
        surpriseMenuState.targetListCollapsed = !surpriseMenuState.targetListCollapsed;
        saveUiState({ surpriseTargetListCollapsed: surpriseMenuState.targetListCollapsed });
        renderSurpriseMenu();
        if (surpriseMenuState.open) positionSurpriseMenu(surpriseMenuState.anchor);
    });
    surpriseIntensity?.addEventListener("input", () => {
        state.surpriseConfig.intensity = Math.max(0, Math.min(1, Number(surpriseIntensity.value) / 100));
        saveSurpriseConfig();
        renderSurpriseMenu();
    });
    document.querySelectorAll("input[name='surprise-target-mode']").forEach(input => {
        input.addEventListener("change", () => {
            state.surpriseConfig.targetMode = input.value === "selected" ? "selected" : "material";
            saveSurpriseConfig();
            surpriseMenuState.targetPickerOpen = state.surpriseConfig.targetMode === "selected";
            renderSurpriseMenu();
            if (surpriseMenuState.open) positionSurpriseMenu(surpriseMenuState.anchor);
        });
    });
    surpriseTargetSelectAll?.addEventListener("click", () => {
        const cmd = state.cmdEntries[state.activeCmdIndex];
        state.surpriseConfig.targets = (cmd?.colorClusters ?? []).flatMap(cluster => (
            activeEditableSurpriseSlots(cluster).map(color => ({
                materialName: cluster.name,
                slotIndex: color.index,
            }))
        ));
        saveSurpriseConfig();
        renderSurpriseMenu();
        if (surpriseMenuState.open) positionSurpriseMenu(surpriseMenuState.anchor);
    });
    surpriseTargetSelectNone?.addEventListener("click", () => {
        state.surpriseConfig.targets = [];
        saveSurpriseConfig();
        renderSurpriseMenu();
        if (surpriseMenuState.open) positionSurpriseMenu(surpriseMenuState.anchor);
    });
    surpriseResetColors?.addEventListener("click", () => {
        const materialName = surpriseMenuState.cluster?.name;
        const restored = discardSurpriseMaterialColors(surpriseMenuState.cluster, { keepMenuOpen: true });
        if (restored) showStatus(parserStatus, "good", `Reset ${restored} randomized slot${restored === 1 ? "" : "s"} in ${materialName}.`);
    });
    surpriseResetMore?.addEventListener("click", event => {
        event.stopPropagation();
        surpriseMenuState.resetMenuOpen = !surpriseMenuState.resetMenuOpen;
        renderSurpriseMenu();
        if (surpriseMenuState.open) positionSurpriseMenu(surpriseMenuState.anchor);
    });
    surpriseResetAll?.addEventListener("click", () => {
        surpriseMenuState.resetMenuOpen = false;
        const restored = resetSurpriseColors({ keepMenuOpen: true });
        if (restored) showStatus(parserStatus, "good", `Reset all ${restored} randomized slot${restored === 1 ? "" : "s"} in the active CMD.`);
    });
    surpriseResetSettings?.addEventListener("click", resetSurpriseSettings);
    document.addEventListener("click", event => {
        if (surpriseMenuState.resetMenuOpen && !surpriseResetGroup?.contains(event.target)) {
            surpriseMenuState.resetMenuOpen = false;
            surpriseResetMore?.setAttribute("aria-expanded", "false");
            surpriseResetMenu?.classList.add("hidden");
        }
        if (!surpriseMenuState.open) return;
        if (surpriseMenu?.contains(event.target)) return;
        if (event.target.closest?.(".cluster-surprise-settings")) return;
        dismissUnlessPreviewCamera(event, closeSurpriseMenu);
    });
    window.addEventListener("resize", () => {
        if (surpriseMenuState.open) positionSurpriseMenu(surpriseMenuState.anchor);
    });
    window.addEventListener("keydown", event => {
        if (event.key === "Escape" && surpriseMenuState.open) {
            event.preventDefault();
            if (surpriseMenuState.resetMenuOpen) {
                surpriseMenuState.resetMenuOpen = false;
                renderSurpriseMenu();
                return;
            }
            closeSurpriseMenu();
        }
    });
}

// Presses on the 3D preview canvas. Shift/Ctrl/Cmd presses, right/middle
// presses and any drag move the camera, so they must not dismiss an open color
// picker, Surprise Me menu or surface pop-up. A plain, still left click picks a
// part and dismisses them as before.
const previewCanvasGesture = { pressed: false, camera: false, moved: false, startX: 0, startY: 0 };

function isPreviewCanvas(target) {
    return Boolean(target?.closest?.("#browser-preview canvas"));
}

document.addEventListener("pointerdown", event => {
    if (!isPreviewCanvas(event.target)) return;
    Object.assign(previewCanvasGesture, {
        pressed: true, moved: false, startX: event.clientX, startY: event.clientY,
        camera: event.shiftKey || event.ctrlKey || event.metaKey || event.button !== 0,
    });
}, true);
document.addEventListener("pointermove", event => {
    if (!previewCanvasGesture.pressed || previewCanvasGesture.moved) return;
    if (Math.hypot(event.clientX - previewCanvasGesture.startX, event.clientY - previewCanvasGesture.startY) >= 4) {
        previewCanvasGesture.moved = true;
    }
}, true);
for (const type of ["pointerup", "pointercancel"]) {
    window.addEventListener(type, () => { previewCanvasGesture.pressed = false; });
}

const previewCanvasPicked = () => !previewCanvasGesture.camera && !previewCanvasGesture.moved;

/** Dismiss for an outside press, except camera gestures on the 3D preview. */
function dismissUnlessPreviewCamera(event, close) {
    if (!isPreviewCanvas(event.target)) {
        close();
        return;
    }
    if (event.type === "click" || event.type === "pointerup") {
        if (previewCanvasPicked()) close();
        return;
    }
    // A pointerdown: wait until the gesture ends to know whether it was a pick.
    const finish = end => {
        window.removeEventListener("pointerup", finish, true);
        window.removeEventListener("pointercancel", finish, true);
        if (end.type === "pointerup" && previewCanvasPicked()) close();
    };
    window.addEventListener("pointerup", finish, true);
    window.addEventListener("pointercancel", finish, true);
}

// Blend Rate / Roughness / Metalness controls open in one shared pop-up
// anchored to the slot's icon, so material rows never change height.
const SURFACE_SCALE_LABELS = {
    blendRate: ["None", "Full"],
    roughness: ["Glossier", "Rougher"],
    metalness: ["Less metal", "More metal"],
};

const surfacePopover = document.querySelector("#surface-popover");
const surfacePopoverBody = document.querySelector("#surface-popover-body");
const surfacePopoverSlotLabel = document.querySelector("#surface-popover-slot");
const surfacePopoverClose = document.querySelector("#surface-popover-close");
const surfacePopoverTitle = document.querySelector("#surface-popover-title");
const surfacePopoverInfo = document.querySelector("#surface-popover-info");
const surfacePopoverHelp = document.querySelector("#surface-popover-help");
const surfacePopoverState = { open: false, anchor: null, cmd: null, slot: null, clusterInstanceId: null, slotIndex: null, fromPreview: false, moved: false };
// Material values a setting falls back to while it is off (stock MDF defaults).
const SURFACE_OFF_VALUES = { blendRate: 1, roughness: 0, metalness: 0 };

function surfaceToggleKey(cluster, slot) {
    return `${cluster.instanceId}|${slot.index}`;
}

function clampSurfacePopover(left, top) {
    const pad = 10;
    const width = surfacePopover.offsetWidth;
    const height = surfacePopover.offsetHeight;
    surfacePopover.style.left = `${Math.min(Math.max(pad, window.innerWidth - width - pad), Math.max(pad, left))}px`;
    surfacePopover.style.top = `${Math.min(Math.max(pad, window.innerHeight - height - pad), Math.max(pad, top))}px`;
}

function positionSurfacePopover() {
    const anchor = surfacePopoverState.anchor;
    if (!surfacePopover || !anchor?.isConnected) return;
    // Once dragged, it stays where it was put (kept on screen as its height changes).
    if (surfacePopoverState.moved) {
        const rect = surfacePopover.getBoundingClientRect();
        clampSurfacePopover(rect.left, rect.top);
        return;
    }
    const pad = 10;
    const gap = 8;
    const rect = anchor.getBoundingClientRect();
    const width = surfacePopover.offsetWidth || 480;
    const height = surfacePopover.offsetHeight || 360;
    // From the 3D preview, line up with the right edge of its material panel so the
    // pop-up covers the material list rather than the model.
    const previewSide = anchor.closest(".bp-side");
    let left = (previewSide ? previewSide.getBoundingClientRect().right : rect.right) - width;
    let top = rect.bottom + gap;
    const fitsBelow = top + height <= window.innerHeight - pad;
    const fitsAbove = rect.top - height - gap >= pad;
    if (!fitsBelow && fitsAbove) top = rect.top - height - gap;
    else if (!fitsBelow && rect.left - width - gap >= pad) {
        // Neither above nor below fits: sit beside the icon instead of covering it.
        left = rect.left - width - gap;
        top = rect.top + rect.height / 2 - height / 2;
    }
    left = Math.min(window.innerWidth - width - pad, Math.max(pad, left));
    top = Math.min(window.innerHeight - height - pad, Math.max(pad, top));
    surfacePopover.style.left = `${left}px`;
    surfacePopover.style.top = `${top}px`;
}

function closeSurfacePopover({ restoreFocus = false } = {}) {
    if (!surfacePopoverState.open) return;
    const { anchor, cmd, slot } = surfacePopoverState;
    Object.assign(surfacePopoverState, { open: false, anchor: null, cmd: null, slot: null, clusterInstanceId: null, slotIndex: null, fromPreview: false, moved: false });
    surfacePopover?.classList.remove("is-dragging");
    surfacePopover?.classList.add("hidden");
    surfacePopoverBody?.replaceChildren();
    if (anchor) {
        anchor.setAttribute("aria-expanded", "false");
        if (cmd && slot) updateSurfaceToggle(anchor, cmd, slot);
        if (restoreFocus && anchor.isConnected) anchor.focus();
    }
}

function showSurfacePopover(anchor, cmd, cluster, slot) {
    surfacePopoverState.anchor?.setAttribute("aria-expanded", "false");
    Object.assign(surfacePopoverState, {
        open: true, anchor, cmd, slot, clusterInstanceId: cluster.instanceId, slotIndex: slot.index,
        fromPreview: Boolean(anchor.closest?.("#browser-preview")),
    });
    anchor.setAttribute("aria-expanded", "true");
    if (surfacePopoverTitle) surfacePopoverTitle.textContent = `${cluster.name} · Slot ${slot.index}`;
    if (surfacePopoverSlotLabel) surfacePopoverSlotLabel.textContent = cmdDisplayName(cmd);
    surfacePopover?.classList.remove("hidden");
    renderSlotSurfacePanel(surfacePopoverBody, cmd, slot, anchor);
    updateSurfaceToggle(anchor, cmd, slot);
    positionSurfacePopover();
}

function openSurfacePopover(anchor, cmd, cluster, slot) {
    if (surfacePopoverState.open && surfacePopoverState.anchor === anchor) {
        closeSurfacePopover();
        return;
    }
    if (surpriseMenuState.open) closeSurpriseMenu();
    closeCustomColorPicker();
    showSurfacePopover(anchor, cmd, cluster, slot);
    surfacePopoverBody?.querySelector("input:not(:disabled)")?.focus({ preventScroll: true });
}

// The material list re-renders after many edits. Keep the pop-up on the same
// slot when its new icon exists; otherwise close it.
function reattachSurfacePopover() {
    if (!surfacePopoverState.open) return;
    const cmd = state.cmdEntries[state.activeCmdIndex];
    const key = `${surfacePopoverState.clusterInstanceId}|${surfacePopoverState.slotIndex}`;
    const cluster = cmd?.colorClusters.find(candidate => candidate.instanceId === surfacePopoverState.clusterInstanceId);
    const slot = cluster?.colors.find(candidate => candidate.index === surfacePopoverState.slotIndex);
    const previous = surfacePopoverState.anchor;
    const fromPreview = Boolean(previous?.closest?.("#browser-preview")) || surfacePopoverState.fromPreview;
    let anchor;
    if (fromPreview) {
        const target = cluster ? `${previewMaterialId(cmd, cluster)}|${surfacePopoverState.slotIndex}` : null;
        anchor = previous?.isConnected ? previous
            : (target ? [...document.querySelectorAll("#browser-preview .bp-slot-surface")].find(button => button.dataset.surfaceTarget === target) : null);
    } else {
        anchor = clusterInspector?.querySelector(`.cluster-slot-surface-toggle[data-surface-slot="${key}"]`);
    }
    if (cmd !== surfacePopoverState.cmd || !anchor || !slot || (!fromPreview && !anchor.closest("details")?.open)) {
        closeSurfacePopover();
        return;
    }
    showSurfacePopover(anchor, cmd, cluster, slot);
}

function bindSurfacePopover() {
    surfacePopoverClose?.addEventListener("click", () => closeSurfacePopover({ restoreFocus: true }));
    // Drag from anywhere that is not a control, like the color box. Phones use a fixed bottom sheet.
    let drag = null;
    surfacePopover?.addEventListener("pointerdown", event => {
        if (event.button !== 0 || window.matchMedia("(max-width: 600px)").matches) return;
        if (event.target.closest("input, button, a, .surface-popover-help")) return;
        const rect = surfacePopover.getBoundingClientRect();
        drag = { id: event.pointerId, dx: event.clientX - rect.left, dy: event.clientY - rect.top };
        surfacePopover.setPointerCapture(event.pointerId);
        surfacePopover.classList.add("is-dragging");
        event.preventDefault();
    });
    surfacePopover?.addEventListener("pointermove", event => {
        if (!drag || event.pointerId !== drag.id) return;
        surfacePopoverState.moved = true;
        clampSurfacePopover(event.clientX - drag.dx, event.clientY - drag.dy);
    });
    const endDrag = () => { drag = null; surfacePopover?.classList.remove("is-dragging"); };
    surfacePopover?.addEventListener("pointerup", endDrag);
    surfacePopover?.addEventListener("pointercancel", endDrag);
    // The explanation stays one click away instead of under every slot.
    surfacePopoverInfo?.addEventListener("click", () => {
        const open = surfacePopoverHelp?.hidden ?? false;
        if (surfacePopoverHelp) surfacePopoverHelp.hidden = !open;
        surfacePopoverInfo.setAttribute("aria-expanded", String(open));
        positionSurfacePopover();
    });
    document.addEventListener("pointerdown", event => {
        if (!surfacePopoverState.open) return;
        if (surfacePopover?.contains(event.target)) return;
        if (event.target.closest?.(".cluster-slot-surface-toggle, .bp-slot-surface")) return;
        dismissUnlessPreviewCamera(event, () => closeSurfacePopover());
    });
    window.addEventListener("keydown", event => {
        if (event.key !== "Escape" || !surfacePopoverState.open) return;
        event.preventDefault();
        closeSurfacePopover({ restoreFocus: true });
    });
    window.addEventListener("resize", () => { if (surfacePopoverState.open) positionSurfacePopover(); });
    window.addEventListener("scroll", () => { if (surfacePopoverState.open) positionSurfacePopover(); }, { passive: true, capture: true });
}

// A Color 1 setting kept in the mod MDF: its current and original float.
function surfaceDefaultValues(cmd, slot, key) {
    const route = surfaceEditRoute(cmd, slot, key);
    if (route.kind !== "default") return null;
    const current = materialDefaultScalar(route.targets[0], key, slot.index);
    const original = originalMaterialDefaultScalar(route.targets[0], key, slot.index);
    if (!current) return null;
    const edited = route.targets.some(target => {
        const now = materialDefaultScalar(target, key, slot.index);
        const before = originalMaterialDefaultScalar(target, key, slot.index);
        return now && before && !Object.is(Math.fround(now.value), Math.fround(before.value));
    });
    return { targets: route.targets, value: current.value, original: original?.value ?? current.value, edited };
}

function surfaceSummaryParts(cmd, slot) {
    return SURFACE_KEYS.flatMap(key => {
        const defaults = surfaceDefaultValues(cmd, slot, key);
        if (defaults) return defaults.edited ? [`${surfaceLabel(key)} ${formatSurfaceValue(defaults.value, key)} (material file)`] : [];
        const field = slot.surface?.[key];
        const current = field ? readSurfaceField(cmd.workingBuffer, field) : null;
        return current?.enabled ? [`${surfaceLabel(key)} ${formatSurfaceValue(current.value, key)}`] : [];
    });
}

function updateSurfaceToggle(button, cmd, slot) {
    const parts = surfaceSummaryParts(cmd, slot);
    button.classList.toggle("has-surface", parts.length > 0);
    const baseline = cmdSemanticBaseline(cmd);
    button.classList.toggle("is-edited", SURFACE_KEYS.some(key => (
        (slot.surface?.[key] && surfaceFieldBytesDiffer(baseline, cmd.workingBuffer, slot.surface[key]))
        || surfaceDefaultValues(cmd, slot, key)?.edited
    )));
    const summary = parts.length ? parts.join(" · ") : "Blend Rate, Roughness and Metalness use the material defaults";
    button.title = `${summary}. Click to ${button.getAttribute("aria-expanded") === "true" ? "hide" : "edit"} blend rate, roughness and metalness.`;
    button.setAttribute("aria-label", `Blend rate, roughness and metalness for ${slot.runtimeName}: ${summary}`);
}

// Fill from the "no change" point: 0 for the signed offsets, the left end for Blend Rate.
function surfaceSliderFill(range) {
    const min = Number(range.min);
    const max = Number(range.max);
    const toPercent = value => ((value - min) / (max - min)) * 100;
    const zero = toPercent(Math.max(min, Math.min(max, 0)));
    const percent = toPercent(Number(range.value));
    range.style.setProperty("--from", `${Math.min(zero, percent)}%`);
    range.style.setProperty("--to", `${Math.max(zero, percent)}%`);
}

function commitSurfaceEdit() {
    recomputeInspectorDirty();
    updateInspectorDirtyUi();
    renderCurrentChanges();
    renderSyncPanels();
    updateExportButtons();
}

function renderSlotSurfacePanel(panel, cmd, slot, toggle) {
    panel.replaceChildren();
    const baselineBuffer = cmdSemanticBaseline(cmd);
    const reasons = new Set();
    const defaultKeys = [];

    for (const key of SURFACE_KEYS) {
        const label = surfaceLabel(key);
        const field = slot.surface?.[key];
        const route = surfaceEditRoute(cmd, slot, key);
        const isDefault = route.kind === "default";
        if (isDefault) defaultKeys.push(key);
        const current = field ? readSurfaceField(cmd.workingBuffer, field) : null;
        const baseline = field ? readSurfaceField(baselineBuffer, field) : null;
        const defaults = isDefault ? surfaceDefaultValues(cmd, slot, key) : null;
        let reason = null;
        if (route.kind === "blocked") reason = route.reason;
        else if (!isDefault) reason = surfaceEditBlockedReason(cmd, slot, key, { activate: !current?.enabled });
        if (!current && !reason) reason = `This slot has no ${label} setting.`;
        if (reason) reasons.add(reason);
        const editable = isDefault ? Boolean(defaults) : Boolean(current) && canEditSlotSurface(cmd, slot, key);
        // An off setting shows the material value it falls back to; changing it turns it on.
        const shownValue = isDefault ? defaults?.value : (current?.enabled ? current.value : SURFACE_OFF_VALUES[key]);

        const line = document.createElement("div");
        line.className = "surface-field";
        line.dataset.surfaceKey = key;
        line.dataset.surfaceRoute = route.kind;
        line.classList.toggle("is-off", !isDefault && !current?.enabled);

        // The game parameter name stays in the tooltip, not on screen.
        const parameterName = surfaceRuntimeName(key, slot.index);
        const switchLabel = document.createElement("span");
        switchLabel.className = "surface-field-switch";
        const describeSwitch = enabled => isDefault
            ? `${parameterName}: kept in the mod's material file for Color 1.`
            : `${parameterName}: ${enabled ? "overrides the material default" : "uses the material default until you change it"}.`;
        switchLabel.title = describeSwitch(current?.enabled);
        const name = document.createElement("span");
        name.className = "surface-field-name";
        name.textContent = label;
        switchLabel.append(name);
        if (isDefault) {
            const tag = document.createElement("span");
            tag.className = "surface-field-tag";
            tag.textContent = "material file";
            switchLabel.append(tag);
        }

        const sliderWrap = document.createElement("div");
        sliderWrap.className = "surface-field-slider";
        const range = document.createElement("input");
        range.type = "range";
        const { min, max } = surfaceRange(key);
        range.min = String(min);
        range.max = String(max);
        range.step = "0.01";
        range.value = String(clampSurfaceValue(shownValue ?? 0, key));
        range.disabled = !editable;
        range.setAttribute("aria-label", `${label} for ${slot.runtimeName}`);
        surfaceSliderFill(range);
        sliderWrap.append(range);
        // Signed offsets get a faint tick at 0 (no change).
        if (min < 0) {
            const zero = document.createElement("span");
            zero.className = "surface-field-zero";
            zero.setAttribute("aria-hidden", "true");
            sliderWrap.append(zero);
        }
        const scale = document.createElement("div");
        scale.className = "surface-field-scale";
        for (const text of SURFACE_SCALE_LABELS[key]) {
            const mark = document.createElement("span");
            mark.textContent = text;
            scale.appendChild(mark);
        }

        const number = document.createElement("input");
        number.type = "number";
        number.className = "surface-field-number";
        number.min = String(min);
        number.max = String(max);
        number.step = "0.01";
        number.value = typeof shownValue === "number" ? String(Math.round(shownValue * 100) / 100) : "";
        number.disabled = !editable;
        number.setAttribute("aria-label", `${label} value for ${slot.runtimeName}`);

        // Restore-original icon, shown only while this setting differs from the file.
        const reset = document.createElement("button");
        reset.type = "button";
        reset.className = "surface-field-reset";
        reset.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M4.5 9.5a5.5 5.5 0 1 1 1.6 3.9" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M4 5.5v4h4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
        reset.title = isDefault
            ? `Restore the material file's original ${label}: ${formatSurfaceValue(defaults?.original, key)}`
            : (baseline ? `Restore the original ${label}: ${formatSurfaceState(baseline, key)}` : `Restore the original ${label}`);
        reset.setAttribute("aria-label", reset.title);
        reset.hidden = isDefault ? !defaults?.edited : (!field || !surfaceFieldBytesDiffer(baselineBuffer, cmd.workingBuffer, field));

        const write = next => {
            try {
                setSlotSurface(cmd, slot, key, next);
            } catch (error) {
                showStatus(parserStatus, "bad", error.message || String(error));
                return false;
            }
            if (isDefault) {
                reset.hidden = !surfaceDefaultValues(cmd, slot, key)?.edited;
            } else {
                const after = readSurfaceField(cmd.workingBuffer, field);
                line.classList.toggle("is-off", !after.enabled);
                switchLabel.title = describeSwitch(after.enabled);
                reset.hidden = !surfaceFieldBytesDiffer(baselineBuffer, cmd.workingBuffer, field);
            }
            updateSurfaceToggle(surfacePopoverState.anchor ?? toggle, cmd, slot);
            return true;
        };
        const rerender = () => {
            commitSurfaceEdit();
            // Edits can re-render the material list; follow the current icon.
            if (surfacePopoverState.open && surfacePopoverState.slot === slot) {
                renderSlotSurfacePanel(panel, cmd, slot, surfacePopoverState.anchor ?? toggle);
                positionSurfacePopover();
            }
        };

        let pendingDefaultWrite = null;
        range.addEventListener("input", () => {
            const value = clampSurfaceValue(range.value, key);
            surfaceSliderFill(range);
            number.value = String(Math.round(value * 100) / 100);
            if (!isDefault) {
                if (write({ enabled: true, value })) scheduleMaterialPreview();
                return;
            }
            // A material-file write re-parses the mod's MDFs, so while dragging it runs at
            // most every 150 ms; releasing the slider writes the final value.
            if (pendingDefaultWrite) return;
            pendingDefaultWrite = setTimeout(() => {
                pendingDefaultWrite = null;
                if (write({ enabled: true, value: clampSurfaceValue(range.value, key) })) scheduleMaterialPreview();
            }, 150);
        });
        range.addEventListener("change", () => {
            if (pendingDefaultWrite) { clearTimeout(pendingDefaultWrite); pendingDefaultWrite = null; }
            if (isDefault && !write({ enabled: true, value: clampSurfaceValue(range.value, key) })) return;
            rerender();
        });
        number.addEventListener("change", () => {
            const parsed = Number(number.value);
            if (number.value.trim() === "" || !Number.isFinite(parsed)) {
                number.classList.add("invalid");
                return;
            }
            number.classList.remove("invalid");
            const value = clampSurfaceValue(parsed, key);
            if (write({ enabled: true, value })) rerender();
        });
        reset.addEventListener("click", () => {
            const changed = isDefault
                ? revertSurfaceDefault(slot, key, surfaceEditRoute(cmd, slot, key).targets ?? [])
                : copySurfaceFieldBytes(cmd.workingBuffer, baselineBuffer, field);
            if (!changed) return;
            updateSurfaceToggle(surfacePopoverState.anchor ?? toggle, cmd, slot);
            rerender();
        });

        const head = document.createElement("div");
        head.className = "surface-field-head";
        head.append(switchLabel, reset, number);
        line.append(head, sliderWrap, scale);
        panel.appendChild(line);
    }

    const notes = [];
    if (defaultKeys.length) {
        const route = surfaceEditRoute(cmd, slot, defaultKeys[0]);
        notes.push({
            text: `Color 1 keeps ${defaultKeys.map(surfaceLabel).join(", ")} in the mod's material file, so edits change that file. `
                + surfaceDefaultScopeText(slot.materialName, defaultKeys[0], slot.index, route.targets ?? []),
            cls: "is-default",
        });
    }
    for (const reason of reasons) notes.push({ text: reason, cls: "is-blocked" });
    for (const { text, cls } of notes) {
        const note = document.createElement("p");
        note.className = `surface-note ${cls}`.trim();
        note.textContent = text;
        panel.appendChild(note);
    }
}

function createSlotSurfaceControls(cmd, cluster, slot) {
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "cluster-slot-surface-toggle";
    toggle.dataset.parameter = slot.runtimeName;
    toggle.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M3 6h8M15 6h2M3 14h2M9 14h8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="13" cy="6" r="2" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="7" cy="14" r="2" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`;
    if (!slot.surface) {
        toggle.disabled = true;
        toggle.title = "This slot has no Blend Rate, Roughness or Metalness settings.";
        return toggle;
    }
    toggle.dataset.surfaceSlot = surfaceToggleKey(cluster, slot);
    toggle.setAttribute("aria-haspopup", "dialog");
    toggle.setAttribute("aria-controls", "surface-popover");
    toggle.setAttribute("aria-expanded", "false");
    toggle.addEventListener("click", () => openSurfacePopover(toggle, cmd, cluster, slot));
    updateSurfaceToggle(toggle, cmd, slot);
    return toggle;
}

function renderColorClusters(clusters) {
    scheduleMaterialPreview();
    if (!clusterInspector) return;
    if (surpriseMenuState.open) closeSurpriseMenu();
    clusterInspector.innerHTML = "";

    const customNames = new Set(
        state.customMaterialMappings.flatMap(mapping => (
            mapping.templateName !== mapping.name
                ? [mapping.name.toLowerCase()]
                : []
        )),
    );
    const renderedClusters = orderAutoInsertedMaterials(clusters ?? []);
    const hasCustom = renderedClusters.some(cluster => (
        customNames.has(String(cluster.name || "").toLowerCase())
    ));
    let currentGroup = null;

    for (const cluster of renderedClusters) {
        const group = customNames.has(String(cluster.name || "").toLowerCase())
            ? "custom"
            : "standard";
        if (hasCustom && group !== currentGroup) {
            const heading = document.createElement("h4");
            heading.className = `cluster-group-heading is-${group}`;
            heading.textContent = group === "custom" ? "Custom MDF materials" : "CMD materials";
            clusterInspector.appendChild(heading);
            currentGroup = group;
        }
        const card = document.createElement("details");
        card.className = "cluster-card";
        card.dataset.materialSource = group;
        card.dataset.previewMaterialId = previewMaterialId(state.cmdEntries[state.activeCmdIndex], cluster);
        card.open = state.openClusterNames.has(cluster.name);
        card.addEventListener("toggle", () => {
            if (card.open) state.openClusterNames.add(cluster.name);
            else state.openClusterNames.delete(cluster.name);
        });

        const title = document.createElement("summary");
        const titleText = document.createElement("span");
        titleText.className = "cluster-card-title";
        titleText.textContent = `${cluster.name} (${cluster.colors.length})`;
        const surpriseButton = document.createElement("button");
        surpriseButton.type = "button";
        surpriseButton.className = "secondary-button cluster-surprise-button";
        surpriseButton.dataset.clusterName = cluster.name;
        surpriseButton.textContent = "Surprise Me";
        surpriseButton.title = "Randomize active colors in this material";
        surpriseButton.setAttribute("aria-label", `Surprise Me: randomize active colors in ${cluster.name}`);
        surpriseButton.disabled = state.surpriseConfig.targetMode === "selected"
            ? getSurpriseTargets(null).length === 0
            : activeEditableSurpriseSlots(cluster).length === 0;
        surpriseButton.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();
            surpriseMaterialColors(cluster);
        });
        const surpriseSettingsButton = document.createElement("button");
        surpriseSettingsButton.type = "button";
        surpriseSettingsButton.className = "cluster-surprise-settings";
        surpriseSettingsButton.dataset.clusterName = cluster.name;
        surpriseSettingsButton.textContent = "▾";
        surpriseSettingsButton.title = "Open Surprise Me settings";
        surpriseSettingsButton.setAttribute("aria-label", `Open Surprise Me settings for ${cluster.name}`);
        surpriseSettingsButton.setAttribute("aria-haspopup", "dialog");
        surpriseSettingsButton.setAttribute("aria-expanded", "false");
        surpriseSettingsButton.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();
            openSurpriseMenu(surpriseSettingsButton, cluster);
        });
        const surpriseGroup = document.createElement("span");
        surpriseGroup.className = "cluster-surprise-group";
        surpriseGroup.append(surpriseButton, surpriseSettingsButton);
        const actions = document.createElement("span");
        actions.className = "cluster-card-actions";
        actions.appendChild(surpriseGroup);
        const activeCmd = state.cmdEntries[state.activeCmdIndex];
        const surpriseSnapshot = state.surpriseSnapshots.get(activeCmd)?.get(cluster.name);
        if (hasRestorableSurpriseSlots(activeCmd, surpriseSnapshot)) {
            const discardSurpriseButton = document.createElement("button");
            discardSurpriseButton.type = "button";
            discardSurpriseButton.className = "secondary-button cluster-surprise-discard";
            discardSurpriseButton.textContent = "Discard Surprise";
            discardSurpriseButton.title = "Restore this material to before Surprise Me";
            discardSurpriseButton.setAttribute("aria-label", `Discard Surprise changes in ${cluster.name}`);
            discardSurpriseButton.addEventListener("click", event => {
                event.preventDefault();
                event.stopPropagation();
                discardSurpriseMaterialColors(cluster);
            });
            actions.appendChild(discardSurpriseButton);
        }
        title.append(titleText, actions);
        card.appendChild(title);

        const list = document.createElement("div");
        list.className = "cluster-slot-list";
        const sharedDefaults = { indexes: [], scopes: new Set(), roots: new Set() };
        const blockedSlots = new Map();

        for (const color of cmdColorSlots(cluster)) {
            const row = document.createElement("div");
            row.className = "cluster-slot-row";
            row.dataset.parameter = color.runtimeName;
            if (color.materialDefaultTargets?.length) row.dataset.materialDefault = "true";
            if (color.materialEditBlockedReason) row.title = color.materialEditBlockedReason;
            if (!isSlotEnabled(color)) row.classList.add("inactive-slot");
            if (!isSlotEditable(color)) row.classList.add("readonly-slot");

            const name = document.createElement("span");
            name.className = "cluster-slot-name";
            name.textContent = color.runtimeName;

            const friendly = document.createElement("span");
            friendly.className = "cluster-slot-friendly";
            friendly.textContent = describeColorName(slotRgba(color));

            const swatch = document.createElement("button");
            swatch.type = "button";
            swatch.className = "color-picker cluster-slot-swatch";
            const hex = slotHex(color) ?? "#000000FF";
            swatch.style.backgroundColor = hex;
            swatch.disabled = !isSlotEditable(color);
            swatch.title = formatSlotLabel(color);

            const hexInput = document.createElement("input");
            hexInput.type = "text";
            hexInput.className = "source-color-hex cluster-slot-hex";
            hexInput.value = hex;
            hexInput.disabled = !isSlotEditable(color);

            const flags = document.createElement("span");
            flags.className = "cluster-slot-flags";
            if (!isSlotEnabled(color)) {
                flags.classList.add("is-inactive");
                flags.title = "Inactive: the game uses the material default. Editing this slot activates a CMD override; the displayed CMD color may not match the default.";
                if (Array.isArray(color.mdfFallbackRgba)) {
                    flags.classList.add("is-mdf-default");
                    flags.textContent = "Inactive";
                    flags.title = color.materialDefaultTargets?.length
                        ? materialDefaultScopeText(cluster.name, color.index, color.materialDefaultTargets)
                        : "Inactive: showing the material default. Editing this slot activates a CMD override.";
                } else {
                    flags.textContent = "Inactive";
                }
            } else {
                flags.classList.add("is-active");
                flags.textContent = "active";
            }
            if (color.materialEditBlockedReason) {
                flags.textContent = "read only";
                flags.title = color.materialEditBlockedReason;
            }

            const applyHex = () => {
                const rgba = parseRgbaHex(hexInput.value);
                if (!rgba) {
                    hexInput.classList.add("invalid");
                    return;
                }
                hexInput.classList.remove("invalid");
                try {
                    applyColorEdit(color, rgba);
                } catch (error) {
                    hexInput.value = slotHex(color);
                    showStatus(parserStatus, "bad", error.message || String(error));
                    return;
                }
                swatch.style.backgroundColor = rgbaToHexString(rgba);
                friendly.textContent = describeColorName(rgba);
            };

            hexInput.addEventListener("change", applyHex);
            // A pasted complete hex applies at once, like the color box's own field.
            hexInput.addEventListener("paste", () => setTimeout(() => {
                if (/^#?(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(hexInput.value.trim())) applyHex();
            }, 0));

            swatch.addEventListener("click", () => {
                const rgba = slotRgba(color) ?? [0, 0, 0, 255];
                const activeCmd = state.cmdEntries[state.activeCmdIndex];
                const offset = color.color?.absoluteOffset;
                // Custom MDF materials are appended during a targeted RSZ
                // rebuild, so their offsets do not exist in originalBuffer.
                // semanticBaselineBuffer is the immutable post-rebuild
                // baseline used for color diffs and restores.
                const baseline = activeCmd?.semanticBaselineBuffer ?? activeCmd?.originalBuffer;
                const originalRgba = color.materialDefaultOriginalRgba || (activeCmd && Number.isInteger(offset)
                    ? rgbaAtOffset(baseline, offset)
                    : rgba);
                openCustomColorPicker(swatch, rgba, newRgba => {
                    try {
                        applyColorEdit(color, newRgba);
                    } catch (error) {
                        showStatus(parserStatus, "bad", error.message || String(error));
                        return;
                    }
                    hexInput.value = rgbaToHexString(newRgba);
                    swatch.style.backgroundColor = hexInput.value;
                    friendly.textContent = describeColorName(newRgba);
                }, null, { originalRgba });
            });

            const hexControl = document.createElement("div");
            hexControl.className = "hex-input-control";
            hexControl.append(hexInput);
            if (isSlotEditable(color)) hexControl.append(createHexActionButtons());

            const surfaceToggle = createSlotSurfaceControls(state.cmdEntries[state.activeCmdIndex], cluster, color);
            row.append(swatch, name, friendly, hexControl, flags, surfaceToggle);
            list.appendChild(row);
            // One note per material; each slot's own scope stays on its
            // Inactive badge tooltip.
            if (color.materialDefaultTargets?.length) {
                sharedDefaults.indexes.push(color.index);
                sharedDefaults.scopes.add(materialDefaultScopeText(cluster.name, color.index, color.materialDefaultTargets));
                for (const target of color.materialDefaultTargets) sharedDefaults.roots.add(target.root);
            } else if (color.materialEditBlockedReason) {
                if (!blockedSlots.has(color.materialEditBlockedReason)) blockedSlots.set(color.materialEditBlockedReason, []);
                blockedSlots.get(color.materialEditBlockedReason).push(color.index);
            }
        }

        const slotNotice = (indexes, text) => {
            const notice = document.createElement("p");
            notice.className = "material-default-notice";
            const slots = document.createElement("strong");
            slots.textContent = `CustomizeColor_${compressNumberRanges(indexes)}`;
            notice.append(slots, ` ${text}`);
            return notice;
        };
        const notices = [];
        if (sharedDefaults.indexes.length) {
            const components = sharedDefaults.roots.size > 1 ? ` in ${sharedDefaults.roots.size} mod components` : "";
            const notice = slotNotice(sharedDefaults.indexes, sharedDefaults.scopes.size === 1
                ? [...sharedDefaults.scopes][0]
                : `Shared defaults${components}; hover Inactive for each slot's palettes. ${materialDefaultExportHint(sharedDefaults.roots)}`);
            notice.dataset.materialDefaultNotice = "true";
            notice.dataset.materialDefaultRootCount = String(sharedDefaults.roots.size);
            notices.push(notice);
        }
        for (const [reason, indexes] of blockedSlots) {
            const notice = slotNotice(indexes, reason);
            notice.classList.add("material-default-blocked");
            notices.push(notice);
        }
        list.prepend(...notices);

        card.appendChild(list);
        clusterInspector.appendChild(card);
    }
    reattachSurfacePopover();
}


// ============================================================
// @anchor ui-sync-panels
// UI: SYNC PANELS
// ============================================================

function makeSwatchEl(hex, { muted = false } = {}) {
    const el = document.createElement("span");
    el.className = "cs-swatch";
    el.style.background = hex || "transparent";
    if (muted) el.classList.add("muted");
    return el;
}

function createHexActionButton(action) {
    const isCopy = action === "copy";
    const button = document.createElement("button");
    button.type = "button";
    button.className = `hex-action-button hex-${action}-button`;
    button.dataset.hexAction = action;
    button.setAttribute("aria-label", `${isCopy ? "Copy" : "Paste"} hex color`);
    button.title = isCopy ? "Copy" : "Paste";
    button.innerHTML = isCopy
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h8a2 2 0 0 1 2 2v10h-2V5H9V3Zm-4 4h8a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm0 2v11h8V9H5Z"/></svg>'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 2h6v2h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h3V2Zm-3 4v14h12V6h-3v1H9V6H6Zm5 4h2v5.17l1.59-1.58L16 15l-4 4-4-4 1.41-1.41L11 15.17V10Z"/></svg>';
    return button;
}

function createHexActionButtons() {
    const controls = document.createElement("span");
    controls.className = "hex-action-buttons";
    controls.append(createHexActionButton("copy"), createHexActionButton("paste"));
    return controls;
}

function initializeHexActionButtons() {
    document.querySelectorAll(".hex-input-control").forEach(control => {
        const legacyPaste = control.querySelector(":scope > .hex-paste-button");
        if (!legacyPaste) return;

        legacyPaste.classList.add("hex-action-button");
        legacyPaste.dataset.hexAction = "paste";
        legacyPaste.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 2h6v2h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h3V2Zm-3 4v14h12V6h-3v1H9V6H6Zm5 4h2v5.17l1.59-1.58L16 15l-4 4-4-4 1.41-1.41L11 15.17V10Z"/></svg>';
        const actions = document.createElement("span");
        actions.className = "hex-action-buttons";
        actions.append(createHexActionButton("copy"), legacyPaste);
        control.append(actions);
    });
}

async function pasteIntoHexInput(input) {
    if (!input || input.readOnly || input.disabled) return;
    input.focus({ preventScroll: true });
    input.select();
    try {
        const pasted = await navigator.clipboard.readText();
        input.value = pasted;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
    } catch {
        input.classList.add("paste-failed");
        setTimeout(() => input.classList.remove("paste-failed"), 800);
    }
}

async function copyHexInput(input) {
    if (!input || input.readOnly || input.disabled) return;
    input.select();
    try {
        await navigator.clipboard.writeText(input.value);
        input.classList.add("copy-succeeded");
    } catch {
        input.classList.add("copy-failed");
    }
    setTimeout(() => input.classList.remove("copy-succeeded", "copy-failed"), 800);
}

function buildMaterialDropdown(rootEl, { selectedName, onSelect }) {
    if (!rootEl) return;

    const trigger = rootEl.querySelector(".custom-select-trigger");
    const dropdown = rootEl.querySelector(".custom-select-dropdown");
    if (!trigger || !dropdown) return;

    const names = listMaterialNames();
    const selected = names.includes(selectedName) ? selectedName : names[0] ?? null;
    const text = trigger.querySelector(".cs-text");
    if (text) text.textContent = selected ?? "No materials";
    trigger.disabled = !selected;
    trigger.classList.remove("open");
    trigger.setAttribute("aria-expanded", "false");

    dropdown.innerHTML = "";
    for (const name of names) {
        const option = document.createElement("button");
        option.type = "button";
        option.className = "custom-select-option";
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", String(name === selected));
        if (name === selected) option.classList.add("selected");

        const label = document.createElement("span");
        label.className = "cs-text";
        label.textContent = name;
        option.appendChild(label);
        option.addEventListener("click", () => {
            dropdown.classList.add("hidden");
            trigger.classList.remove("open");
            trigger.setAttribute("aria-expanded", "false");
            onSelect(name);
        });
        dropdown.appendChild(option);
    }

    trigger.onclick = e => {
        e.stopPropagation();
        const open = dropdown.classList.toggle("hidden") === false;
        trigger.classList.toggle("open", open);
        trigger.setAttribute("aria-expanded", String(open));
    };

    return selected;
}

function buildSlotDropdown(rootEl, {
    slots,
    selectedIndex,
    onSelect,
    includeDisabled = true,
}) {
    if (!rootEl) return;

    const trigger = rootEl.querySelector(".custom-select-trigger");
    const dropdown = rootEl.querySelector(".custom-select-dropdown");
    if (!trigger || !dropdown) return;

    const usable = includeDisabled
        ? slots
        : slots.filter(s => isSlotEnabled(s));

    const selected =
        usable.find(s => s.index === selectedIndex)
        ?? usable[0]
        ?? null;

    const swatch = trigger.querySelector(".cs-swatch");
    const text = trigger.querySelector(".cs-text");

    if (selected) {
        const hex = slotHex(selected) ?? "#00000000";
        if (swatch) swatch.style.background = hex;
        if (text) {
            text.textContent = formatSlotLabel(selected);
        }
        trigger.classList.toggle("inactive-slot", !isSlotEnabled(selected));
    } else {
        if (swatch) swatch.style.background = "transparent";
        if (text) text.textContent = "No slots";
    }

    dropdown.innerHTML = "";

    for (const slot of usable) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "custom-select-option";
        if (selected && slot.index === selected.index) btn.classList.add("selected");
        if (!isSlotEnabled(slot)) btn.classList.add("inactive-slot");

        const hex = slotHex(slot) ?? "#00000000";
        btn.appendChild(makeSwatchEl(hex, { muted: !isSlotEnabled(slot) }));

        const label = document.createElement("span");
        label.className = "cs-text";
        label.textContent =
            `${slot.runtimeName} · ${describeColorName(slotRgba(slot))}`;

        const value = document.createElement("span");
        value.className = "cs-value";
        value.textContent = hex;

        btn.append(label, value);
        btn.addEventListener("click", () => {
            dropdown.classList.add("hidden");
            trigger.classList.remove("open");
            onSelect(slot.index);
        });
        dropdown.appendChild(btn);
    }

    trigger.onclick = e => {
        e.stopPropagation();
        const open = dropdown.classList.toggle("hidden") === false;
        trigger.classList.toggle("open", open);
    };
}

function buildTargetSlotList(container, {
    slots,
    selectedIndexes,
    onChange,
}) {
    if (!container) return;
    container.innerHTML = "";

    for (const slot of slots) {
        const label = document.createElement("label");
        label.className = "target-slot-item";
        if (!isSlotEnabled(slot)) label.classList.add("inactive-slot");

        const check = document.createElement("input");
        check.type = "checkbox";
        check.checked = selectedIndexes.includes(slot.index);
        check.addEventListener("change", () => {
            const next = new Set(selectedIndexes);
            if (check.checked) next.add(slot.index);
            else next.delete(slot.index);
            onChange([...next].sort((a, b) => a - b));
        });

        const hex = slotHex(slot) ?? "#00000000";
        const swatch = document.createElement("span");
        swatch.className = "target-slot-swatch";
        swatch.style.background = hex;

        const text = document.createElement("span");
        text.className = "target-slot-text";
        text.innerHTML =
            `<strong>${slot.runtimeName}</strong>`
            + `<small>${describeColorName(slotRgba(slot))} · ${hex}</small>`;

        label.append(check, swatch, text);
        container.appendChild(label);
    }
}

function buildCmdCheckList(container, {
    selectedIndexes,
    onChange,
    filter = () => true,
}) {
    if (!container) return;
    container.innerHTML = "";

    const candidates = state.cmdEntries
        .map((cmd, index) => ({ cmd, index }))
        .filter(({ cmd, index }) => filter(cmd, index));

    if (!candidates.length) {
        const empty = document.createElement("p");
        empty.className = "muted-inline sync-empty-note";
        empty.textContent = "No matching CMD palettes loaded.";
        container.appendChild(empty);
        return;
    }

    candidates.forEach(({ cmd, index }) => {
        const label = document.createElement("label");
        label.className = "target-cmd-item";

        const check = document.createElement("input");
        check.type = "checkbox";
        check.checked = selectedIndexes.includes(index);
        check.addEventListener("change", () => {
            const next = new Set(selectedIndexes);
            if (check.checked) next.add(index);
            else next.delete(index);
            onChange([...next].sort((a, b) => a - b));
        });

        const text = document.createElement("span");
        text.textContent = `${cmdShortName(cmd)}: ${cmd.file.name}`;

        label.append(check, text);
        container.appendChild(label);
    });
}

function renderDuplicateSourceDropdown() {
    const select = duplicateSourceCmdSelect;
    if (!select) return;

    const candidates = listDuplicatePaletteSourceIndexes();
    const stepper = ensureActiveCmdStepper(select, {
        label: "source palette",
        onStep: stepDuplicateSource,
    });

    const trigger = select.querySelector(".custom-select-trigger");
    const dropdown = select.querySelector(".custom-select-dropdown");
    const text = trigger?.querySelector(".cs-text");
    if (!trigger || !dropdown) return;

    const selected = candidates.find(({ index }) => index === state.paletteDuplicate.sourceCmdIndex)
        || candidates.find(({ cmd }) => (
            cmd.metadata.variant === "standard"
            && cmd.metadata.paletteNumber === 1
        ))
        || candidates[0]
        || null;

    if (selected && selected.index !== state.paletteDuplicate.sourceCmdIndex) {
        state.paletteDuplicate.sourceCmdIndex = selected.index;
    }

    trigger.disabled = !selected;
    trigger.setAttribute("aria-expanded", "false");
    trigger.classList.remove("open");
    if (text) text.textContent = selected ? cmdDisplayName(selected.cmd) : "No source palettes loaded";

    const previous = stepper?.querySelector(".active-cmd-step-previous");
    const next = stepper?.querySelector(".active-cmd-step-next");
    const selectedPosition = selected
        ? candidates.findIndex(({ index }) => index === selected.index)
        : -1;
    const canStep = candidates.length > 1 && selectedPosition >= 0;
    if (previous) {
        previous.disabled = !canStep;
        const previousCandidate = canStep
            ? candidates[(selectedPosition - 1 + candidates.length) % candidates.length]
            : null;
        previous.title = previousCandidate
            ? `Previous: ${cmdDisplayName(previousCandidate.cmd)}`
            : "Previous source palette";
    }
    if (next) {
        next.disabled = !canStep;
        const nextCandidate = canStep
            ? candidates[(selectedPosition + 1) % candidates.length]
            : null;
        next.title = nextCandidate
            ? `Next: ${cmdDisplayName(nextCandidate.cmd)}`
            : "Next source palette";
    }

    dropdown.innerHTML = "";
    for (const candidate of candidates) {
        const option = document.createElement("button");
        option.type = "button";
        option.className = "custom-select-option";
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", String(candidate.index === state.paletteDuplicate.sourceCmdIndex));
        option.textContent = cmdDisplayName(candidate.cmd);
        if (candidate.index === state.paletteDuplicate.sourceCmdIndex) option.classList.add("selected");
        option.addEventListener("click", () => {
            state.paletteDuplicate.sourceCmdIndex = candidate.index;
            state.paletteDuplicate.targetCmdIndexes = listDuplicatePaletteTargetIndexes(candidate.index);
            dropdown.classList.add("hidden");
            trigger.classList.remove("open");
            trigger.setAttribute("aria-expanded", "false");
            renderSyncPanels();
        });
        dropdown.appendChild(option);
    }

    trigger.onclick = event => {
        event.stopPropagation();
        const open = dropdown.classList.toggle("hidden") === false;
        trigger.classList.toggle("open", open);
        trigger.setAttribute("aria-expanded", String(open));
    };
}

function renderDuplicateScopeList() {
    const source = duplicatePaletteSource();
    renderMaterialSlotPicker(duplicateScopeList, {
        cmd: source,
        selectedKeys: duplicateScopeKeys(source) ?? new Set(),
        expandedMaterials: duplicateScopeState.expandedMaterials,
        emptyMessage: "Select a source palette to choose the colors to copy.",
        isSlotSelectable: color => isSlotEditable(color),
        describeSlot: (color, selectable) => {
            if (!selectable) return "Not editable";
            const value = `${describeColorName(slotRgba(color))} · ${slotHex(color) ?? "#00000000"}`;
            return isSlotEnabled(color) ? value : `${value} · Inactive`;
        },
        countLabel: (selected, total) => `${selected}/${total} slots`,
        emptyCountLabel: "No copyable slots",
        onToggle: (entries, checked) => {
            state.paletteDuplicate.scopeSlots = toggleMaterialSlotSelection(
                state.paletteDuplicate.scopeSlots,
                entries,
                checked,
            );
            renderSyncPanels();
        },
        onExpandedChange: renderDuplicateScopeList,
    });
}

function stepDuplicateSource(delta) {
    const candidates = listDuplicatePaletteSourceIndexes();
    if (candidates.length < 2) return;

    const currentPosition = candidates.findIndex(({ index }) => (
        index === state.paletteDuplicate.sourceCmdIndex
    ));
    const nextPosition = currentPosition < 0
        ? 0
        : (currentPosition + delta + candidates.length) % candidates.length;
    const next = candidates[nextPosition];
    state.paletteDuplicate.sourceCmdIndex = next.index;
    state.paletteDuplicate.targetCmdIndexes = listDuplicatePaletteTargetIndexes(next.index);
    renderSyncPanels();
}

function getCommonColorsForCmd(cmdEntry, limit = 4) {
    if (!cmdEntry?.colorClusters) return [];

    // SF6 placeholder / "nothing selected" gray — not a real palette color.
    const IGNORED_COMMON_HEX = new Set([
        "#BABABAFF",
        "#BBBBBBFF",
    ]);

    const counts = new Map();

    for (const cluster of cmdEntry.colorClusters) {
        for (const slot of cluster.colors ?? []) {
            if (!isSlotEditable(slot)) continue;
            if (!isSlotEnabled(slot)) continue;
            const hex = slotHex(slot);
            if (!hex) continue;
            if (IGNORED_COMMON_HEX.has(hex.toUpperCase())) continue;
            const entry = counts.get(hex) ?? {
                hex,
                rgba: slotRgba(slot),
                count: 0,
                name: describeColorName(slotRgba(slot)),
            };
            entry.count += 1;
            counts.set(hex, entry);
        }
    }

    return [...counts.values()]
        .sort((a, b) => {
            if (b.count !== a.count) return b.count - a.count;
            return a.hex.localeCompare(b.hex);
        })
        .slice(0, limit);
}

async function copyHexToClipboard(hex) {
    const text = String(hex || "").toUpperCase();
    if (!text) return false;

    try {
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch {
        // fall through
    }

    try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        return ok;
    } catch {
        return false;
    }
}

function renderCommonPaletteInto(container, colors) {
    if (!container) return;
    container.innerHTML = "";

    if (!colors.length) {
        const empty = document.createElement("span");
        empty.className = "common-palette-empty";
        empty.textContent = "No colors yet";
        container.appendChild(empty);
        return;
    }

    for (const color of colors) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "common-palette-swatch";
        btn.style.background = color.hex;
        btn.title = `${color.hex} · ${color.name} · ${color.count}× · click to copy`;
        btn.setAttribute(
            "aria-label",
            `Copy ${color.hex}, ${color.name}, used ${color.count} times`,
        );

        const tip = document.createElement("span");
        tip.className = "common-palette-tooltip";
        tip.textContent = color.hex;

        btn.appendChild(tip);

        btn.addEventListener("click", async () => {
            const ok = await copyHexToClipboard(color.hex);
            btn.classList.add(ok ? "copied" : "copy-failed");
            tip.textContent = ok ? "Copied" : "Copy failed";
            setTimeout(() => {
                btn.classList.remove("copied", "copy-failed");
                tip.textContent = color.hex;
            }, 900);
        });

        container.appendChild(btn);
    }
}

function renderCommonPalettes() {
    const cmd = state.cmdEntries[state.activeCmdIndex];
    const colors = cmd ? getCommonColorsForCmd(cmd, 4) : [];

    document.querySelectorAll("[data-common-palette]").forEach(root => {
        const host = root.querySelector("[data-common-palette-swatches]") || root;
        renderCommonPaletteInto(host, colors);
        root.classList.toggle("is-empty", colors.length === 0);
    });
}

function renderSyncPanels() {
    scheduleMaterialPreview();
    if (!state.cmdEntries.length) return;

    const activeCmd = state.cmdEntries[state.activeCmdIndex] ?? state.cmdEntries[0];

    // mode tabs
    document.querySelectorAll("[data-sync-mode]").forEach(btn => {
        btn.classList.toggle("active", btn.dataset.syncMode === state.syncMode);
    });
    document.querySelector("#color-sync-pane")
        ?.classList.toggle("hidden", state.syncMode !== "color");
    document.querySelector("#pattern-sync-pane")
        ?.classList.toggle("hidden", state.syncMode !== "pattern");
    document.querySelector("#duplicate-palette-pane")
        ?.classList.toggle("hidden", state.syncMode !== "duplicate");

    // ---- Color Sync (active CMD only)
    const cs = state.colorSync;
    renderActiveCmdDropdown(colorSyncActiveCmdSelect);
    renderActiveCmdDropdown(patternSyncActiveCmdSelect);
    renderActiveCmdDropdown(replaceActiveCmdSelect);

    renderCommonPalettes();

    cs.sourceMaterial = buildMaterialDropdown(
        document.querySelector("#color-source-material"),
        {
            selectedName: cs.sourceMaterial,
            onSelect: name => {
                cs.sourceMaterial = name;
                cs.sourceSlotIndex = firstEnabledSlotIndex(listSlots(activeCmd, name));
                renderSyncPanels();
            },
        },
    ) ?? cs.sourceMaterial;

    cs.targetMaterial = buildMaterialDropdown(
        document.querySelector("#color-target-material"),
        {
            selectedName: cs.targetMaterial,
            onSelect: name => {
                cs.targetMaterial = name;
                cs.targetSlotIndexes = [];
                renderSyncPanels();
            },
        },
    ) ?? cs.targetMaterial;

    const colorSourceSlots = listSlots(activeCmd, cs.sourceMaterial);
    if (!colorSourceSlots.some(s => s.index === cs.sourceSlotIndex)) {
        cs.sourceSlotIndex = firstEnabledSlotIndex(colorSourceSlots);
    }

    buildSlotDropdown(document.querySelector("#color-source-slot"), {
        slots: colorSourceSlots,
        selectedIndex: cs.sourceSlotIndex,
        onSelect: index => {
            cs.sourceSlotIndex = index;
            renderSyncPanels();
        },
    });

    // live source swatch + hex
    const srcSlot = getColorSlot(activeCmd, cs.sourceMaterial, cs.sourceSlotIndex);
    const srcHex = slotHex(srcSlot) ?? "#000000FF";
    const srcPicker = document.querySelector("#color-source-color-picker");
    const srcHexInput = document.querySelector("#color-source-color-hex");
    if (srcPicker) {
        srcPicker.style.background = srcHex;
        srcPicker.disabled = !isSlotEditable(srcSlot) || !isSlotEnabled(srcSlot);
    }
    if (srcHexInput) {
        srcHexInput.value = srcHex;
        srcHexInput.disabled = !isSlotEditable(srcSlot) || !isSlotEnabled(srcSlot);
    }

    const colorTargetSlots = listSlots(activeCmd, cs.targetMaterial);
    cs.targetSlotIndexes = cs.targetSlotIndexes.filter(i =>
        colorTargetSlots.some(s => s.index === i),
    );

    buildTargetSlotList(document.querySelector("#color-target-slots"), {
        slots: colorTargetSlots,
        selectedIndexes: cs.targetSlotIndexes,
        onChange: indexes => {
            cs.targetSlotIndexes = indexes;
        },
    });

    // ---- Pattern Sync
    const ps = state.patternSync;
    ps.sourceMaterial = buildMaterialDropdown(
        document.querySelector("#pattern-source-material"),
        {
            selectedName: ps.sourceMaterial,
            onSelect: name => {
                ps.sourceMaterial = name;
                ps.sourceSlotIndex = firstEnabledSlotIndex(listSlots(activeCmd, name));
                renderSyncPanels();
            },
        },
    ) ?? ps.sourceMaterial;

    ps.targetMaterial = buildMaterialDropdown(
        document.querySelector("#pattern-target-material"),
        {
            selectedName: ps.targetMaterial,
            onSelect: name => {
                ps.targetMaterial = name;
                ps.targetSlotIndexes = [];
                renderSyncPanels();
            },
        },
    ) ?? ps.targetMaterial;

    // Pattern Sync's mapping is shared, but its controls should describe the
    // active CMD currently shown to the user. Using the first loaded CMD here
    // made the selector swatch disagree with the active-CMD color preview.
    const patternSourceSlots = listSlots(activeCmd, ps.sourceMaterial);
    if (!patternSourceSlots.some(s => s.index === ps.sourceSlotIndex)) {
        ps.sourceSlotIndex = firstEnabledSlotIndex(patternSourceSlots);
    }

    buildSlotDropdown(document.querySelector("#pattern-source-slot"), {
        slots: patternSourceSlots,
        selectedIndex: ps.sourceSlotIndex,
        onSelect: index => {
            ps.sourceSlotIndex = index;
            renderSyncPanels();
        },
    });

    // pattern source preview uses active CMD values when possible
    const patternPreviewCmd = activeCmd;
    const pSrc = getColorSlot(
        patternPreviewCmd,
        ps.sourceMaterial,
        ps.sourceSlotIndex,
    );
    const pHex = slotHex(pSrc) ?? "#000000FF";
    const pPicker = document.querySelector("#pattern-source-color-picker");
    const pHexInput = document.querySelector("#pattern-source-color-hex");
    if (pPicker) pPicker.style.background = pHex;
    if (pHexInput) pHexInput.value = pHex;

    const patternNote = document.querySelector("#pattern-source-note");
    if (patternNote) {
        patternNote.textContent =
            "This CMD provides the controls and preview. Each selected CMD uses its own color from this material/slot.";
    }

    const patternTargetSlots = listSlots(activeCmd, ps.targetMaterial);
    ps.targetSlotIndexes = ps.targetSlotIndexes.filter(i =>
        patternTargetSlots.some(s => s.index === i),
    );

    buildTargetSlotList(document.querySelector("#pattern-target-slots"), {
        slots: patternTargetSlots,
        selectedIndexes: ps.targetSlotIndexes,
        onChange: indexes => {
            ps.targetSlotIndexes = indexes;
        },
    });

    ps.targetCmdIndexes = ps.targetCmdIndexes.filter(i =>
        i >= 0 && i < state.cmdEntries.length,
    );
    if (ps.targetCmdIndexes.length === 0) {
        ps.targetCmdIndexes = state.cmdEntries.map((_, i) => i);
    }

    buildCmdCheckList(document.querySelector("#pattern-target-cmds"), {
        selectedIndexes: ps.targetCmdIndexes,
        onChange: indexes => {
            ps.targetCmdIndexes = indexes;
        },
    });

    // ---- Duplicate Palette
    renderDuplicateSourceDropdown();
    const duplicate = state.paletteDuplicate;
    const duplicateSource = state.cmdEntries[duplicate.sourceCmdIndex];
    const duplicateTargetIndexes = listDuplicatePaletteTargetIndexes(duplicate.sourceCmdIndex);
    duplicate.targetCmdIndexes = duplicate.targetCmdIndexes.filter(index => duplicateTargetIndexes.includes(index));

    const duplicateNote = document.querySelector("#duplicate-palette-note");
    if (duplicateNote) {
        if (!duplicateSource) {
            duplicateNote.textContent = "Load a standard, EX, or DX palette as the source, then choose target palettes.";
        } else {
            duplicateNote.textContent = "Copies matching material colors and Enable states into the selected palettes.";
        }
    }

    buildCmdCheckList(document.querySelector("#duplicate-target-cmds"), {
        selectedIndexes: duplicate.targetCmdIndexes,
        filter: (cmd, index) => duplicateTargetIndexes.includes(index),
        onChange: indexes => {
            duplicate.targetCmdIndexes = indexes;
        },
    });

    document.querySelectorAll("input[name='duplicate-scope-mode']").forEach(input => {
        input.checked = input.value === duplicate.scopeMode;
        input.disabled = !duplicateSource;
    });

    const scopeSelected = duplicate.scopeMode === "selected";
    const scopeKeys = duplicateScopeKeys(duplicateSource);
    const scopeCount = scopeKeys?.size ?? 0;
    const copyableCount = listDuplicateScopeSlots(duplicateSource).length;
    if (duplicateScopeSummary) {
        duplicateScopeSummary.textContent = scopeSelected
            ? `${scopeCount} of ${copyableCount} slot${copyableCount === 1 ? "" : "s"} selected from ${duplicateSource ? cmdDisplayName(duplicateSource) : "the source palette"}`
            : `All ${copyableCount} copyable slot${copyableCount === 1 ? "" : "s"} in the source palette`;
    }
    duplicateScopeList?.classList.toggle("hidden", !scopeSelected || !duplicateSource);
    if (duplicateScopeSelectAll) duplicateScopeSelectAll.disabled = !scopeSelected || !duplicateSource;
    if (duplicateScopeSelectNone) duplicateScopeSelectNone.disabled = !scopeSelected || scopeCount === 0;
    if (scopeSelected && duplicateSource) renderDuplicateScopeList();

    const duplicateButton = document.querySelector("#apply-duplicate-palette");
    if (duplicateButton) {
        duplicateButton.disabled = !duplicateSource
            || duplicate.targetCmdIndexes.length === 0
            || (scopeSelected && scopeCount === 0);
    }
    renderDuplicateUndoButton();
}


// ============================================================
// @anchor events-boot
// EVENTS
// ============================================================

function bindDropZone(zone, onFiles) {
    if (!zone) return;

    zone.addEventListener("click", () => {
        const input = zone.querySelector('input[type="file"]') || fileInput;
        input?.click();
    });

    zone.addEventListener("dragover", e => {
        e.preventDefault();
        zone.classList.add("dragover");
    });

    zone.addEventListener("dragleave", () => {
        zone.classList.remove("dragover");
    });

    zone.addEventListener("drop", async e => {
        e.preventDefault();
        zone.classList.remove("dragover");
        const files = e.dataTransfer?.files;
        if (files?.length) await onFiles(files);
    });
}

async function handleSelectedFiles(files) {
    const incoming = Array.from(files || []);
    const zipFiles = incoming.filter(file => /\.zip$/i.test(file.name));
    if (zipFiles.length) {
        if (zipFiles.length !== 1 || incoming.length !== 1) {
            throw new Error("Load one mod ZIP at a time; CMD files can still be selected together.");
        }
        await handleModZip(zipFiles[0]);
        return;
    }
    // A fresh CMD-only set should not accidentally carry an unrelated archive.
    if (!state.cmdEntries.length) {
        state.importedMod = null;
        // A ZIP's own backups no longer apply: back to the user's saved choice.
        if (includeColorBackupsInput) includeColorBackupsInput.checked = colorBackupsPreference;
        if (zipFileNameInput) zipFileNameInput.value = "";
        hideStatus(colorStateStatus);
        updateZipFileNameField();
    }
    await handleFiles(incoming);
    const mdfRefresh = await refreshDiscoveredCustomMaterials();
    if (mdfRefresh?.fallbackWarning) {
        showStatus(parserStatus, "warn", `CMDs loaded.${mdfRefresh.fallbackWarning}`);
        revealStatus(parserStatus);
    }
}

function bindUi() {
    initializeHexActionButtons();
    colorStringGenerateBtn?.addEventListener("click", () => {
        try { generateColorString(); } catch (error) { showStatus(colorStringStatus, "bad", error.message); }
    });
    colorStringCopyBtn?.addEventListener("click", async () => {
        let result;
        try { result = generateColorString(); }
        catch (error) { showStatus(colorStringStatus, "bad", error.message); return; }
        const snapshot = colorStringExport;
        try {
            await navigator.clipboard.writeText(result.text);
            if (colorStringExport !== snapshot) return;
            showStatus(colorStringStatus, result.skippedSlots ? "warn" : "good",
                `Copied ${result.slotCount} active color slot${result.slotCount === 1 ? "" : "s"}. Paste the string into Import Freecam Colors and preview it for your chosen CMD.`);
        } catch {
            if (colorStringExport !== snapshot) return;
            showStatus(colorStringStatus, "warn", "Clipboard access is unavailable. The current export is selected below; copy it with Ctrl+C.");
            colorStringOutput.focus();
            colorStringOutput.select();
        }
    });
    freecamInput?.addEventListener("input", () => { resetFreecamPreview(); hideStatus(freecamStatus); });
    freecamPreviewBtn?.addEventListener("click", () => {
        try { previewFreecamColors(); } catch (error) { showStatus(freecamStatus, "bad", error.message); }
    });
    freecamApplyBtn?.addEventListener("click", () => {
        try { applyFreecamColors(); } catch (error) { showStatus(freecamStatus, "bad", error.message); }
    });
    freecamUndoBtn?.addEventListener("click", () => {
        try { undoFreecamColors(); } catch (error) { showStatus(freecamStatus, "bad", error.message); }
    });
    freecamPasteBtn?.addEventListener("click", async () => {
        try {
            const text = await navigator.clipboard.readText();
            resetFreecamPreview();
            freecamInput.value = text;
            previewFreecamColors();
        } catch (error) {
            showStatus(freecamStatus, "warn", `Paste with Ctrl+V in the text box if clipboard access is unavailable. ${error.message}`);
            freecamInput.focus();
        }
    });
    freecamFileBtn?.addEventListener("click", () => freecamFileInput.click());
    freecamFileInput?.addEventListener("change", async () => {
        const file = freecamFileInput.files?.[0];
        if (!file) return;
        try {
            if (file.size > MAX_FREECAM_COLOR_BYTES) throw new Error("Freecam color imports are limited to 1 MiB.");
            const text = await file.text();
            resetFreecamPreview();
            freecamInput.value = text;
            previewFreecamColors();
        } catch (error) { showStatus(freecamStatus, "bad", error.message); }
        finally { freecamFileInput.value = ""; }
    });
    modTargetCancel?.addEventListener("click", () => modTargetDialog?.close(""));
    if ("indexedDB" in window) {
        colorLibraryOptions?.classList.remove("hidden");
    }
    forgetColorLibraryButton?.addEventListener("click", async () => {
        try {
            await forgetRememberedColorLibrary();
            state.rememberedColorLibraryFile = null;
            if (rememberColorLibraryInput) rememberColorLibraryInput.checked = false;
            forgetColorLibraryButton.classList.add("hidden");
        } catch (error) {
            console.error(error);
            showColorLibraryError(error);
        }
    });
    const chooseColorLibrary = async () => {
        try {
            if (!rememberColorLibraryInput?.checked) {
                colorLibraryInput?.click();
                return;
            }
            const cachedFile = state.rememberedColorLibraryFile
                || await getRememberedColorLibraryFile().catch(() => null);
            if (cachedFile) {
                state.rememberedColorLibraryFile = cachedFile;
                await loadCmdsFromColorLibrary(cachedFile);
                return;
            }
            colorLibraryInput?.click();
        } catch (error) {
            if (error?.name === "AbortError") return;
            console.error(error);
            showColorLibraryError(error);
        }
    };
    colorLibraryDropZone?.addEventListener("click", event => {
        if (event.target === colorLibraryInput || event.target.closest("a")) return;
        chooseColorLibrary();
    });
    colorLibraryDropZone?.addEventListener("keydown", event => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        chooseColorLibrary();
    });
    colorLibraryInput?.addEventListener("change", async () => {
        const file = colorLibraryInput.files?.[0];
        if (!file) return;
        try {
            await loadCmdsFromColorLibrary(file);
            if (rememberColorLibraryInput?.checked) {
                await rememberColorLibraryFile(file);
                state.rememberedColorLibraryFile = file;
                forgetColorLibraryButton?.classList.remove("hidden");
            }
        } catch (error) {
            console.error(error);
            showColorLibraryError(error);
        } finally {
            colorLibraryInput.value = "";
        }
    });
    colorLibraryDropZone?.addEventListener("dragover", event => {
        event.preventDefault();
        colorLibraryDropZone.classList.add("dragover");
    });
    colorLibraryDropZone?.addEventListener("dragleave", () => {
        colorLibraryDropZone.classList.remove("dragover");
    });
    colorLibraryDropZone?.addEventListener("drop", async event => {
        event.preventDefault();
        colorLibraryDropZone.classList.remove("dragover");
        const file = event.dataTransfer?.files?.[0];
        if (!file) return;
        try {
            await loadCmdsFromColorLibrary(file);
            if (rememberColorLibraryInput?.checked) {
                await rememberColorLibraryFile(file);
                state.rememberedColorLibraryFile = file;
                forgetColorLibraryButton?.classList.remove("hidden");
            }
        } catch (error) {
            console.error(error);
            showColorLibraryError(error);
        }
    });
    bindDropZone(dropZone, async files => {
        try {
            await handleSelectedFiles(files);
        } catch (error) {
            if (error?.name === "AbortError") return;
            console.error(error);
            showStatus(parserStatus, "bad", error.message || String(error));
            parserPanel?.classList.remove("hidden");
            revealStatus(parserStatus);
        }
    });

    fileInput?.addEventListener("change", async () => {
        try {
            await handleSelectedFiles(fileInput.files);
        } catch (error) {
            if (error?.name === "AbortError") return;
            console.error(error);
            showStatus(parserStatus, "bad", error.message || String(error));
            parserPanel?.classList.remove("hidden");
            revealStatus(parserStatus);
        } finally {
            fileInput.value = "";
        }
    });

    fileList?.addEventListener("click", async e => {
        const button = e.target.closest("[data-unload-cmd]");
        if (button) await unloadCmd(Number(button.dataset.unloadCmd));
    });

    colorBackupList?.addEventListener("click", async event => {
        const button = event.target.closest("[data-restore-color-backup]");
        if (!button) return;
        button.disabled = true;
        hideStatus(colorBackupStatus);
        try {
            await restoreColorBackup(button.dataset.restoreColorBackup);
        } catch (error) {
            console.error(error);
            showStatus(colorBackupStatus, "bad", error.message || String(error));
        } finally {
            button.disabled = false;
        }
    });

    unloadAllCmdsBtn?.addEventListener("click", () => {
        unloadAllCmds();
    });

    const bindExportFolder = (kind, chooseButton, clearButton) => {
        chooseButton?.addEventListener("click", async () => {
            try {
                await chooseExportFolder(kind);
                await refreshExportDestinationUi();
            } catch (error) {
                if (error.name !== "AbortError") {
                    showStatus(buildStatus, "bad", error.message || String(error));
                }
            }
        });
        clearButton?.addEventListener("click", async () => {
            await clearExportFolder(kind);
            await refreshExportDestinationUi();
        });
    };
    bindExportFolder("cmd", chooseCmdExportFolderBtn, clearCmdExportFolderBtn);
    bindExportFolder("zip", chooseZipExportFolderBtn, clearZipExportFolderBtn);

    expandAllClustersBtn?.addEventListener("click", () => {
        state.colorClusters.forEach(cluster => state.openClusterNames.add(cluster.name));
        clusterInspector
            ?.querySelectorAll("details.cluster-card")
            .forEach(el => { el.open = true; });
    });

    collapseAllClustersBtn?.addEventListener("click", () => {
        state.openClusterNames.clear();
        clusterInspector
            ?.querySelectorAll("details.cluster-card")
            .forEach(el => { el.open = false; });
    });

    saveCmdInspectorBtn?.addEventListener("click", () => {
        state.surpriseSnapshots.clear();
        state.inspectorDirty = false;
        updateInspectorDirtyUi();
        showStatus(parserStatus, "good", "Color edits kept in working buffers.");
    });

    discardCmdInspectorBtn?.addEventListener("click", () => {
        const cmd = state.cmdEntries[state.activeCmdIndex];
        if (!cmd) return;
        if (cmd.metadata.variant === "standard" && cmd.metadata.paletteNumber === 1) revertMaterialDefaults();

        const baseline = cmd.semanticBaselineBuffer ?? cmd.originalBuffer;
        new Uint8Array(cmd.workingBuffer).set(new Uint8Array(baseline));
        for (const cluster of cmd.colorClusters) {
            for (const color of cmdColorSlots(cluster)) {
                const offset = color.color?.absoluteOffset;
                if (!Number.isInteger(offset)) continue;
                updateColorModelAtOffset(
                    cmd,
                    offset,
                    rgbaAtOffset(baseline, offset),
                );
                const enabled = enabledAtOffset(baseline, color.enable?.absoluteOffset, color.enable?.byteLength);
                if (enabled !== null) {
                    color.enabled = enabled;
                    color.enable.value = enabled;
                }
            }
        }
        syncSurfaceModels(cmd.workingBuffer, cmd.colorClusters);

        state.inspectorDirty = false;
        state.surpriseSnapshots.delete(cmd);
        updateInspectorDirtyUi();
        renderColorClusters(cmd.colorClusters);
        renderCurrentChanges();
        renderSyncPanels();
        updateExportButtons();
    });

    document.querySelectorAll("[data-sync-mode]").forEach(btn => {
        btn.addEventListener("click", () => {
            state.syncMode = btn.dataset.syncMode;
            renderSyncPanels();
        });
    });

    document.querySelector("#color-target-select-all")
        ?.addEventListener("click", () => {
            const cmd = state.cmdEntries[state.activeCmdIndex];
            const slots = listSlots(cmd, state.colorSync.targetMaterial);
            state.colorSync.targetSlotIndexes = slots.map(s => s.index);
            renderSyncPanels();
        });

    document.querySelector("#color-target-select-none")
        ?.addEventListener("click", () => {
            state.colorSync.targetSlotIndexes = [];
            renderSyncPanels();
        });

    document.querySelector("#pattern-target-select-all")
        ?.addEventListener("click", () => {
            const slots = listSlots(
                state.cmdEntries[state.activeCmdIndex] ?? state.cmdEntries[0],
                state.patternSync.targetMaterial,
            );
            state.patternSync.targetSlotIndexes = slots.map(s => s.index);
            renderSyncPanels();
        });

    document.querySelector("#pattern-target-select-none")
        ?.addEventListener("click", () => {
            state.patternSync.targetSlotIndexes = [];
            renderSyncPanels();
        });

    document.querySelector("#pattern-cmd-select-all")
        ?.addEventListener("click", () => {
            state.patternSync.targetCmdIndexes = state.cmdEntries.map((_, i) => i);
            renderSyncPanels();
        });

    document.querySelector("#pattern-cmd-select-none")
        ?.addEventListener("click", () => {
            state.patternSync.targetCmdIndexes = [];
            renderSyncPanels();
        });

    document.querySelector("#duplicate-target-select-all")
        ?.addEventListener("click", () => {
            state.paletteDuplicate.targetCmdIndexes = listDuplicatePaletteTargetIndexes(
                state.paletteDuplicate.sourceCmdIndex,
            );
            renderSyncPanels();
        });

    document.querySelector("#duplicate-target-select-none")
        ?.addEventListener("click", () => {
            state.paletteDuplicate.targetCmdIndexes = [];
            renderSyncPanels();
        });

    document.querySelectorAll("input[name='duplicate-scope-mode']").forEach(input => {
        input.addEventListener("change", () => {
            if (!input.checked) return;
            state.paletteDuplicate.scopeMode = input.value === "selected" ? "selected" : "all";
            renderSyncPanels();
        });
    });

    duplicateScopeSelectAll?.addEventListener("click", () => {
        state.paletteDuplicate.scopeSlots = listDuplicateScopeSlots();
        renderSyncPanels();
    });

    duplicateScopeSelectNone?.addEventListener("click", () => {
        state.paletteDuplicate.scopeSlots = [];
        renderSyncPanels();
    });

    // source color edit (color sync only — writes active CMD source slot)
    document.querySelector("#color-source-color-hex")
        ?.addEventListener("change", e => {
            const rgba = parseRgbaHex(e.target.value);
            if (!rgba) {
                e.target.classList.add("invalid");
                return;
            }
            e.target.classList.remove("invalid");
            const cmd = state.cmdEntries[state.activeCmdIndex];
            const slot = getColorSlot(cmd, state.colorSync.sourceMaterial, state.colorSync.sourceSlotIndex);
            if (!isSlotEditable(slot)) return;
            const ok = setCmdColorSlot(cmd, state.colorSync.sourceMaterial, state.colorSync.sourceSlotIndex, rgba, { forceEnable: true });
            if (!ok) return;
            state.inspectorDirty = true;
            updateInspectorDirtyUi();
            renderColorClusters(cmd.colorClusters);
            renderCurrentChanges();
            renderSyncPanels();
            updateExportButtons();
        });

    document.querySelector("#color-source-color-picker")
        ?.addEventListener("click", e => {
            const cmd = state.cmdEntries[state.activeCmdIndex];
            const slot = getColorSlot(
                cmd,
                state.colorSync.sourceMaterial,
                state.colorSync.sourceSlotIndex,
            );
            if (!isSlotEditable(slot) || !isSlotEnabled(slot)) return;

            openCustomColorPicker(e.currentTarget, slotRgba(slot), rgba => {
                setCmdColorSlot(cmd, state.colorSync.sourceMaterial, state.colorSync.sourceSlotIndex, rgba, { forceEnable: true });
                state.inspectorDirty = true;
                updateInspectorDirtyUi();
                const hex = rgbaToHexString(rgba);
                const sourceHex = document.querySelector("#color-source-color-hex");
                const sourcePicker = document.querySelector("#color-source-color-picker");
                if (sourceHex) sourceHex.value = hex;
                if (sourcePicker) sourcePicker.style.background = hex;
                updateExportButtons();
            }, () => {
                renderColorClusters(cmd.colorClusters);
                renderCurrentChanges();
                renderSyncPanels();
            }, {
                originalRgba: rgbaAtOffset(
                    cmd.semanticBaselineBuffer ?? cmd.originalBuffer,
                    slot.color.absoluteOffset,
                ),
            });
        });

    for (const [selector, target] of [
        ["#color-sync-copy-surface", state.colorSync],
        ["#pattern-sync-copy-surface", state.patternSync],
        ["#duplicate-copy-surface", state.paletteDuplicate],
    ]) {
        const input = document.querySelector(selector);
        if (!input) continue;
        input.checked = target.copySurface;
        input.addEventListener("change", () => { target.copySurface = input.checked; });
    }

    document.querySelector("#apply-color-sync")
        ?.addEventListener("click", () => {
            try {
                const result = applyColorSync();
                const n = result.filter(r => r.changed).length;
                showStatus(
                    applyStatus,
                    "good",
                    `Color Sync applied ${n} slot write${n === 1 ? "" : "s"} on ${cmdDisplayName(state.cmdEntries[state.activeCmdIndex])}.`
                    + surfaceCopyMessage(
                        result.reduce((total, r) => total + (r.surfaceChanged ?? 0), 0),
                        result.reduce((total, r) => total + (r.surfaceSkipped ?? 0), 0),
                        state.colorSync.copySurface,
                    ),
                );
            } catch (error) {
                console.error(error);
                showStatus(applyStatus, "bad", error.message || String(error));
            }
        });

    document.querySelector("#apply-pattern-sync")
        ?.addEventListener("click", () => {
            try {
                const { applied, skippedDisabled, results, surfaceChanged, surfaceSkipped } = applyPatternSync();
                const files = results.filter(r => r.status === "applied").length;
                let msg =
                    `Pattern Sync updated ${applied} slot write${applied === 1 ? "" : "s"}`
                    + ` across ${files} CMD${files === 1 ? "" : "s"}.`;
                if (skippedDisabled) {
                    msg += ` Skipped ${skippedDisabled} inactive source${skippedDisabled === 1 ? "" : "s"}.`;
                }
                msg += surfaceCopyMessage(surfaceChanged, surfaceSkipped, state.patternSync.copySurface);
                showStatus(applyStatus, "good", msg);
            } catch (error) {
                console.error(error);
                showStatus(applyStatus, "bad", error.message || String(error));
            }
        });

    document.querySelector("#apply-duplicate-palette")
        ?.addEventListener("click", () => {
            try {
                const result = applyPaletteDuplicate();
                let message =
                    `Duplicate Palette copied ${result.copied} slot${result.copied === 1 ? "" : "s"}`
                    + ` across ${result.targets} target palette${result.targets === 1 ? "" : "s"}.`;
                if (result.missingMaterials || result.missingSlots) {
                    message += ` Skipped ${result.missingMaterials + result.missingSlots} unmatched slot${result.missingMaterials + result.missingSlots === 1 ? "" : "s"}.`;
                }
                if (result.enableSkipped) {
                    message += ` ${result.enableSkipped} Enable state${result.enableSkipped === 1 ? "" : "s"} could not be represented by the target structure.`;
                }
                message += surfaceCopyMessage(result.surfaceChanged, result.surfaceSkipped, state.paletteDuplicate.copySurface);
                showStatus(applyStatus, "good", message);
            } catch (error) {
                console.error(error);
                showStatus(applyStatus, "bad", error.message || String(error));
            }
        });

    duplicatePaletteUndoBtn?.addEventListener("click", () => {
        try {
            const result = undoLastPaletteDuplicate();
            if (!result.changed) {
                showStatus(applyStatus, "warn", "There is no Duplicate Palette operation to undo.");
                return;
            }
            showStatus(
                applyStatus,
                "good",
                `Undid Duplicate Palette and restored ${result.changed} slot${result.changed === 1 ? "" : "s"}`
                + ` across ${result.targets} target palette${result.targets === 1 ? "" : "s"}.`,
            );
        } catch (error) {
            console.error(error);
            showStatus(applyStatus, "bad", error.message || String(error));
        }
    });

    exportCmdButton?.addEventListener("click", async () => {
        try {
            showStatus(exportCmdStatus, "", "Exporting modified CMD files…");
            const exported = await exportModifiedCmdFiles();
            await refreshExportDestinationUi();
            showTemporaryStatus(
                exportCmdStatus,
                "good",
                describeCmdExport(exported),
            );
            revealExportStatus(exportCmdStatus);
        } catch (error) {
            console.error(error);
            showStatus(exportCmdStatus, "bad", error.message || String(error));
        }
    });

    const runZipBuild = async (colorsOnly = false) => {
        if (buildButton) buildButton.disabled = true;
        if (exportColorsZipButton) exportColorsZipButton.disabled = true;
        try {
            showStatus(buildStatus, "", colorsOnly ? "Building colors-only ZIP…" : "Building mod ZIP…");
            const result = await buildModZip({ colorsOnly });
            await refreshExportDestinationUi();
            showTemporaryStatus(
                buildStatus,
                "good",
                describeZipExport(result),
            );
            revealExportStatus(buildStatus);
        } catch (error) {
            console.error(error);
            showStatus(buildStatus, "bad", error.message || String(error));
        } finally {
            hideZipExportProgress();
            updateExportButtons();
        }
    };

    buildButton?.addEventListener("click", () => runZipBuild(false));
    exportColorsZipButton?.addEventListener("click", () => runZipBuild(true));

    saveColorStateBtn?.addEventListener("click", async () => {
        try {
            saveColorStateBtn.disabled = true;
            showStatus(colorStateStatus, "", "Saving current color state…");
            const result = await saveCurrentColorState();
            showTemporaryStatus(
                colorStateStatus,
                "good",
                `Saved ${result.commandCount} CMD file${result.commandCount === 1 ? "" : "s"}`
                + ` and ${result.slotCount} color slot${result.slotCount === 1 ? "" : "s"}`
                + ` to “${result.filename}” in browser downloads.`,
            );
            revealExportStatus(colorStateStatus);
        } catch (error) {
            console.error(error);
            showStatus(colorStateStatus, "bad", error.message || String(error));
        } finally {
            updateExportButtons();
        }
    });

    loadColorStateBtn?.addEventListener("click", () => colorStateFileInput?.click());
    colorStateFileInput?.addEventListener("change", async () => {
        const file = colorStateFileInput.files?.[0];
        if (!file) return;
        try {
            loadColorStateBtn.disabled = true;
            showStatus(colorStateStatus, "", `Loading “${file.name}”…`);
            const result = await loadColorStateFile(file);
            const status = result.changedSlots && !result.skippedSlots ? "good" : "warn";
            const skipped = result.skippedSlots
                ? ` ${result.skippedSlots} saved color${result.skippedSlots === 1 ? "" : "s"} never showed in game and ${result.skippedSlots === 1 ? "was" : "were"} left out. Pick ${result.skippedSlots === 1 ? "it" : "them"} again to use ${result.skippedSlots === 1 ? "it" : "them"}.`
                : "";
            const detail = result.changedSlots
                ? `Restored ${result.changedSlots} changed slot${result.changedSlots === 1 ? "" : "s"}.`
                : "The loaded colors already match this state.";
            showTemporaryStatus(
                colorStateStatus,
                status,
                `Loaded color state for ${result.commandCount} CMD file${result.commandCount === 1 ? "" : "s"}. ${detail}${skipped}`,
            );
            revealExportStatus(colorStateStatus);
        } catch (error) {
            console.error(error);
            showStatus(colorStateStatus, "bad", error.message || String(error));
        } finally {
            colorStateFileInput.value = "";
            updateExportButtons();
        }
    });

    revertAllChangesBtn?.addEventListener("click", () => {
        revertAllChanges();
    });

    // screenshot
    screenshotDropZone?.addEventListener("click", () => screenshotFileInput?.click());
    screenshotFileInput?.addEventListener("change", () => {
        const file = screenshotFileInput.files?.[0];
        if (file) setScreenshot(file);
        screenshotFileInput.value = "";
    });
    screenshotDropZone?.addEventListener("dragover", e => {
        e.preventDefault();
        screenshotDropZone.classList.add("dragover");
    });
    screenshotDropZone?.addEventListener("dragleave", () => {
        screenshotDropZone.classList.remove("dragover");
    });
    screenshotDropZone?.addEventListener("drop", e => {
        e.preventDefault();
        screenshotDropZone.classList.remove("dragover");
        const file = e.dataTransfer?.files?.[0];
        if (file) setScreenshot(file);
    });

    // reference viewer
    const stepReference = (delta) => {
        const total = state.referenceImages.length;
        if (total <= 0) return;
        state.referenceImageIndex =
            (state.referenceImageIndex + delta + total) % total;
        renderReferenceViewer();
    };

    const bindReferenceArrow = (button, delta) => {
        button?.addEventListener("pointerdown", (event) => {
            if (!event.isPrimary || event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            stepReference(delta);
        });
        button?.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();

            // Pointer activation already navigated on press; detail 0 preserves
            // keyboard and assistive-technology button activation.
            if (event.detail === 0) stepReference(delta);
        });
    };

    bindReferenceArrow(referenceViewerPrev, -1);
    bindReferenceArrow(referenceViewerNext, 1);
    window.addEventListener("keydown", (event) => {
        if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
        if (state.referenceMinimized || state.referenceImages.length < 2) return;

        const target = event.target;
        if (target instanceof HTMLElement && target.matches("input, textarea, select, [contenteditable='true']")) return;

        if (event.key === "ArrowLeft" || event.code === "ArrowLeft") {
            event.preventDefault();
            stepReference(-1);
        } else if (event.key === "ArrowRight" || event.code === "ArrowRight") {
            event.preventDefault();
            stepReference(1);
        }
    }, { capture: true });
    referenceViewerMinimize?.addEventListener("click", () => {
        state.referenceMinimized = true;
        saveUiState({ referenceMinimized: true });
        renderReferenceViewer();
    });
    referenceViewerRestore?.addEventListener("click", () => {
        state.referenceMinimized = false;
        saveUiState({ referenceMinimized: false });
        renderReferenceViewer();
    });
    referenceViewerAdd?.addEventListener("click", () => referenceImageInput?.click());
    referenceViewerAddUrl?.setAttribute("aria-expanded", "false");
    referenceViewerAddUrl?.addEventListener("click", () => {
        const opening = referenceViewerUrlForm?.classList.contains("hidden");
        if (!opening) {
            closeReferenceUrlForm();
            return;
        }
        referenceViewerUrlForm?.classList.remove("hidden");
        referenceViewerAddUrl.setAttribute("aria-expanded", "true");
        referenceViewerUrlInput?.focus();
    });
    referenceViewerUrlForm?.addEventListener("submit", async event => {
        event.preventDefault();
        if (!referenceViewerUrlInput || !referenceViewerUrlLoad) return;
        referenceViewerUrlLoad.disabled = true;
        if (referenceViewerUrlStatus) {
            referenceViewerUrlStatus.textContent = "Loading image...";
            referenceViewerUrlStatus.classList.remove("bad");
        }
        try {
            const url = await loadRemoteReferenceImage(referenceViewerUrlInput.value);
            const existingIndex = state.referenceImages.findIndex(image => image.src === url.href);
            if (existingIndex >= 0) {
                state.referenceImageIndex = existingIndex;
            } else {
                state.referenceImages.push({
                    src: url.href,
                    label: remoteReferenceLabel(url),
                    type: "remote",
                });
                state.referenceImageIndex = state.referenceImages.length - 1;
            }
            state.referenceMinimized = false;
            saveUiState({ referenceMinimized: false });
            referenceViewerUrlInput.value = "";
            closeReferenceUrlForm();
            renderReferenceViewer();
        } catch (error) {
            if (referenceViewerUrlStatus) {
                referenceViewerUrlStatus.textContent = error.message || String(error);
                referenceViewerUrlStatus.classList.add("bad");
            }
        } finally {
            referenceViewerUrlLoad.disabled = false;
        }
    });
    referenceViewerUrlInput?.addEventListener("keydown", event => {
        if (event.key === "Escape") {
            event.preventDefault();
            closeReferenceUrlForm();
            referenceViewerAddUrl?.focus();
        }
    });
    referenceImageInput?.addEventListener("change", async () => {
        const files = Array.from(referenceImageInput.files ?? []);
        for (const file of files) {
            const url = URL.createObjectURL(file);
            state.referenceImages.push({
                src: url,
                label: file.name,
                type: "custom",
            });
        }
        if (files.length) {
            state.referenceImageIndex = state.referenceImages.length - 1;
            state.referenceMinimized = false;
            saveUiState({ referenceMinimized: false });
            renderReferenceViewer();
        }
        referenceImageInput.value = "";
    });

    parsedDataDetails?.addEventListener("toggle", () => {
        saveUiState({ parsedDataOpen: parsedDataDetails.open });
        const hint = parsedDataDetails.querySelector(".collapsible-section-hint");
        if (hint) {
            hint.textContent = parsedDataDetails.open
                ? "click to collapse"
                : "click to expand";
        }
    });

    additionalFileOptions?.addEventListener("toggle", () => {
        saveUiState({ additionalFileOptionsOpen: additionalFileOptions.open });
        const hint = additionalFileOptions.querySelector(".collapsible-section-hint");
        if (hint) {
            hint.textContent = additionalFileOptions.open
                ? "click to collapse"
                : "click to expand";
        }
    });

    replaceDuplicateExportsInput?.addEventListener("change", () => {
        saveUiState({ replaceDuplicateExports: replaceDuplicateExportsInput.checked });
    });

    includeColorBackupsInput?.addEventListener("change", () => {
        colorBackupsPreference = includeColorBackupsInput.checked;
        saveUiState({ includeColorBackups: includeColorBackupsInput.checked });
    });

    includeUneditedColorsInput?.addEventListener("change", () => {
        saveUiState({ includeUneditedColors: includeUneditedColorsInput.checked });
        updateExportButtons();
    });

    document.querySelectorAll("[data-jump]").forEach(link => {
        link.addEventListener("click", event => {
            event.preventDefault();
            jumpToSelector(link.getAttribute("data-jump"));
        });
    });

    document.addEventListener("click", async event => {
        const button = event.target.closest(".hex-action-button");
        if (!button) return;
        event.stopPropagation();
        const input = button.closest(".hex-input-control")?.querySelector("input[type='text']");
        if (button.dataset.hexAction === "copy") await copyHexInput(input);
        else await pasteIntoHexInput(input);
    });

    document.addEventListener("click", () => {
        document.querySelectorAll(".custom-select-dropdown").forEach(el => {
            el.classList.add("hidden");
        });
        document.querySelectorAll(".custom-select-trigger.open").forEach(el => {
            el.classList.remove("open");
        });
    });

    bindSurpriseMenuEvents();
    bindSurfacePopover();
    bindColorPickerEvents();
    bindReplaceColorUi();
    bindReferenceViewerResize();
}

function setScreenshot(file, zipEntryName = null) {
    if (state.screenshotObjectUrl) {
        URL.revokeObjectURL(state.screenshotObjectUrl);
    }
    state.screenshotFile = file;
    state.screenshotZipName = zipEntryName
        || `${zipEntryDirectory(state.importedMod?.modinfoPath)}${screenshotZipEntryName(file)}`;
    state.screenshotObjectUrl = URL.createObjectURL(file);
    if (screenshotPreview) screenshotPreview.src = state.screenshotObjectUrl;
    screenshotPreviewWrap?.classList.remove("hidden");
    if (screenshotStatus) {
        screenshotStatus.textContent =
            `${file.name} → ${state.screenshotZipName}`;
    }
}


// ============================================================
// @anchor events-boot
// BOOT
// ============================================================

// Preview failures are isolated from all existing editing and export behavior.
let previewRevision = 0;
let previewFingerprint = "";
let previewSnapshot = null;
let previewScheduled = false;
const browserPreviewPanel = createBrowserPreviewPanel(document.querySelector("#browser-preview"), {
    onSelectMaterial(materialId) {
        document.querySelectorAll(".preview-located").forEach(node => node.classList.remove("preview-located"));
        if (!materialId) return;
        const card = [...document.querySelectorAll(".cluster-card")].find(node => node.dataset.previewMaterialId === materialId);
        if (!card) return;
        const section = card.closest("details.collapsible-section");
        if (section) section.open = true;
        card.open = true; card.classList.add("preview-located");
        card.scrollIntoView({ block: "nearest", behavior: "smooth" });
    },
    // The sliders button under a preview swatch opens the editor's own Blend Rate /
    // Roughness / Metalness pop-up for that slot. Returns false when the slot has none.
    onOpenSurfaceSettings(anchor, materialId, slotIndex) {
        const cmd = state.cmdEntries[state.activeCmdIndex];
        const cluster = cmd?.colorClusters?.find(c => previewMaterialId(cmd, c) === materialId);
        const slot = cluster?.colors?.find(c => c.index === slotIndex);
        if (!slot?.surface) return false;
        openSurfacePopover(anchor, cmd, cluster, slot);
        return true;
    },
    // A swatch beside the 3D view opens the editor's own color picker for that slot, exactly like
    // the swatch in the material list below. Returns false when the slot cannot be edited.
    onOpenColorPicker(anchor, materialId, slotIndex) {
        const cmd = state.cmdEntries[state.activeCmdIndex];
        const cluster = cmd?.colorClusters?.find(c => previewMaterialId(cmd, c) === materialId);
        const color = cluster?.colors?.find(c => c.index === slotIndex);
        if (!color || !isSlotEditable(color)) return false;
        // Start from the color the preview shows for this slot (see inactiveSlotBytes).
        const rgba = inactiveSlotBytes(color, state)
            ?? slotRgba(color) ?? [0, 0, 0, 255];
        const offset = color.color?.absoluteOffset;
        const baseline = cmd.semanticBaselineBuffer ?? cmd.originalBuffer;
        const originalRgba = color.materialDefaultOriginalRgba || (Number.isInteger(offset) ? rgbaAtOffset(baseline, offset) : rgba);
        openCustomColorPicker(anchor, rgba, newRgba => {
            try { applyColorEdit(color, newRgba); }
            catch (error) { showStatus(parserStatus, "bad", error.message || String(error)); return; }
            // Keep the matching row in the editor in step without rebuilding the whole list.
            const card = [...document.querySelectorAll(".cluster-card")].find(node => node.dataset.previewMaterialId === materialId);
            const row = card && [...card.querySelectorAll(".cluster-slot-row")].find(node => node.dataset.parameter === `CustomizeColor_${slotIndex}`);
            if (!row) return;
            const hex = rgbaToHexString(newRgba);
            const hexInput = row.querySelector(".cluster-slot-hex"), swatch = row.querySelector(".cluster-slot-swatch"), friendly = row.querySelector(".cluster-slot-friendly");
            if (hexInput) hexInput.value = hex;
            if (swatch) swatch.style.backgroundColor = hex;
            if (friendly) friendly.textContent = describeColorName(newRgba);
        }, () => {
            // On close, redraw the editor once so "Inactive"/"active" labels match the new state.
            if (state.cmdEntries[state.activeCmdIndex] === cmd) renderColorClusters(cmd.colorClusters);
        }, { originalRgba });
        return true;
    },
    // Surprise Me beside the preview's colors is the editor's own Surprise Me for that material:
    // same settings, same snapshots, so the editor's Discard Surprise undoes it too.
    surprise: {
        state(materialId) {
            const cmd = state.cmdEntries[state.activeCmdIndex];
            const cluster = previewCluster(cmd, materialId);
            if (!cluster) return null;
            return {
                canSurprise: getSurpriseTargets(cluster, cmd).length > 0,
                canUndo: hasRestorableSurpriseSlots(cmd, state.surpriseSnapshots.get(cmd)?.get(cluster.name)),
            };
        },
        run: materialId => surpriseMaterialColors(previewCluster(state.cmdEntries[state.activeCmdIndex], materialId)),
        undo: materialId => discardSurpriseMaterialColors(previewCluster(state.cmdEntries[state.activeCmdIndex], materialId)),
    },
    // Palette tabs of the full screen preview switch the active CMD, like the editor's own control.
    palettes: {
        list: () => state.cmdEntries.map((cmd, index) => ({
            label: cmdShortName(cmd).replace(/^Color /, ""),
            title: cmdDisplayName(cmd),
            active: index === state.activeCmdIndex,
        })),
        select: index => { if (index !== state.activeCmdIndex) loadActiveCmd(index); },
    },
});
function previewCluster(cmd, materialId) {
    return cmd?.colorClusters?.find(cluster => previewMaterialId(cmd, cluster) === materialId) ?? null;
}
const reasyPreviewPanel =createReasyPreviewPanel(document.querySelector("#reasy-preview"), {
    onSelectMaterial(materialId) {
        document.querySelectorAll(".preview-located").forEach(node => node.classList.remove("preview-located"));
        if (!materialId) return;
        const card = [...document.querySelectorAll(".cluster-card")].find(node => node.dataset.previewMaterialId === materialId);
        if (!card) return;
        const section = card.closest("details.collapsible-section");
        if (section) section.open = true;
        card.open = true; card.classList.add("preview-located");
        card.scrollIntoView({ block: "nearest", behavior: "smooth" });
    },
});
const materialPreviewPanel = createMaterialPreviewPanel(document.querySelector("#material-preview"), {
    onSelect(command) {
        if (!command) {
            document.querySelectorAll(".preview-located").forEach(node => node.classList.remove("preview-located"));
            return;
        }
        try { applyMaterialPreviewCommand(command); }
        catch (error) { showStatus(parserStatus, "bad", error.message); }
    },
});

function publishMaterialPreview() {
    browserPreviewPanel.setAssets(state.importedMod?.entries ?? null);
    const next = buildMaterialPreviewState(state, { hairBuffer: cmdBufferWithHighlights });
    const fingerprint = JSON.stringify(next);
    if (fingerprint === previewFingerprint) return previewSnapshot;
    previewFingerprint = fingerprint;
    next.revision = ++previewRevision;
    previewSnapshot = next;
    materialPreviewPanel.update(next);
    reasyPreviewPanel.update(next);
    browserPreviewPanel.update(next);
    // Same-document adapters only. No server, postMessage, or implicit upload.
    document.dispatchEvent(new CustomEvent("colorsync:preview-state", { detail: structuredClone(next) }));
    return next;
}

function scheduleMaterialPreview() {
    if (previewScheduled) return;
    previewScheduled = true;
    queueMicrotask(() => {
        previewScheduled = false;
        try { publishMaterialPreview(); }
        catch (error) { console.warn("Material preview unavailable:", error); }
    });
}

export function applyMaterialPreviewCommand(command) {
    const snapshot = publishMaterialPreview();
    const { material, parameter, cmdRgba } = resolvePreviewCommand(snapshot, command);
    const cmd = state.cmdEntries[state.activeCmdIndex];
    const cluster = cmd.colorClusters.find(c => previewMaterialId(cmd, c) === material.id);
    const slot = cluster?.colors.find(c => c.index === parameter.slotIndex);
    if (!slot) throw new Error("The selected material is no longer loaded.");
    if (command.type === "edit") {
        // The existing planner decides CMD versus MDF and enforces write safety.
        applyColorEdit(slot, cmdRgba);
        renderColorClusters(cmd.colorClusters);
        publishMaterialPreview();
        return;
    }
    document.querySelectorAll(".preview-located").forEach(node => node.classList.remove("preview-located"));
    const card = [...document.querySelectorAll(".cluster-card")].find(node => node.dataset.previewMaterialId === material.id);
    const row = card && [...card.querySelectorAll(".cluster-slot-row")].find(node => node.dataset.parameter === parameter.name);
    if (card && row) {
        const section = card.closest("details.collapsible-section");
        if (section) section.open = true;
        card.open = true;
        row.classList.add("preview-located");
        row.scrollIntoView({ block: "nearest", behavior: "smooth" });
        row.querySelector("input, button")?.focus({ preventScroll: true });
    }
}

publishMaterialPreview();
applyPersistedUiState();
bindUi();
bindSectionRail();
refreshExportDestinationUi().catch(error => {
    console.warn("Could not load saved export folders", error);
});
console.log("SF6 CMD Color Sync initialized.");
