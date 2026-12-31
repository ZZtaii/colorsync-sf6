// ============================================================
// HAIR HIGHLIGHTS
//
// Hair shine has its own values next to the color: a strength and two highlight colors
// (app.CostumeMaterialData.Hair). Stock colors set them to suit the hair, so black hair keeps faint
// highlights. Recoloring only the hair leaves those in place and a bright color looks dull.
//
// When a hair color is edited, its highlights follow: same hue as the new color, with the strength
// and brightness the game's own colors use for hair that light on the same material (the "h" data in
// data/mdf-defaults). There is nothing for the user to set. Working buffers are not touched; this is
// applied to the exported bytes, so revert, saved states and undo only ever deal with colors.
// ============================================================

import { cmdRgbaToLinearFloatRgba, linearFloatRgbaToCmdRgba } from "./sf6-color-space.js";
import { partTypeForMdfPath } from "./material-parts.js";

// Highlights keep this much of the hair color's saturation (typical of the stock colors).
const PRIMARY_SATURATION = 0.6;
const SECONDARY_SATURATION = 1;
// A color changed by this much (largest sRGB channel difference) no longer keeps stock highlights.
const FULL_CHANGE = 64;

const FIELDS = Object.freeze({ strength: ["SpecularIntensity", "_Value"], primary: ["PrimalySpecularColor", "Value"], secondary: ["SecondarySpecularColor", "Value"] });

// [CMD field, value fields, material setting] of the hair settings the 3D preview shows.
const OFFSET_VALUES = ["_ValueX", "_ValueY", "_ValueZ"];
const HAIR_SETTINGS = Object.freeze([
    ["SpecularIntensity", ["_Value"], "SpecularIntensity"],
    ["PrimalySpecularColor", ["Value"], "PrimalySpecularColor"],
    ["SecondarySpecularColor", ["Value"], "SecondarySpecularColor"],
    ["OcclutionColor", ["Value"], "OcclutionColor"],
    ["PrimalyColorOffset", OFFSET_VALUES, "CustomColor_PrimalyColorOffset"],
    ["SecondaryColorOffset", OFFSET_VALUES, "CustomColor_SecondaryColorOffset"],
]);

export function colorLuminance(rgb) {
    const [r, g, b] = cmdRgbaToLinearFloatRgba([...rgb.slice(0, 3), 255]);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The hue of `rgb` at a given linear luminance, with part of its saturation. */
function highlightColor(rgb, luminance, saturation) {
    const linear = cmdRgbaToLinearFloatRgba([...rgb.slice(0, 3), 255]).slice(0, 3);
    const own = colorLuminance(rgb);
    let color = own > 0 ? linear.map(channel => channel / own * luminance) : [luminance, luminance, luminance];
    // Move toward gray of the same luminance: by the wanted amount, or further to stay in range.
    const peak = Math.max(...color);
    const keep = Math.min(saturation, peak > 1 && peak > luminance ? (1 - luminance) / (peak - luminance) : 1);
    color = color.map(channel => Math.max(0, luminance + (channel - luminance) * keep));
    return linearFloatRgbaToCmdRgba([...color, 1]).slice(0, 3);
}

/** Strength and highlight brightness for hair of this luminance, between the material's stock samples. */
function stockLevels({ d, s }, luminance) {
    if (!s.length) return [d[0], colorLuminance(d[1]), colorLuminance(d[2])];
    const above = s.findIndex(sample => sample[0] >= luminance);
    if (above === 0) return s[0].slice(1);
    if (above < 0) return s.at(-1).slice(1);
    const low = s[above - 1], high = s[above];
    const position = (luminance - low[0]) / ((high[0] - low[0]) || 1);
    return [1, 2, 3].map(index => low[index] + (high[index] - low[index]) * position);
}

function highlightFields(parsedInstances, cluster) {
    const body = parsedInstances[cluster.bodyInstanceId];
    const hair = parsedInstances[body?.fields?.Hair?.instanceId];
    if (!hair) return null;
    const found = {};
    for (const [key, [name, valueName]] of Object.entries(FIELDS)) {
        const fields = parsedInstances[hair.fields?.[name]?.instanceId]?.fields;
        const enable = fields?.Enable?.absoluteOffset, value = fields?.[valueName]?.absoluteOffset;
        if (!Number.isInteger(enable) || !Number.isInteger(value)) return null;
        found[key] = { enable, value };
    }
    return found;
}

/** Highlight overrides a CMD sets: { strength, primary, secondary }, null for each one that is off. */
export function readHairHighlights(buffer, parsedInstances, cluster) {
    const fields = highlightFields(parsedInstances, cluster);
    if (!fields) return null;
    const view = new DataView(buffer), bytes = new Uint8Array(buffer);
    const on = field => bytes[field.enable] !== 0;
    const color = field => (on(field) ? Array.from(bytes.subarray(field.value, field.value + 3)) : null);
    return {
        strength: on(fields.strength) ? view.getFloat32(fields.strength.value, true) : null,
        primary: color(fields.primary),
        secondary: color(fields.secondary),
    };
}

/**
 * Hair settings a CMD switches on, as linear material values: { SpecularIntensity: [0.2], OcclutionColor: [r, g, b], ... }.
 * The names are the material's own (typos included). Empty when nothing is on, null without hair settings.
 */
export function readHairSettings(buffer, parsedInstances, cluster) {
    const hair = parsedInstances[parsedInstances[cluster.bodyInstanceId]?.fields?.Hair?.instanceId];
    if (!hair) return null;
    const view = new DataView(buffer), settings = {};
    const inside = (offset, length) => Number.isInteger(offset) && offset >= 0 && offset + length <= buffer.byteLength;
    for (const [name, valueNames, setting] of HAIR_SETTINGS) {
        const fields = parsedInstances[hair.fields?.[name]?.instanceId]?.fields;
        const enable = fields?.Enable?.absoluteOffset, offsets = valueNames.map(key => fields?.[key]?.absoluteOffset);
        if (!inside(enable, 1) || !view.getUint8(enable) || !offsets.every(offset => inside(offset, 4))) continue;
        const values = valueNames[0] === "Value"
            ? cmdRgbaToLinearFloatRgba([0, 1, 2, 3].map(index => view.getUint8(offsets[0] + index))).slice(0, 3)
            : offsets.map(offset => view.getFloat32(offset, true));
        if (values.every(Number.isFinite)) settings[setting] = values;
    }
    return settings;
}

/** Highlights for a hair color. `current` is what the material shows now, for the color `from`. */
export function hairHighlightsFor(rgb, stock, from, current) {
    const [strength, primaryLuminance, secondaryLuminance] = stockLevels(stock, colorLuminance(rgb));
    const target = {
        strength,
        primary: highlightColor(rgb, primaryLuminance, PRIMARY_SATURATION),
        secondary: highlightColor(rgb, secondaryLuminance, SECONDARY_SATURATION),
    };
    const change = Math.min(1, Math.max(...[0, 1, 2].map(index => Math.abs(rgb[index] - from[index]))) / FULL_CHANGE);
    const blend = (a, b) => a + (b - a) * change;
    return {
        strength: blend(current.strength, target.strength),
        primary: target.primary.map((channel, index) => Math.round(blend(current.primary[index], channel))),
        secondary: target.secondary.map((channel, index) => Math.round(blend(current.secondary[index], channel))),
    };
}

/**
 * "part|material" -> highlight data, for every hair material of the costume. Stock data applies by
 * part and name; other hair materials of a mod use the values in the mod's own material file.
 */
export function hairHighlightSources({ modMaterials = [], stockFiles = [], costumeFolder } = {}) {
    const sources = new Map();
    for (const folder of ["000", costumeFolder]) {
        for (const file of stockFiles.filter(candidate => candidate.costumeFolder === folder)) {
            const partType = partTypeForMdfPath(file.path);
            for (const material of file.materials) if (partType !== null && material.highlights) sources.set(`${partType}|${material.name}`, material.highlights);
        }
    }
    for (const material of modMaterials) {
        const partType = partTypeForMdfPath(material.sourcePath), key = `${partType}|${material.name}`;
        if (partType === null || sources.has(key) || !material.textures?.some(texture => texture.slot === "BaseAnisoShiftMap")) continue;
        const value = name => material.parameters?.find(parameter => parameter.name === name)?.values;
        const strength = value("SpecularIntensity")?.[0], primary = value("PrimalySpecularColor"), secondary = value("SecondarySpecularColor");
        if (!Number.isFinite(strength) || !(primary?.length >= 3) || !(secondary?.length >= 3)) continue;
        const bytes = linear => linearFloatRgbaToCmdRgba([...linear.slice(0, 3), 1]).slice(0, 3);
        sources.set(key, { d: [strength, bytes(primary), bytes(secondary)], s: [] });
    }
    return sources;
}

/**
 * A copy of `working` in which every hair material whose color differs from `baseline` has matching
 * highlights; `working` itself when there is none. Both buffers share the layout of `parsedInstances`.
 */
export function matchHairHighlights({ working, baseline, parsedInstances, clusters, partTypes, sources }) {
    const before = new Uint8Array(baseline), after = new Uint8Array(working);
    const sourceFor = cluster => sources.get(`${partTypes.get(cluster.instanceId)}|${cluster.name}`);
    let result = null;
    for (const cluster of clusters) {
        const stock = sourceFor(cluster), slot = cluster.colors[0];
        const color = slot?.color?.absoluteOffset, enable = slot?.enable?.absoluteOffset;
        if (!stock || !Number.isInteger(color) || !Number.isInteger(enable) || !after[enable]) continue;
        const rgb = Array.from(after.subarray(color, color + 3));
        const wasOn = before[enable] !== 0;
        const fallback = slot.mdfFallbackRgba ?? [188, 188, 188, 255];
        const from = wasOn ? Array.from(before.subarray(color, color + 3)) : fallback.slice(0, 3);
        if (rgb.every((channel, index) => channel === from[index])) continue;
        // Added materials can share this block with the one they were modelled on. That is fine for
        // cloth, which ignores it, but another hair material would change with this one.
        if (clusters.some(other => other !== cluster && other.bodyInstanceId === cluster.bodyInstanceId && sourceFor(other))) continue;
        const fields = highlightFields(parsedInstances, cluster);
        if (!fields) continue;
        const set = readHairHighlights(baseline, parsedInstances, cluster);
        const next = hairHighlightsFor(rgb, stock, from, {
            strength: set.strength ?? stock.d[0], primary: set.primary ?? stock.d[1], secondary: set.secondary ?? stock.d[2],
        });
        result ??= working.slice(0);
        const bytes = new Uint8Array(result);
        for (const field of Object.values(fields)) bytes[field.enable] = 1;
        new DataView(result).setFloat32(fields.strength.value, next.strength, true);
        bytes.set([...next.primary, 255], fields.primary.value);
        bytes.set([...next.secondary, 255], fields.secondary.value);
    }
    return result ?? working;
}
