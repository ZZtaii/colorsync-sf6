// Read-only bridge. Renderer values are linear; editable CMD bytes remain owned
// by the existing app mutation/export pipeline. No geometry or game assets here.
import { cmdRgbaToLinearFloatRgba } from './sf6-color-space.js';
import { readHairSettings } from './hair-highlights.js';

const rgba = value => Array.isArray(value) && value.length === 4 && value.every(Number.isFinite)
    ? value.slice() : null;
const raw = slot => {
    const bytes = slot?.color ? rgba(['r', 'g', 'b', 'a'].map(key => slot.color[key])) : null;
    return bytes?.every(v => Number.isInteger(v) && v >= 0 && v <= 255) ? bytes : null;
};
const linear = value => value ? cmdRgbaToLinearFloatRgba(value) : null;
const id = parts => JSON.stringify(parts);

export function previewPaletteId(cmd) {
    const m = cmd?.metadata ?? {};
    return id([m.esfId ?? null, m.costumeFolder ?? null, m.variant ?? null,
        m.paletteFolder ?? m.paletteNumber ?? null, m.version ?? null, cmd?.file?.name ?? null]);
}

export function previewMaterialId(cmd, cluster) {
    return id([previewPaletteId(cmd), cluster.instanceId, cluster.name]);
}

function partTypes(cmd, cluster) {
    if (Array.isArray(cluster.materialPartTypes)) return [...new Set(cluster.materialPartTypes)];
    return [...new Set((cmd.instanceParse?.parsedInstances ?? []).filter(instance =>
        instance.typeName === 'app.CostumeMaterialData.MaterialData'
        && instance.fields?.Clusters?.values?.some(ref => ref.instanceId === cluster.instanceId))
        .map(instance => instance.fields?.Type?.value).filter(Number.isInteger))];
}

function originalBytes(cmd, slot) {
    const buffer = cmd.semanticBaselineBuffer ?? cmd.originalBuffer;
    const offset = slot.color?.absoluteOffset;
    if (!(buffer instanceof ArrayBuffer) || !Number.isInteger(offset) || offset < 0 || offset + 4 > buffer.byteLength) return null;
    return Array.from(new Uint8Array(buffer, offset, 4));
}

function baselineEnabled(cmd, slot) {
    const buffer = cmd.semanticBaselineBuffer ?? cmd.originalBuffer;
    const offset = slot.enable?.absoluteOffset;
    const length = slot.enable?.byteLength ?? 1;
    if (!(buffer instanceof ArrayBuffer) || !Number.isInteger(offset) || offset < 0 || offset + length > buffer.byteLength) return null;
    return Array.from(new Uint8Array(buffer, offset, length)).some(Boolean);
}

// Which color an inactive slot shows:
// 1. The color of the costume's Default file, when it lists the slot (lib/default-file-colors.js).
//    #808080 there means "never set" and does not count.
// 2. For a stock material that file does not reach, its material file's default.
// 3. Without that knowledge (new fighters, materials a mod adds), the color stored on the inactive
//    slot, unless that is a placeholder (#808080 never set, #BBBBBB neutral), then the material file.
// A mod's material file wins over both where the mod or an edit made here really changed it,
// because that is where this editor writes Color 1 edits.
const NEUTRAL_LINEAR = 128 / 255;
const isNeutralDefault = values => values.slice(0, 3).every(v => Math.abs(v - NEUTRAL_LINEAR) < 0.012);
const isFlat = (bytes, level) => bytes.slice(0, 3).every(v => Math.abs(v - level) <= 1);
const isPlaceholderBytes = bytes => isFlat(bytes, 128) || isFlat(bytes, 187) || isFlat(bytes, 188);
const isSameColor = (a, b) => a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) < 0.02);

/**
 * Bytes an inactive slot shows instead of its material default, or null when the material default
 * applies. `modMaterial`: the default comes from a material file in the mod. `edited`: it was
 * changed in this session.
 */
export function storedDefaultBytes(slot, { modMaterial = false, edited = false } = {}) {
    const values = rgba(slot?.mdfFallbackLinearRgba);
    if (slot?.enabled !== false || edited) return null;
    const listed = slot.defaultFileRgb && !isFlat(slot.defaultFileRgb, 128) ? [...slot.defaultFileRgb, 255] : null;
    if (!values) return listed;
    const stock = rgba(slot.stockDefaultLinearRgba);
    if (modMaterial && !isNeutralDefault(values) && !(listed && stock && isSameColor(values, stock))) return null;
    // A stock material the Default file does not reach: only its material file counts.
    if (slot.defaultFileRgb === null) return null;
    const bytes = listed ?? raw(slot);
    if (!bytes || (!listed && isPlaceholderBytes(bytes))) return null;
    // Same color either way: keep the material file's exact floats.
    return isSameColor(linear(bytes), values) ? null : bytes;
}

/** storedDefaultBytes() with what the loaded mod says about the slot's material file. */
export function inactiveSlotBytes(slot, state) {
    const record = state.materialDefaultBuffers?.get(slot.mdfFallbackPath);
    const original = originalDefault(slot, record), values = rgba(slot.mdfFallbackLinearRgba);
    return storedDefaultBytes(slot, { modMaterial: !!record, edited: !!original && !!values && original.some((v, i) => v !== values[i]) });
}

function originalDefault(slot, record) {
    const candidates = (record?.originalMaterials ?? []).filter(m => m.name === slot.materialName);
    return candidates.length === 1 ? rgba(candidates[0].customizeColors?.find(c => c.index === slot.index)?.linearRgba) : null;
}

function fallback(slot, state) {
    const values = rgba(slot.mdfFallbackLinearRgba), stored = inactiveSlotBytes(slot, state);
    if (stored) { const color = linear(stored); return { values: color, source: 'cmd-default', baseline: color.slice() }; }
    if (!values) return { values: null, source: 'unresolved', baseline: null };
    const record = state.materialDefaultBuffers?.get(slot.mdfFallbackPath);
    if (!record) return { values, source: 'stock-mdf', baseline: values.slice() };
    // Before an edit the slot showed what its original default shows.
    const original = originalDefault(slot, record);
    const before = original && storedDefaultBytes({ ...slot, mdfFallbackLinearRgba: original }, { modMaterial: true });
    return { values, source: 'mod-mdf', baseline: before ? linear(before) : original };
}

/** What a slot that is on now showed while it was still off. */
function offBaseline(cmd, slot, state) {
    const bytes = originalBytes(cmd, slot);
    if (!bytes) return null;
    const [r, g, b, a] = bytes;
    return fallback({ ...slot, enabled: false, color: { ...slot.color, r, g, b, a } }, state).baseline;
}

// `hairBuffer(cmd)` gives the bytes to read hair settings from: the app passes the CMD with the highlights
// an export would write, so the preview shows those. Without it the working buffer is used.
export function buildMaterialPreviewState(state, { revision = 0, hairBuffer = null } = {}) {
    const cmd = state.cmdEntries?.[state.activeCmdIndex ?? 0];
    const snapshot = { schema: 'colorsync.material-preview', version: 1, game: 'sf6',
        resourceVersion: null, revision, palette: null, materials: [], diagnostics: [
            'Material values only. Geometry, texture masks and native REasy rendering are not loaded.',
        ] };
    if (!cmd) return snapshot;
    const m = cmd.metadata ?? {};
    snapshot.palette = { id: previewPaletteId(cmd), character: m.esfId ?? null,
        costume: m.costumeFolder ?? null, variant: m.variant ?? null, paletteNumber: m.paletteNumber ?? null };
    const duplicateIds = new Set();
    const hairBytes = hairBuffer?.(cmd) ?? cmd.workingBuffer ?? null, parsedInstances = cmd.instanceParse?.parsedInstances;
    for (const cluster of cmd.colorClusters ?? []) {
        const materialId = previewMaterialId(cmd, cluster);
        if (duplicateIds.has(materialId)) throw new Error('Ambiguous preview material identity.');
        duplicateIds.add(materialId);
        const material = { id: materialId, name: cluster.name, clusterInstanceId: cluster.instanceId,
            partTypes: partTypes(cmd, cluster), parameters: [], scalarParameters: [] };
        const hair = hairBytes instanceof ArrayBuffer && parsedInstances ? readHairSettings(hairBytes, parsedInstances, cluster) : null;
        if (hair && Object.keys(hair).length) material.hairSettings = hair;
        const seenSlots = new Set();
        for (const slot of cluster.colors ?? []) {
            if (!Number.isInteger(slot.index) || slot.index < 0 || seenSlots.has(slot.index)) {
                snapshot.diagnostics.push(`Skipped ambiguous slot in ${cluster.name}.`);
                continue;
            }
            seenSlots.add(slot.index);
            // The live slot model follows Blend Rate edits; the parsed instances
            // only hold the values read when the CMD was loaded.
            const live=slot.surface?.blendRate;
            let rateEnabled=live?live.enabled===true:false, rateValue=live?.value;
            if(!live){
                const instances=cmd.instanceParse?.parsedInstances??[];
                const option=Number.isInteger(slot.optionInstanceId)?instances.find(i=>i.index===slot.optionInstanceId):null;
                const rateRef=option?.fields?.BlendRate;
                const rate=rateRef?.kind==='object'?instances.find(i=>i.index===rateRef.instanceId):null;
                rateEnabled=rate?.fields?.Enable?.kind==='bool'&&rate.fields.Enable.value===true;
                rateValue=rate?.fields?._Value?.value;
            }
            // Color 1 of a mod keeps an inactive Blend Rate in the mod MDF; follow edits made there.
            let rateSource='cmd';
            const modRate=!rateEnabled?(slot.surfaceDefaultTargets?.blendRate?.[0]?.customizeScalars??[]).find(s=>s.key==='blendRate'&&s.index===slot.index):null;
            if(modRate){rateEnabled=true;rateValue=modRate.value;rateSource='mod-mdf';}
            if(rateEnabled){
                const value=rateValue;
                if(typeof value==='number'&&Number.isFinite(value))material.scalarParameters.push({name:`CustomizeColor_${slot.index}_BlendRate`,values:[value],enabled:true,source:rateSource});
                else snapshot.diagnostics.push(`${cluster.name} / CustomizeColor_${slot.index}_BlendRate: active CMD rate is invalid.`);
            }
            // Roughness / Metalness offsets: the CMD value when it is on, otherwise a Color 1
            // value kept (and possibly edited) in the mod MDF. Off and unedited: the preview's MDF.
            for(const [key,name] of [['roughness',`CustomizeRoughness_${slot.index}`],['metalness',`CustomizeMetal_${slot.index}`]]){
                const field=slot.surface?.[key];
                let value=null,source='cmd';
                if(field?.enabled===true)value=field.value;
                else{const mod=(slot.surfaceDefaultTargets?.[key]?.[0]?.customizeScalars??[]).find(s=>s.key===key&&s.index===slot.index);if(mod){value=mod.value;source='mod-mdf';}}
                if(typeof value==='number'&&Number.isFinite(value))material.scalarParameters.push({name,values:[value],enabled:true,source});
            }

            const defaults = fallback(slot, state);
            const enabled = slot.enabled === true;
            const bytes = raw(slot);
            let values = enabled ? linear(bytes) : slot.enabled === false ? defaults.values : null;
            let source = enabled && values ? 'cmd' : slot.enabled === false ? defaults.source : 'unresolved';
            const wasEnabled = baselineEnabled(cmd, slot);
            const baselineValues = wasEnabled === true ? linear(originalBytes(cmd, slot))
                : wasEnabled === false ? (enabled ? offBaseline(cmd, slot, state) : defaults.baseline) : null;
            const editable = !slot.error && !!slot.color && Number.isInteger(slot.color.absoluteOffset)
                && !slot.materialEditBlockedReason;
            const targets = (slot.materialDefaultTargets ?? []).map(t => ({ sourcePath: t.sourcePath, materialIndex: t.materialIndex,
                values: rgba(t.customizeColors?.find(c => c.index === slot.index)?.linearRgba) }));
            if (!enabled && targets.length > 1 && targets.some(t => JSON.stringify(t.values) !== JSON.stringify(targets[0].values))) {
                values = null; source = 'unresolved';
                snapshot.diagnostics.push(`${cluster.name} / CustomizeColor_${slot.index}: component defaults differ; resolve a component before rendering.`);
            }
            if (!enabled && slot.materialEditBlockedReason) { values = null; source = 'unresolved'; }
            material.parameters.push({ id: id([materialId, slot.index]), name: `CustomizeColor_${slot.index}`,
                slotIndex: slot.index, values, baselineValues, source, enabled, editable,
                blockedReason: editable ? null : slot.materialEditBlockedReason || slot.error || 'No writable CMD slot.',
                cmdRgba: bytes, targets, defaultSourcePath: slot.mdfFallbackPath ?? null });
            if (!values) snapshot.diagnostics.push(`${cluster.name} / CustomizeColor_${slot.index}: effective color is unknown.`);
        }
        snapshot.materials.push(material);
    }
    return snapshot;
}

// Explicit commands must carry a fresh revision. Never match by name alone.
export function resolvePreviewCommand(snapshot, command) {
    if (command?.revision !== snapshot.revision) throw new Error('Preview state changed; refresh before editing.');
    const material = snapshot.materials.find(m => m.id === command.materialId);
    const parameter = material?.parameters.find(p => p.id === command.parameterId);
    if (!parameter) throw new Error('Unknown preview material or slot.');
    if (command.type === 'select') return { material, parameter };
    if (command.type !== 'edit') throw new Error('Unsupported preview command.');
    if (!parameter.editable) throw new Error(parameter.blockedReason);
    const bytes = rgba(command.cmdRgba);
    if (!bytes || bytes.some(c => !Number.isInteger(c) || c < 0 || c > 255)) throw new Error('Edits require four CMD RGBA bytes.');
    return { material, parameter, cmdRgba: bytes };
}
