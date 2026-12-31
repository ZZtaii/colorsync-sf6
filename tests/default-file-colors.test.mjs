import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { attachDefaultFileColors, defaultFileColorsFromClusters, defaultFileColorsFromRegistry, modDefaultFilePath, stockMaterialColors } from "../lib/default-file-colors.js";

const folder = new URL("../data/mdf-defaults/", import.meta.url);
const registry = async id => JSON.parse(await readFile(new URL(`${id}.min.json`, folder), "utf8"));
const cluster = (instanceId, name, slots) => ({ instanceId, name, colors: slots.map((rgb, index) => ({ index, color: { r: rgb[0], g: rgb[1], b: rgb[2] } })) });

test("bundled Default files are complete and well formed", async () => {
    for (const name of await readdir(folder)) {
        const { defaults = {} } = JSON.parse(await readFile(new URL(name, folder), "utf8"));
        for (const [costume, rows] of Object.entries(defaults)) {
            assert.match(costume, /^\d{3}$/);
            for (const [part, material, hex] of rows) assert.ok(Number.isInteger(part) && material && /^([0-9a-f]{6}|------)+$/.test(hex), `${name} ${costume} ${material}`);
        }
    }
    assert.deepEqual(defaultFileColorsFromRegistry(await registry("esf013"), "001").get("0|esf_ClothA_Top")[0][0], [25, 29, 51]);
    assert.equal(defaultFileColorsFromRegistry(await registry("esf013"), "099"), null);
    assert.equal(defaultFileColorsFromRegistry(null, "001"), null);
});

test("a name used by two parts, or twice in one, gets its own colors", async () => {
    const colors = defaultFileColorsFromRegistry(await registry("esf020"), "002");
    const clusters = [cluster(1, "esf_Costume00", [[0, 0, 0], [0, 0, 0]]), cluster(2, "esf_Costume00", [[0, 0, 0], [0, 0, 0]]), cluster(3, "Added", [[1, 2, 3]])];
    clusters[2].colors[0].defaultFileRgb = [9, 9, 9];
    attachDefaultFileColors(clusters, new Map([[1, 0], [2, 2], [3, 0]]), colors);
    assert.deepEqual(clusters.map(entry => entry.colors.at(-1).defaultFileRgb), [[0, 84, 191], [187, 187, 187], undefined]);
    const twice = new Map([["0|A", [[[1, 1, 1]], [[2, 2, 2]]]]]), pair = [cluster(1, "A", [[0, 0, 0]]), cluster(2, "A", [[0, 0, 0]])];
    attachDefaultFileColors(pair, new Map([[1, 0], [2, 0]]), twice);
    assert.deepEqual(pair.map(entry => entry.colors[0].defaultFileRgb), [[1, 1, 1], [2, 2, 2]]);
    attachDefaultFileColors(pair, new Map(), null);
    assert.ok(pair.every(entry => !("defaultFileRgb" in entry.colors[0])));
});

test("a mod's own Default file is found beside its colors and read the same way", () => {
    const entries = { "Mod/natives/x/esf009_001_cmd_000.user.2": 1, "Mod/natives/x/esf009_001_cmd_001.user.2": 1, "Other/esf009_001_cmd_000.user.2": 1 };
    const target = { esfId: "esf009", costumeFolder: "001" };
    assert.equal(modDefaultFilePath(entries, ["Mod/natives/x/esf009_001_cmd_001.user.2"], target), "Mod/natives/x/esf009_001_cmd_000.user.2");
    // Colors added from SF6 Colors.zip have a list of paths, one per component of the mod.
    assert.equal(modDefaultFilePath(entries, [["Mod/natives/x/esf009_001_cmd_002.user.2", "Third/esf009_001_cmd_002.user.2"]], target), "Mod/natives/x/esf009_001_cmd_000.user.2");
    assert.equal(modDefaultFilePath(entries, ["Third/esf009_001_cmd_001.user.2"], target), null);
    assert.equal(modDefaultFilePath(entries, ["Mod/natives/x/esf009_001_cmd_001.user.2"], { ...target, costumeFolder: "002" }), null);
    assert.deepEqual(defaultFileColorsFromClusters([cluster(1, "A", [[1, 2, 3]])], new Map([[1, 0]])).get("0|A"), [[[1, 2, 3]]]);
});

test("stock material colors prefer the costume's own file over the shared one", () => {
    const file = (costumeFolder, value) => ({ path: `x/esf009_${costumeFolder}_01_v00.mdf2.31`, costumeFolder, materials: [{ name: "A", customizeColors: [{ index: 0, linearRgba: [value, 0, 0, 1] }] }] });
    const stock = stockMaterialColors([file("000", .1), file("001", .2)], "001"), clusters = [cluster(1, "A", [[0, 0, 0]])];
    attachDefaultFileColors(clusters, new Map([[1, 0]]), null, stock);
    assert.deepEqual(clusters[0].colors[0].stockDefaultLinearRgba, [.2, 0, 0, 1]);
});

test("an entry filed under another part counts only for materials without stock data", () => {
    // M. Bison Outfit 5: the head sits under Body, so the game never applies it. Chun-Li Outfit 5: her hair comes from another costume.
    const colors = new Map([["0|esf_Head00", [[[187, 187, 187]]]], ["2|esf_Hair00", [[[75, 70, 70]]]]]);
    const stock = new Map([["1|esf_Head00", [{ index: 0, linearRgba: [.3, .2, .1, 1] }]]]);
    const clusters = [cluster(1, "esf_Head00", [[0, 0, 0]]), cluster(2, "esf_Hair00", [[0, 0, 0]])];
    attachDefaultFileColors(clusters, new Map([[1, 1], [2, 0]]), colors, stock);
    assert.deepEqual(clusters.map(entry => entry.colors[0].defaultFileRgb), [null, [75, 70, 70]]);
});
