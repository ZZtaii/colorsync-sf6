// ============================================================
// DEFAULT FILE COLORS
//
// Every costume has a Default file, esfNNN_CCC_cmd_000. The game applies its colors to all slots it
// lists, whatever their Enable says, and then the enabled slots of the chosen color on top. A slot
// that a color leaves off therefore shows the Default file's color, not the material file's.
// Checked against the official art of the cast. Slots the Default file does not list (materials a
// mod adds) use the material file.
//
// An entry only reaches the meshes of the costume part it is filed under. Some Default files keep
// the head under Body (M. Bison Outfit 5), so those entries change nothing.
//
// Stock Default files are bundled as "defaults" in data/mdf-defaults: { "001": [[partType, material,
// "rrggbbrrggbb..."], ...] }, six characters per slot. A mod's own cmd_000 replaces them.
// ============================================================

import { partTypeForMdfPath } from "./material-parts.js";

const add = (colors, partType, name, slots) => {
    const key = `${partType}|${name}`;
    colors.set(key, [...(colors.get(key) ?? []), slots]);
};

/** "partType|material" -> one list of slot colors ([r, g, b] or null) per entry of that name; null without data. */
export function defaultFileColorsFromRegistry(registry, costumeFolder) {
    const rows = registry?.defaults?.[costumeFolder];
    if (!Array.isArray(rows)) return null;
    const colors = new Map();
    for (const [partType, name, hex] of rows) {
        add(colors, partType, name, (hex.match(/.{6}/g) ?? []).map(slot => (
            /^[0-9a-f]{6}$/i.test(slot) ? [0, 2, 4].map(at => Number.parseInt(slot.slice(at, at + 2), 16)) : null
        )));
    }
    return colors;
}

/** The same from a parsed Default file. `partTypes`: cluster instance id -> part type. */
export function defaultFileColorsFromClusters(clusters, partTypes) {
    const colors = new Map();
    for (const cluster of clusters) {
        const slots = [];
        for (const slot of cluster.colors) if (Number.isInteger(slot.index) && slot.color) slots[slot.index] = [slot.color.r, slot.color.g, slot.color.b];
        add(colors, partTypes.get(cluster.instanceId), cluster.name, Array.from(slots, slot => slot ?? null));
    }
    return colors;
}

/**
 * Path of the Default file next to the mod's color files, or null. `cmdPaths`: one path per color, or a
 * list of them for colors added from SF6 Colors.zip.
 */
export function modDefaultFilePath(entries, cmdPaths, { esfId, costumeFolder } = {}) {
    const folder = path => path.slice(0, path.lastIndexOf("/") + 1).toLowerCase();
    const folders = new Set(cmdPaths.flat().map(folder));
    const name = `${esfId}_${costumeFolder}_cmd_000.user.2`.toLowerCase();
    return Object.keys(entries).find(path => path.toLowerCase().endsWith(`/${name}`) && folders.has(folder(path))) ?? null;
}

/** "partType|material" -> stock material file colors, from loadDefaultMdfFiles(). A costume's own files come before the shared "000" ones. */
export function stockMaterialColors(stockFiles, costumeFolder) {
    const colors = new Map();
    for (const folder of new Set([costumeFolder, "000"])) {
        for (const file of stockFiles.filter(candidate => candidate.costumeFolder === folder)) {
            for (const material of file.materials) {
                const key = `${partTypeForMdfPath(file.path)}|${material.name}`;
                if (!colors.has(key)) colors.set(key, material.customizeColors);
            }
        }
    }
    return colors;
}

/**
 * Sets on every slot what it shows when it is off: `defaultFileRgb` (the Default file's color, null
 * for a stock material it does not list, absent when that is unknown) and `stockDefaultLinearRgba`
 * (the stock material file's color).
 */
export function attachDefaultFileColors(clusters, partTypes, colors, stockColors = null) {
    const seen = new Map(), nameOf = key => key.slice(key.indexOf("|") + 1);
    const stockNames = new Set([...(stockColors?.keys() ?? [])].map(nameOf));
    for (const cluster of clusters) {
        const key = `${partTypes.get(cluster.instanceId)}|${cluster.name}`, occurrence = seen.get(key) ?? 0;
        seen.set(key, occurrence + 1);
        let entries = colors?.get(key);
        // Hair borrowed from another costume (Chun-Li Outfit 5) has no stock material here to say which
        // part it belongs to, and the chosen color may file it elsewhere. The Default file's entry counts.
        if (!entries && !stockNames.has(cluster.name)) entries = [...(colors ?? [])].find(([other]) => nameOf(other) === cluster.name)?.[1];
        const slots = entries?.[occurrence] ?? entries?.[0];
        for (const slot of cluster.colors) {
            const rgb = slots?.[slot.index], stock = stockColors?.get(key)?.find(color => color.index === slot.index)?.linearRgba;
            if (rgb) slot.defaultFileRgb = rgb.slice();
            else if (colors && stock) slot.defaultFileRgb = null;
            else delete slot.defaultFileRgb;
            if (stock) slot.stockDefaultLinearRgba = stock.slice();
            else delete slot.stockDefaultLinearRgba;
        }
    }
}
