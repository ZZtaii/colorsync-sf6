import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { inspectUsr } from "../lib/usr-parser.js";
import { inspectRsz } from "../lib/rsz-parser.js";
import { parseRszInstances } from "../lib/rsz-instance-parser.js";
import { extractSf6ColorClusters } from "../lib/sf6-colors.js";
import { placeMaterialClusters, serializeRszInstanceData } from "../lib/rsz-instance-writer.js";
import { TypeRegistry, resolveInstanceTypes } from "../lib/type-registry.js";
import { clusterPartTypes, expectedMaterialParts, partTypeForMdfPath, planMaterialPartRepair } from "../lib/material-parts.js";

const BODY = 0, HEAD = 1, HAIR = 2, PROP = 4;
const ns = "app.CostumeMaterialData";
const colorType = `${ns}.CustomizeColorData`, clusterType = `${ns}.ClusterData`, materialType = `${ns}.MaterialData`, glowType = `${ns}.EmissiveData`;
const object = name => ({ name, type: "Object", size: 4, align: 4 });
const registry = new TypeRegistry({
    "1": { name: colorType, fields: [
        { name: "Enable", type: "Bool", size: 1, align: 1 },
        { name: "Color", type: "Color", original_type: "via.Color", size: 4, align: 4 },
        object("Option"),
    ] },
    "2": { name: clusterType, fields: [
        { name: "Name", type: "String", align: 4 },
        { name: "CustomizeColors", type: "Object", original_type: colorType, array: true, align: 4 },
        object("Emissive"), object("Body"),
    ] },
    "3": { name: materialType, fields: [
        { name: "Type", type: "S32", size: 4, align: 4 },
        { name: "Clusters", type: "Object", original_type: clusterType, array: true, align: 4 },
    ] },
    "4": { name: ns, fields: [{ name: "Parts", type: "Object", original_type: materialType, array: true, align: 4 }] },
    "5": { name: glowType, fields: [
        { name: "Enable", type: "Bool", size: 1, align: 1 },
        { name: "_Value", type: "F32", size: 4, align: 4 },
    ] },
});
const typeIds = { [colorType]: 1, [clusterType]: 2, [materialType]: 3, [ns]: 4, [glowType]: 5 };
const ref = instanceId => ({ kind: "object", instanceId });
const refs = (originalType, ids) => ({ kind: "array", originalType, values: ids.map(ref), count: ids.length });

/** A small CMD: parts = [[partType, [{ name, on, rgba, slots }]]]. */
function makeCmd(parts) {
    const instances = [{ index: 0, typeId: 0 }];
    const push = (typeName, fields) => {
        instances.push({ index: instances.length, typeId: typeIds[typeName], typeName, fields });
        return instances.length - 1;
    };
    const partIds = parts.map(([partType, clusters]) => push(materialType, {
        Type: { value: partType },
        Clusters: refs(clusterType, clusters.map(({ name, on = false, rgba = [10, 20, 30, 255], slots = 1 }) => {
            const [r, g, b, a] = rgba;
            const colors = Array.from({ length: slots }, () => push(colorType, { Enable: { value: on }, Color: { r, g, b, a }, Option: ref(0) }));
            const glow = push(glowType, { Enable: { value: true }, _Value: { value: 2 } });
            return push(clusterType, { Name: { value: name }, CustomizeColors: refs(colorType, colors), Emissive: ref(glow), Body: ref(0) });
        })),
    }));
    push(ns, { Parts: refs(materialType, partIds) });
    const data = serializeRszInstanceData(instances, registry);
    const dataOffset = Math.ceil((64 + instances.length * 8) / 16) * 16;
    const buffer = new ArrayBuffer(48 + dataOffset + data.length);
    const view = new DataView(buffer);
    view.setUint32(0, 0x00525355, true);
    view.setBigUint64(32, 48n, true);
    [[48, 0x005A5352], [52, 16], [56, 1], [60, instances.length], [96, instances.length - 1]].forEach(([at, value]) => view.setUint32(at, value, true));
    [[72, 64], [80, dataOffset], [88, dataOffset]].forEach(([at, value]) => view.setBigUint64(at, BigInt(value), true));
    for (const instance of instances) view.setUint32(112 + instance.index * 8, instance.typeId, true);
    new Uint8Array(buffer).set(data, 48 + dataOffset);
    return buffer;
}

function parse(buffer) {
    const usrInspection = inspectUsr(buffer);
    const rszInspection = inspectRsz(buffer, usrInspection.header);
    rszInspection.instanceInfos = resolveInstanceTypes(rszInspection.instanceInfos, registry);
    const instanceParse = parseRszInstances(buffer, rszInspection, registry);
    assert.equal(instanceParse.status, "complete");
    return { usrInspection, rszInspection, instanceParse };
}

/** "part:name" -> its color slots. */
function listing(buffer) {
    const { instanceParse } = parse(buffer);
    const parts = clusterPartTypes(instanceParse.parsedInstances);
    return Object.fromEntries(extractSf6ColorClusters(instanceParse).map(cluster => [`${parts.get(cluster.instanceId)}:${cluster.name}`, cluster.colors]));
}

const mdf = (part, names, folder = "001") => ({
    path: `natives/stm/product/model/esf/esf900/${folder}/${part}/esf900_${folder}_${part}_v00.mdf2.31`,
    costumeFolder: folder,
    materials: names.map(name => ({ name, customizeColors: [{ index: 0, cmdRgba: [188, 188, 188, 255] }] })),
});
const stock = [mdf("01", ["esf_Body"]), mdf("00", ["esf_Head"], "000"), mdf("02", ["esf_Hair", "esf_HairFront"])];
const expected = expectedMaterialParts({ stockFiles: stock, costumeFolder: "001" });
const repair = (buffer, plan) => placeMaterialClusters({ buffer, ...parse(buffer), typeRegistry: registry, ...plan });

test("mesh folders name the costume part, and props have none", () => {
    assert.equal(partTypeForMdfPath("a/esf030_001_02_v00.mdf2.31"), HAIR);
    assert.equal(partTypeForMdfPath("a/esf030_000_00_v00.mdf2.31"), HEAD);
    assert.equal(partTypeForMdfPath("a/esf030_001_01_v00.mdf2.31"), BODY);
    assert.equal(partTypeForMdfPath("a/esf030_001_30_v00.mdf2.31"), null);
    assert.equal(partTypeForMdfPath("a/custom.mdf2.31"), null);
});

test("a costume uses its own part files first, then the shared folder, and a mod's file replaces both", () => {
    const names = found => found.materials.map(material => `${material.partType}:${material.name}`).sort();
    const files = [...stock, mdf("02", ["esf_SharedHair"], "000")];
    assert.deepEqual(names(expectedMaterialParts({ stockFiles: files, costumeFolder: "001" })), ["0:esf_Body", "1:esf_Head", "2:esf_Hair", "2:esf_HairFront"]);
    const modded = expectedMaterialParts({ stockFiles: files, costumeFolder: "001", modMaterials: [
        { name: "Mod_Hair", sourcePath: "x/esf900_001_02_v00.mdf2.31", customizeColors: [{ index: 2, cmdRgba: [1, 2, 3, 255] }] },
    ] });
    assert.deepEqual(names(modded), ["0:esf_Body", "1:esf_Head", "2:Mod_Hair"]);
    assert.deepEqual([...modded.coveredParts], [HAIR]);
    assert.equal(modded.materials.find(material => material.name === "Mod_Hair").colorCount, 3);
});

test("hair filed under the body moves to a new hair part with its colors unchanged", () => {
    // C. Viper C1 Color 1: all four hair materials sit in the body part and there is no hair part.
    const buffer = makeCmd([[BODY, [{ name: "esf_Body", on: true }, { name: "esf_Hair", rgba: [55, 0, 0, 255] }, { name: "esf_HairFront" }]], [HEAD, [{ name: "esf_Head" }]]]);
    const before = buffer.slice(0);
    const plan = planMaterialPartRepair(parse(buffer).instanceParse.parsedInstances, expected);
    assert.deepEqual(plan.moves.map(move => [move.name, move.partType]), [["esf_Hair", HAIR], ["esf_HairFront", HAIR]]);
    assert.deepEqual(plan.adds, []);
    const after = listing(repair(buffer, plan));
    assert.deepEqual(Object.keys(after).sort(), ["0:esf_Body", "1:esf_Head", "2:esf_Hair", "2:esf_HairFront"]);
    assert.equal(after["2:esf_Hair"][0].color.hex.toLowerCase(), "#370000ff");
    assert.equal(after["0:esf_Body"][0].enabled, true);
    assert.deepEqual(buffer, before);
});

test("materials a CMD leaves out are added under their own part with every setting inactive", () => {
    // Ingrid C2 Color 2: the hair part lists names her model does not have.
    const buffer = makeCmd([[BODY, [{ name: "esf_Body", on: true, slots: 3 }]], [HEAD, [{ name: "esf_Head", on: true }]], [HAIR, [{ name: "esf_Old", on: true }]]]);
    const plan = planMaterialPartRepair(parse(buffer).instanceParse.parsedInstances, expected);
    assert.deepEqual(plan.adds.map(material => material.name), ["esf_Hair", "esf_HairFront"]);
    const result = repair(buffer, plan), after = listing(result), before = listing(buffer);
    for (const name of ["esf_Hair", "esf_HairFront"]) {
        const [slot, ...others] = after[`2:${name}`];
        assert.equal(others.length, 0);
        assert.equal(slot.enabled, false);
        assert.equal(slot.color.hex.toLowerCase(), "#bcbcbcff");
    }
    for (const key of Object.keys(before)) assert.deepEqual(after[key].map(slot => [slot.enabled, slot.color.hex]), before[key].map(slot => [slot.enabled, slot.color.hex]));
    // The model entry's glow was on; the copies must not switch it on for the hair.
    const instances = parse(result).instanceParse.parsedInstances;
    const added = instances.filter(instance => ["esf_Hair", "esf_HairFront"].includes(instance.fields?.Name?.value));
    const glows = added.map(instance => instance.fields.Emissive.instanceId);
    assert.equal(new Set(glows).size, 2);
    assert.ok(glows.every(id => instances[id].fields.Enable.value === false));
    const used = new Set(instances.flatMap(instance => Object.values(instance.fields ?? {}).flatMap(field => field.values ?? [field]).map(value => value.instanceId)));
    assert.ok(instances.slice(1, -1).every(instance => used.has(instance.index) || instance.typeName === ns), "no unused copies");
    assert.deepEqual(planMaterialPartRepair(instances, expected), { moves: [], adds: [] });
});

test("complete, prop, duplicate-name and empty CMDs are left alone", () => {
    const plan = parts => planMaterialPartRepair(parse(makeCmd(parts)).instanceParse.parsedInstances, expected);
    const full = [[BODY, [{ name: "esf_Body" }]], [HEAD, [{ name: "esf_Head" }]], [HAIR, [{ name: "esf_Hair" }, { name: "esf_HairFront" }]]];
    assert.deepEqual(plan(full), { moves: [], adds: [] });
    // A prop that shares a name keeps its entry; the hair gets one of its own.
    const prop = plan([full[0], full[1], [HAIR, [{ name: "esf_HairFront" }]], [PROP, [{ name: "esf_Hair" }]]]);
    assert.deepEqual([prop.moves, prop.adds.map(material => material.name)], [[], ["esf_Hair"]]);
    // The same name used by two parts is not listed twice: edits find materials by name.
    const shared = expectedMaterialParts({ stockFiles: [mdf("01", ["esf_Body"]), mdf("02", ["esf_Body"])], costumeFolder: "001" });
    assert.deepEqual(planMaterialPartRepair(parse(makeCmd([[BODY, [{ name: "esf_Body" }]]])).instanceParse.parsedInstances, shared), { moves: [], adds: [] });
    assert.deepEqual(plan([[BODY, []]]), { moves: [], adds: [] });
});

test("an entry is only moved out of a part that is known not to use it", () => {
    const color = [{ index: 0, cmdRgba: [1, 2, 3, 255] }];
    const mod = (part, name) => ({ name, sourcePath: `x/esf900_001_${part}_v00.mdf2.31`, customizeColors: color });
    const plan = (parts, options) => planMaterialPartRepair(parse(makeCmd(parts)).instanceParse.parsedInstances, expectedMaterialParts({ costumeFolder: "001", ...options }));
    // No stock data for this fighter: a head mod with a skin material named like the body's says nothing about the body.
    assert.deepEqual(plan([[BODY, [{ name: "esf_Body" }]]], { modMaterials: [mod("00", "esf_Body")] }), { moves: [], adds: [] });
    // Body and head share a name, and the mod's body file leaves that material out.
    const files = [mdf("01", ["esf_Body", "esf_Line"]), mdf("00", ["esf_Head", "esf_Line"]), mdf("02", ["esf_Hair"])];
    const cmd = [[BODY, [{ name: "esf_Body" }, { name: "esf_Line", on: true }]], [HEAD, [{ name: "esf_Head" }]], [HAIR, [{ name: "esf_Hair" }]]];
    assert.deepEqual(plan(cmd, { stockFiles: files, modMaterials: [mod("01", "esf_Body")] }), { moves: [], adds: [] });
});

// The app's own functions, without its DOM (see cmd-edit-routing.test.mjs).
const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const names = ["repairCmdMaterialParts", "cmdExportBuffer", "cmdBufferWithHighlights", "isUnrepairedLayout", "diffBuffers", "isStandardDefaultPalette", "preservesDefaultCmdStructure",
    "applyCustomMappingsToCmdEntry", "customMaterialInitialSlots", "customMaterialPaletteSlots", "customMaterialMdfDefaultSlots", "slotsListedLater", "editableColorStateSlots"];
const functions = names.map(name => {
    const start = app.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `Missing production function ${name}`);
    return app.slice(start, app.indexOf("\n}", start) + 2);
}).join("\n");

function loadCmd(buffer, { paletteNumber = 1, modMaterials = [] } = {}) {
    const inspectCmdBuffer = input => {
        const parsed = parse(input);
        return { ...parsed, colorClusters: extractSf6ColorClusters(parsed.instanceParse), summary: [] };
    };
    const state = { expectedMaterialParts: expectedMaterialParts({ stockFiles: stock, modMaterials, costumeFolder: "001" }), materialDefaultTargets: modMaterials, hairHighlights: new Map(), customMdfMaterials: [], customMaterialMappings: [] };
    const api = runInNewContext(`${functions}\n({${names.join(",")}})`, {
        state, inspectCmdBuffer, placeMaterialClusters, planMaterialPartRepair, typeRegistry: registry,
        clusterPartTypes, cmdColorSlots: cluster => cluster.colors, cmdDisplayName: () => "Test",
        // Reverses the list, so a test can see whether it was applied.
        orderAutoInsertedMaterials: clusters => clusters.slice().reverse(),
    });
    const cmd = { originalBuffer: buffer, workingBuffer: buffer.slice(0), metadata: { variant: "standard", paletteNumber }, ...inspectCmdBuffer(buffer) };
    return { api, cmd, repaired: api.repairCmdMaterialParts(cmd) };
}
const misfiled = on => makeCmd([[BODY, [{ name: "esf_Body", on: true }, { name: "esf_Hair", on }, { name: "esf_HairFront" }]], [HEAD, [{ name: "esf_Head" }]]]);

test("an unedited CMD exports exactly as it was loaded, and an edited one carries the repair", () => {
    const { api, cmd, repaired } = loadCmd(misfiled(false));
    assert.equal(repaired, true);
    assert.deepEqual(api.cmdExportBuffer(cmd), cmd.originalBuffer);
    assert.equal(api.isUnrepairedLayout(cmd, cmd.originalBuffer), true);
    assert.equal(api.isUnrepairedLayout(cmd, cmd.workingBuffer), false);
    const slot = cmd.colorClusters.find(cluster => cluster.name === "esf_Hair").colors[0];
    new Uint8Array(cmd.workingBuffer).set([255, 0, 0, 255], slot.color.absoluteOffset);
    new Uint8Array(cmd.workingBuffer)[slot.enable.absoluteOffset] = 1;
    const exported = listing(api.cmdExportBuffer(cmd));
    assert.deepEqual([exported["2:esf_Hair"][0].enabled, exported["2:esf_Hair"][0].color.hex.toLowerCase()], [true, "#ff0000ff"]);
    assert.equal(api.repairCmdMaterialParts(cmd), false);
});

test("a misfiled material whose color was already on is exported in its right part", () => {
    const { api, cmd } = loadCmd(misfiled(true));
    assert.equal(listing(api.cmdExportBuffer(cmd))["2:esf_Hair"][0].enabled, true);
});

test("Color 1 of a mod gains missing materials only for parts the mod has no material file for", () => {
    const buffer = makeCmd([[BODY, [{ name: "esf_Other" }]], [HEAD, [{ name: "esf_Head" }]]]);
    const modMaterials = [{ name: "Mod_Body", sourcePath: "x/esf900_001_01_v00.mdf2.31", customizeColors: [{ index: 0, cmdRgba: [1, 2, 3, 255] }] }];
    const listed = paletteNumber => Object.keys(listing(loadCmd(buffer, { paletteNumber, modMaterials }).cmd.workingBuffer)).sort();
    assert.deepEqual(listed(1), ["0:esf_Other", "1:esf_Head", "2:esf_Hair", "2:esf_HairFront"]);
    assert.deepEqual(listed(2), ["0:Mod_Body", "0:esf_Other", "1:esf_Head", "2:esf_Hair", "2:esf_HairFront"]);
});

test("Color 1 of a mod with its own material files keeps its material order", () => {
    // Saved color states find materials by position.
    const modMaterials = [{ name: "esf_Hair", sourcePath: "x/esf900_001_02_v00.mdf2.31", customizeColors: [{ index: 0, cmdRgba: [1, 2, 3, 255] }] }];
    const order = paletteNumber => Array.from(loadCmd(misfiled(false), { paletteNumber, modMaterials }).cmd.colorClusters, cluster => cluster.name);
    assert.deepEqual(order(1), ["esf_Body", "esf_Hair", "esf_HairFront", "esf_Head"]);
    assert.deepEqual(order(2), ["esf_Head", "esf_HairFront", "esf_Hair", "esf_Body"]);
});

test("a slot mapping for a material this CMD lacks is skipped, any other missing template is an error", () => {
    // One color has the material and gets extra slots; a color loaded later may not have it at all.
    const { api, cmd } = loadCmd(makeCmd([[BODY, [{ name: "esf_Body" }]]]), { paletteNumber: 2 });
    const mapping = (name, templateName) => [{ name, templateName, customizeColorIndexes: [0, 1] }];
    const before = cmd.workingBuffer.slice(0);
    api.applyCustomMappingsToCmdEntry(cmd, mapping("esf_Other", "esf_Other"));
    assert.deepEqual(cmd.workingBuffer, before);
    assert.throws(() => api.applyCustomMappingsToCmdEntry(cmd, mapping("esf_Other", "esf_Gone")), /compatible esf_Gone template/);
});

test("saved states may lack only whole, known materials at the end of the list", () => {
    const complete = parts => {
        const { api, cmd } = loadCmd(makeCmd(parts), { paletteNumber: 2 });
        cmd.colorClusters = Array.from(cmd.colorClusters).sort((a, b) => a.instanceId - b.instanceId);
        return { slots: api.editableColorStateSlots(cmd), later: count => Array.from(api.slotsListedLater(cmd, api.editableColorStateSlots(cmd), count), entry => entry.cluster.name) };
    };
    // The materials came with the file here, as in a re-imported export.
    const known = complete([[BODY, [{ name: "esf_Body", slots: 2 }]], [HEAD, [{ name: "esf_Head" }]], [HAIR, [{ name: "esf_Hair" }, { name: "esf_HairFront" }]]]);
    assert.equal(known.slots.length, 5);
    assert.deepEqual(known.later(3), ["esf_Hair", "esf_HairFront"]);
    assert.deepEqual(known.later(5), []);
    assert.deepEqual(known.later(1), [], "not in the middle of a material");
    const unknown = complete([[BODY, [{ name: "esf_Body" }]], [HEAD, [{ name: "esf_Head" }]], [HAIR, [{ name: "esf_Hair" }, { name: "esf_HairFront" }, { name: "esf_Other" }]]]);
    assert.deepEqual(unknown.later(2), []);
});
