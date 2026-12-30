import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { colorLuminance, hairHighlightSources, hairHighlightsFor, matchHairHighlights, readHairHighlights, readHairSettings } from "../lib/hair-highlights.js";

const HAIR = 2;
// Shaped like Mai C1: faint highlights on dark hair, stronger ones on light hair.
const stock = { d: [0.15, [182, 180, 175], [156, 132, 126]], s: [[0.02, 0.15, 0.45, 0.25], [0.45, 0.4, 0.8, 0.45]] };
const current = { strength: 0.15, primary: stock.d[1], secondary: stock.d[2] };
const black = [47, 40, 37];
const near = (actual, expected, tolerance) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

test("a bright color on black hair gets the strength and brightness stock colors use for light hair", () => {
    const blonde = [203, 168, 114];
    const next = hairHighlightsFor(blonde, stock, black, current);
    assert.ok(next.strength > 0.33 && next.strength <= 0.4);
    assert.ok(colorLuminance(next.primary) > colorLuminance(next.secondary));
    assert.ok(next.primary[0] > next.primary[1] && next.primary[1] > next.primary[2], "keeps the hue");
    const silver = hairHighlightsFor([180, 180, 180], stock, black, current);
    assert.ok(Math.max(...silver.primary) - Math.min(...silver.primary) <= 1, "gray hair gets gray highlights");
});

test("highlights keep the picked hue at the wanted brightness, even for fully saturated colors", () => {
    for (const rgb of [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 0, 255], [0, 0, 0], [255, 255, 255]]) {
        const next = hairHighlightsFor(rgb, stock, black, current);
        assert.ok(Number.isFinite(next.strength));
        for (const color of [next.primary, next.secondary]) assert.ok(color.every(channel => Number.isInteger(channel) && channel >= 0 && channel <= 255));
        const top = Math.max(...rgb);
        if (Math.min(...rgb) !== top) assert.equal(next.primary.indexOf(Math.max(...next.primary)), rgb.indexOf(top));
    }
    near(colorLuminance(hairHighlightsFor([0, 0, 255], stock, black, current).primary), 0.51, 0.03);
});

test("a small tweak stays close to the highlights the color already had", () => {
    const next = hairHighlightsFor([51, 40, 37], stock, black, { strength: 0.3, primary: [224, 177, 142], secondary: [157, 137, 122] });
    near(next.strength, 0.3, 0.02);
    next.primary.forEach((channel, index) => near(channel, [224, 177, 142][index], 6));
});

// Layout per material: color enable, color, then strength / primary / secondary (enable + value).
function fixture(names = ["esf_Hair", "esf_Body"], { sharedBody = false } = {}) {
    const buffer = new ArrayBuffer(names.length * 32), bytes = new Uint8Array(buffer), view = new DataView(buffer);
    const parsedInstances = [{}], add = fields => parsedInstances.push({ fields }) - 1;
    const clusters = names.map((name, index) => {
        const at = index * 32;
        bytes[at] = 1; bytes.set([...black, 255], at + 4);
        view.setFloat32(at + 12, 0.12, true); bytes.set([224, 177, 142, 255], at + 20); bytes.set([157, 137, 122, 255], at + 28);
        const setting = (offset, value) => ({ instanceId: add({ Enable: { absoluteOffset: at + offset }, [value]: { absoluteOffset: at + offset + 4 } }) });
        const hair = add({ SpecularIntensity: setting(8, "_Value"), PrimalySpecularColor: setting(16, "Value"), SecondarySpecularColor: setting(24, "Value") });
        return { instanceId: 100 + index, name, bodyInstanceId: add({ Hair: { instanceId: hair } }), colors: [{ enable: { absoluteOffset: at }, color: { absoluteOffset: at + 4 } }] };
    });
    if (sharedBody) clusters[1].bodyInstanceId = clusters[0].bodyInstanceId;
    const partTypes = new Map(clusters.map(cluster => [cluster.instanceId, cluster.name === "esf_Body" ? 0 : HAIR]));
    return { baseline: buffer, working: buffer.slice(0), parsedInstances, clusters, partTypes, sources: new Map([[`${HAIR}|esf_Hair`, stock], [`${HAIR}|esf_HairFront`, stock]]) };
}
const pick = (input, index, rgb) => new Uint8Array(input.working).set(rgb, index * 32 + 4);

test("only edited hair is changed, on a copy, and undoing the color undoes it", () => {
    const input = fixture();
    assert.equal(matchHairHighlights(input), input.working, "nothing edited");
    pick(input, 1, [255, 0, 0]);
    assert.equal(matchHairHighlights(input), input.working, "cloth has no highlights to match");
    pick(input, 0, [255, 0, 0]);
    const before = input.working.slice(0), result = matchHairHighlights(input);
    assert.deepEqual(input.working, before);
    const hair = readHairHighlights(result, input.parsedInstances, input.clusters[0]);
    assert.ok(hair.strength > 0.15 && hair.primary[0] > hair.primary[1] && hair.secondary[0] > hair.secondary[1]);
    assert.deepEqual(new Uint8Array(result).slice(32), new Uint8Array(before).slice(32), "other materials keep every byte");
    pick(input, 0, black);
    assert.equal(matchHairHighlights(input), input.working);
});

test("an inactive hair slot is skipped, and hair that shares its settings with other hair is left alone", () => {
    const off = fixture();
    pick(off, 0, [255, 0, 0]);
    new Uint8Array(off.working)[0] = 0;
    assert.equal(matchHairHighlights(off), off.working);
    const shared = fixture(["esf_Hair", "esf_HairFront"], { sharedBody: true });
    pick(shared, 0, [255, 0, 0]);
    assert.equal(matchHairHighlights(shared), shared.working);
    const withCloth = fixture(["esf_Hair", "esf_Body"], { sharedBody: true });
    pick(withCloth, 0, [255, 0, 0]);
    assert.notEqual(matchHairHighlights(withCloth), withCloth.working);
});

test("a costume's own hair file wins over the shared one, and a mod's new hair uses its own values", () => {
    const file = (folder, highlights) => ({ path: `x/esf900_${folder}_02_v00.mdf2.31`, costumeFolder: folder, materials: [{ name: "esf_Hair", highlights }] });
    const own = { ...stock, s: [] };
    const linear = value => [value, value, value, 1];
    const mod = { name: "Mod_Hair", sourcePath: "x/esf900_001_02_v00.mdf2.31", textures: [{ slot: "BaseAnisoShiftMap" }], parameters: [
        { name: "SpecularIntensity", values: [0.7] }, { name: "PrimalySpecularColor", values: linear(1) }, { name: "SecondarySpecularColor", values: linear(0) }] };
    const sources = hairHighlightSources({ stockFiles: [file("001", own), file("000", stock)], costumeFolder: "001", modMaterials: [mod, { ...mod, name: "Mod_Cloth", textures: [] }] });
    assert.equal(sources.get("2|esf_Hair"), own);
    assert.deepEqual(sources.get("2|Mod_Hair"), { d: [0.7, [255, 255, 255], [0, 0, 0]], s: [] });
    assert.equal(sources.has("2|Mod_Cloth"), false);
});

test("the bundled registries carry highlight data for hair", async () => {
    // generate-default-mdf-registry.mjs writes them without it; add-hair-highlights.mjs puts it back.
    const registry = JSON.parse(await readFile(new URL("../data/mdf-defaults/esf028.min.json", import.meta.url), "utf8"));
    const hair = registry.costumes["000"].flatMap(file => file.m).find(material => material.n === "esf_Hair_Base");
    assert.equal(hair.h.d.length, 3);
    assert.ok(hair.h.s.length >= 2);
});

test("the preview reads only the hair settings a CMD switches on, as linear material values", () => {
    const enable = { Enable: { absoluteOffset: 0 } }, off = { Enable: { absoluteOffset: 1 } };
    const parsedInstances = [
        {}, { fields: { Hair: { instanceId: 2 } } },
        { fields: { SpecularIntensity: { instanceId: 3 }, PrimalySpecularColor: { instanceId: 4 }, SecondarySpecularColor: { instanceId: 5 }, PrimalyColorOffset: { instanceId: 6 } } },
        { fields: { ...enable, _Value: { absoluteOffset: 4 } } }, { fields: { ...enable, Value: { absoluteOffset: 8 } } }, { fields: { ...off, Value: { absoluteOffset: 8 } } },
        { fields: { ...enable, _ValueX: { absoluteOffset: 4 }, _ValueY: { absoluteOffset: 12 }, _ValueZ: { absoluteOffset: 12 }, _ValueW: { absoluteOffset: 12 } } },
    ];
    const buffer = new ArrayBuffer(16), view = new DataView(buffer);
    view.setUint8(0, 1); view.setFloat32(4, 0.25, true); new Uint8Array(buffer).set([255, 188, 0, 255], 8);
    const settings = readHairSettings(buffer, parsedInstances, { bodyInstanceId: 1 });
    assert.deepEqual(Object.keys(settings).sort(), ["CustomColor_PrimalyColorOffset", "PrimalySpecularColor", "SpecularIntensity"]);
    assert.deepEqual(settings.SpecularIntensity, [0.25]);
    near(settings.PrimalySpecularColor[0], 1, 1e-6); near(settings.PrimalySpecularColor[1], 0.503, 0.002); assert.equal(settings.PrimalySpecularColor[2], 0);
    assert.deepEqual(settings.CustomColor_PrimalyColorOffset, [0.25, 0, 0]);
    assert.equal(readHairSettings(buffer, parsedInstances, { bodyInstanceId: 9 }), null);
});
