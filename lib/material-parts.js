// ============================================================
// CMD MATERIAL PARTS
//
// A CMD files every material under a costume part (app.CostumeMaterialData
// .MaterialData.Type), and the game only applies an entry to the mesh of that
// part. Some stock CMDs file a material under the wrong part (C. Viper C1
// Color 1 keeps its hair under Body) or leave it out (Ingrid C2 Color 2 has
// none of her hair materials). Editing those slots changes nothing in game.
//
// This module works out which part each material belongs to and what a CMD
// needs so all of them can be reached. It only plans; the bytes are written by
// placeMaterialClusters() in rsz-instance-writer.js.
// ============================================================

/** Mesh folder number -> app.CostumeMaterialData.ePartsType (Body, Head, Hair). */
const PART_TYPE_BY_FOLDER = Object.freeze({ "00": 1, "01": 0, "02": 2 });
const PART_TYPES = Object.freeze(Object.values(PART_TYPE_BY_FOLDER));

/** Part type of an MDF path such as ".../esf030_001_02_v00.mdf2.31", or null for props and custom names. */
export function partTypeForMdfPath(path) {
    const filename = String(path ?? "").split(/[\\/]/).pop();
    const match = /esf\d{3}_\d{3}_(\d{2})(?:_|\.)/i.exec(filename);
    return PART_TYPE_BY_FOLDER[match?.[1]] ?? null;
}

function addExpected(expected, partType, name, colors) {
    if (!name || !colors.length) return;
    const key = `${partType}|${name}`;
    const current = expected.get(key) ?? { partType, name, colorCount: 0, defaults: new Map() };
    for (const color of colors) {
        current.colorCount = Math.max(current.colorCount, color.index + 1);
        if (!current.defaults.has(color.index)) current.defaults.set(color.index, color.cmdRgba.slice());
    }
    expected.set(key, current);
}

/**
 * Colorable materials of one costume, each with the part its mesh is loaded as.
 *   modMaterials   materials of the loaded mod: [{ name, sourcePath, customizeColors }]
 *   stockFiles     stock MDFs: [{ path, costumeFolder, materials: [{ name, customizeColors }] }]
 * A part the mod supplies replaces the stock part. A costume without its own file for a part
 * uses the shared "000" folder, like the game does.
 *
 * Also returns what is needed to call an entry misfiled: `knownParts` (parts some material file
 * describes) and `owned` ("part|name" of every material those files list, stock ones included for
 * the parts a mod covers, because a mod's file may simply leave a material out).
 */
export function expectedMaterialParts({ modMaterials = [], stockFiles = [], costumeFolder } = {}) {
    const expected = new Map();
    const covered = new Set();
    const owned = new Map();
    for (const material of modMaterials) {
        const partType = partTypeForMdfPath(material.sourcePath);
        if (partType === null) continue;
        covered.add(partType);
        addExpected(expected, partType, material.name, material.customizeColors ?? []);
        owned.set(`${partType}|${material.name}`, partType);
    }
    for (const partType of PART_TYPES) {
        const files = stockFiles.filter(file => partTypeForMdfPath(file.path) === partType);
        const own = files.filter(file => file.costumeFolder === costumeFolder);
        for (const file of own.length ? own : files.filter(file => file.costumeFolder === "000")) {
            for (const material of file.materials) {
                owned.set(`${partType}|${material.name}`, partType);
                if (!covered.has(partType)) addExpected(expected, partType, material.name, material.customizeColors ?? []);
            }
        }
    }
    return {
        materials: [...expected.values()],
        coveredParts: covered,
        knownParts: new Set(owned.values()),
        owned: new Set(owned.keys()),
    };
}

/** Cluster instance id -> part type, from parsed CMD instances. */
export function clusterPartTypes(parsedInstances) {
    const parts = new Map();
    for (const instance of parsedInstances ?? []) {
        if (instance?.typeName !== "app.CostumeMaterialData.MaterialData") continue;
        for (const reference of instance.fields?.Clusters?.values ?? []) {
            if (!parts.has(reference.instanceId)) parts.set(reference.instanceId, instance.fields?.Type?.value);
        }
    }
    return parts;
}

/**
 * What a CMD needs so every expected material can be reached (`expected`: expectedMaterialParts()).
 *   moves  entries filed under a body/head/hair part known not to have such a material
 *   adds   materials the CMD does not list for their part
 * `canAdd(material)` may veto an addition. Entries under other parts (props) stay where they are.
 * A name the CMD already lists under another body/head/hair part that uses it is not added again:
 * edits, sync and Freecam imports find materials by name.
 */
export function planMaterialPartRepair(parsedInstances, { materials, knownParts, owned }, { canAdd = () => true } = {}) {
    const parts = clusterPartTypes(parsedInstances);
    const clusters = [...parts].map(([instanceId, partType]) => ({
        instanceId, partType, name: parsedInstances[instanceId]?.fields?.Name?.value,
    }));
    const present = new Set(clusters.map(cluster => `${cluster.partType}|${cluster.name}`));
    // A new entry is modelled on an existing one; an empty placeholder CMD has none.
    const hasModel = clusters.some(cluster => parsedInstances[cluster.instanceId]?.fields?.CustomizeColors?.values?.length);
    const moved = new Set();
    const moves = [];
    const adds = [];
    for (const material of materials) {
        if (present.has(`${material.partType}|${material.name}`)) continue;
        const misfiled = clusters.find(cluster => (
            cluster.name === material.name
            && knownParts.has(cluster.partType)
            && !owned.has(`${cluster.partType}|${cluster.name}`)
            && !moved.has(cluster.instanceId)
        ));
        if (misfiled) {
            moved.add(misfiled.instanceId);
            moves.push({ clusterInstanceId: misfiled.instanceId, partType: material.partType, name: material.name });
            continue;
        }
        const listed = clusters.some(cluster => cluster.name === material.name && PART_TYPES.includes(cluster.partType))
            || adds.some(added => added.name === material.name);
        if (hasModel && !listed && canAdd(material)) adds.push(material);
    }
    return { moves, adds };
}
