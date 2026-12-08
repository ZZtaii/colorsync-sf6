import { parseMdfMaterialNames } from './mdf-materials.js';
import { parseReTex, decodeReTex } from './re-tex-parser.js';
import { constantTextureFor } from './sf6-constant-textures.js';

const normalized = p => String(p).replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
const isMdf = p => /\.mdf2\.\d+$/i.test(p);
const isTex = p => /\.tex\.\d+$/i.test(p);
/** Where the "natives" folder starts in a path: a whole folder name, so "Hair Alternatives/natives" is not cut inside a word. -1 when absent. */
const nativesAt = path => { const match = /(?:^|\/)natives\//i.exec(path); return match ? match.index + (match[0][0] === '/' ? 1 : 0) : -1; };

/** Name of the mod folder a file sits in (the folder that holds its "natives"), or ''. */
export function modFolderOf(path) {
    const clean = String(path).replace(/\\/g, '/'), cut = nativesAt(clean);
    return cut > 0 ? clean.slice(0, cut).replace(/\/+$/, '').split('/').pop() : '';
}
// Option folders a modder marks as the default one ("2) Def dtmai", "Default", "3) reg full bf", "No Oil").
// Not "original": it usually names one stock feature ("Skirt Original Hairstyle"), not the outfit.
const DEFAULT_OPTION = /(?:^|[^a-z])(?:def|default|main|base|standard|vanilla|normal|regular|reg|clean)(?:[^a-z]|$)|(?:sweat|oil|shine)\s*off|(?:^|[^a-z])no\s*(?:sweat|oil|shine|dmg|damage|blood)/i;
// Material looks offered beside the plain one: battle damage, oil, sweat, shine ("2) bdmg", "dmgc2", "Oilyskin").
const EFFECT_OPTION = /(?:^|[^a-z])(?:b?dmg|damaged?|battle\s*(?:dmg|damaged?)|oil|oily|sweat|sweaty|shine|shiny|glossy|torn|dirty|blood|bloody)(?=[^a-z]|$|c\d|skin)/i;
const optionRank = folder => (!folder ? 0 : DEFAULT_OPTION.test(folder) ? 1 : EFFECT_OPTION.test(folder) ? 3 : 2);
const nameWords = name => name.toLowerCase().match(/[a-z]+|\d+/g) ?? [];
/** True when every word of `short` appears in `long`, in order, and `long` has more. */
function addsWords(short, long) {
    if (short.length >= long.length) return false;
    let at = 0;
    for (const word of long) if (word === short[at]) at++;
    return at === short.length;
}
function comparePaths(a, b) {
    const x = String(a).replace(/\\/g, '/').split('/'), y = String(b).replace(/\\/g, '/').split('/');
    for (let i = 0; i < Math.min(x.length, y.length); i++) {
        if (x[i] !== y[i]) return x[i].localeCompare(y[i]) || (x[i] < y[i] ? -1 : 1);
    }
    return x.length - y.length;
}
/**
 * Comparator for copies of one file that several option folders of a mod offer (skin, shine or leg
 * options), judged against the other folders in `paths`: files outside any mod folder first, then a
 * folder named as the default one, then plain options, then damage, oil, sweat or shine looks. Then
 * a base option before options that add words to it ("def bf" before "def bf thicc", "Gore Magala"
 * before "Gore Magala - No wings", "Mai_C1_L_swap" before "Mai_C1_L+Chest_swap"), then by path.
 * Each folder gets fixed keys, so the order is the same whatever order the files come in.
 */
export function modOptionOrder(paths) {
    const folders = [...new Set([...paths].map(modFolderOf))];
    const words = new Map(folders.map(folder => [folder, nameWords(folder)]));
    const depth = new Map(folders.map(folder => [folder, folders.filter(other => addsWords(words.get(other), words.get(folder))).length]));
    const keys = folder => [optionRank(folder), depth.get(folder) ?? 0];
    return (a, b) => {
        const [ra, da] = keys(modFolderOf(a)), [rb, db] = keys(modFolderOf(b));
        return ra - rb || da - db || comparePaths(a, b);
    };
}
/** The paths in mod option order (modOptionOrder). */
export const sortModOptions = paths => [...paths].sort(modOptionOrder(paths));

/**
 * Finds the one MDF that belongs to a mesh: same folder and stem first, then a native-path match.
 * `hint` is the material file the costume's scene names for this mesh ("product/model/...mdf2");
 * it wins when present, preferring a copy in the mesh's own mod folder. A mod split into option
 * folders often ships the material file only in other folders, once per option: the default
 * option's copy is used (modOptionOrder). Two different material files in the mesh's own folder
 * are ambiguous (null).
 */
export function findMeshMdf(entries, meshPath, hint = null) {
    const stem = normalized(meshPath).replace(/\.mesh\.\d+$/, '');
    const keys = Object.keys(entries ?? {}).filter(isMdf);
    const order = modOptionOrder(keys);
    const cut = nativesAt(stem), ownRoot = cut < 0 ? null : stem.slice(0, cut) + 'natives/';
    if (hint) {
        const wanted = 'natives/stm/' + normalized(hint).replace(/^natives\/stm\//, '').replace(/\.mdf2(?:\.\d+)?$/, '');
        const named = keys.filter(p => { const path = normalized(p).replace(/\.mdf2\.\d+$/, ''); return path === wanted || path.endsWith('/' + wanted); }).sort(order);
        // Copies in the mesh's own folder are versions of the one file the scene names.
        const local = ownRoot == null ? [] : named.filter(p => normalized(p).startsWith(ownRoot));
        if (local.length) return local[0];
        if (named.length) return named[0];
    }
    const matches = keys.filter(p => [stem, stem + '_v00'].includes(normalized(p).replace(/\.mdf2\.\d+$/, '')));
    if (matches.length) return matches.length === 1 ? matches[0] : null;
    const elsewhere = wanted => {
        const native = nativesAt(wanted);
        if (native < 0) return [];
        const suffix = wanted.slice(native);
        return keys.filter(p => {
            const path = normalized(p).replace(/\.mdf2\.\d+$/, '');
            return [suffix, suffix + '_v00'].some(s => path === s || path.endsWith('/' + s));
        });
    };
    const fallback = elsewhere(stem).sort(order);
    if (fallback.length) return fallback[0];
    // A variant left beside the real file ("No Cape esf009_001_01.mesh") has no material file of its
    // own name. It uses the one of its costume part folder: next to it first, then from another root.
    const part = stem.match(/^(.*\/(esf\d+)\/([^/]+)\/(\d{2}))\/[^/]+$/);
    if (!part) return null;
    const canonical = `${part[1]}/${part[2]}_${part[3]}_${part[4]}`;
    if (canonical === stem) return null;
    const beside = keys.filter(p => [canonical, canonical + '_v00'].includes(normalized(p).replace(/\.mdf2\.\d+$/, '')));
    if (beside.length) return beside.length === 1 ? beside[0] : null;
    return elsewhere(canonical).sort(order)[0] ?? null;
}

/**
 * Finds a texture by its MDF reference. A copy inside the mesh's own mod root wins (two there are
 * ambiguous); otherwise copies in other option folders are chosen like material files (modOptionOrder).
 */
export function findTextureEntry(entries, reference, meshPath = '') {
    let target = normalized(reference).replace(/\.tex(?:\.\d+)?$/, '');
    if (!target.startsWith('natives/')) target = 'natives/stm/' + target;
    const all = Object.keys(entries ?? {}).filter(isTex).filter(p => {
        const path = normalized(p).replace(/\.tex\.\d+$/, '');
        return path === target || path.endsWith('/' + target);
    });
    const mesh = normalized(meshPath), cut = nativesAt(mesh);
    if (cut >= 0) {
        const prefix = mesh.slice(0, cut);
        const local = all.filter(p => normalized(p).startsWith(prefix + 'natives/'));
        if (local.length === 1) return local[0];
        if (local.length > 1) return null;
    }
    return all.length > 1 ? sortModOptions(all)[0] : all[0] ?? null;
}

/** Largest mip that fits the preview budget. Falls back to the smallest mip the file has. */
export function pickPreviewMip(mips, limit = 512) {
    const index = mips.findIndex(m => m.width <= limit && m.height <= limit);
    return index < 0 ? mips.length - 1 : index;
}

export function createBrowserAssetResolver(entries, meshPath, { textureLimit = 512, mdfFor = null } = {}) {
    const mdfPath = findMeshMdf(entries, meshPath, mdfFor?.(meshPath) ?? null), cache = new Map();
    const bytes = mdfPath ? entries[mdfPath] : null;
    const mdfMaterials = bytes
        ? parseMdfMaterialNames(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), mdfPath, { lenient: true })
        : [];
    return {
        meshPath, mdfPath, mdfMaterials,
        sourceMdfBytes: () => bytes,
        async resolveTexture(descriptor) {
            const path = findTextureEntry(entries, descriptor.path, meshPath);
            if (!path) return constantTextureFor(descriptor.path);
            if (cache.has(path)) return cache.get(path);
            const parsed = parseReTex(entries[path]);
            const mipLevel = pickPreviewMip(parsed.mips, textureLimit);
            const texture = decodeReTex(parsed, { mipLevel });
            texture.previewMipLevel = mipLevel;
            texture.srgb = parsed.srgb;
            texture.sourceFormat = parsed.format;
            cache.set(path, texture);
            return texture;
        },
    };
}

export async function readPreviewAssetsZip(buffer) {
    const { unzip } = await import('./fflate.js');
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (bytes.length > 200 * 1024 * 1024) throw new Error('Supporting ZIP exceeds 200 MiB.');
    return new Promise((resolve, reject) => {
        let total = 0, invalid = null;
        const names = new Set();
        unzip(bytes, {
            filter(file) {
                const path = normalized(file.name);
                if (!/\.(?:tex|mdf2|mesh)\.\d+$/.test(path)) return false;
                if (path.split('/').includes('..') || names.has(path)) { invalid = 'Ambiguous or unsafe supporting asset path.'; return false; }
                names.add(path);
                total += file.originalSize;
                if (!Number.isFinite(total) || total > 256 * 1024 * 1024) { invalid = 'Supporting assets exceed 256 MiB unpacked.'; return false; }
                return true;
            },
        }, (error, files) => { if (error || invalid) reject(error ?? new Error(invalid)); else resolve(files); });
    });
}

export function previewMaterialSignature(material) {
    return JSON.stringify({
        name: material.name, mmtrPath: material.mmtrPath,
        textures: [...(material.textures ?? [])].map(t => [t.slot, t.path]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
        parameters: [...(material.parameters ?? [])].map(p => [p.name, p.values]).sort((a, b) => a[0].localeCompare(b[0])),
        customizeColors: [...(material.customizeColors ?? [])].map(p => [p.index, p.linearRgba]).sort((a, b) => a[0] - b[0]),
    });
}

/**
 * Resolver for a scene made of several meshes (head, body, hair ...).
 *
 * Each mesh keeps its own MDF, so two meshes may both use a material name such as
 * esf_Hair00 with different contents. `materialFor(meshIndex, name)` answers from the
 * mesh's own MDF; `mdfMaterials` stays as the de-duplicated list for name-only callers.
 */
export function createBrowserSceneAssetResolver(entries, paths, options) {
    const resolvers = paths.map(path => createBrowserAssetResolver(entries, path, options));
    const textureOwners = new Map(), materialOwners = new Map(), materials = [];
    for (const resolver of resolvers) for (const material of resolver.mdfMaterials) {
        materialOwners.set(material, resolver);
        for (const texture of material.textures ?? []) textureOwners.set(texture, resolver);
        const signature = previewMaterialSignature(material);
        if (!materials.some(m => m.name === material.name && previewMaterialSignature(m) === signature)) materials.push(material);
    }
    return {
        resolvers,
        mdfMaterials: materials,
        missingMdfPaths: resolvers.filter(r => !r.mdfPath).map(r => r.meshPath),
        materialFor(meshIndex, name) {
            const found = (resolvers[meshIndex]?.mdfMaterials ?? []).filter(m => m.name === name);
            return found.length === 1 ? found[0] : null;
        },
        sourceMdfBytes: material => materialOwners.get(material)?.sourceMdfBytes() ?? null,
        async resolveTexture(descriptor) {
            const owner = textureOwners.get(descriptor);
            if (owner) return owner.resolveTexture(descriptor);
            for (const resolver of resolvers) {
                const texture = await resolver.resolveTexture(descriptor);
                if (texture) return texture;
            }
            return null;
        },
    };
}

/** Joins meshes into one scene. `materialMeshIndex[i]` records which mesh a scene material came from. */
export function combinePreviewMeshes(meshes) {
    const parts = [], materialNames = [], materialMeshIndex = [];
    meshes.forEach((mesh, meshIndex) => {
        const offset = materialNames.length;
        materialNames.push(...mesh.materialNames);
        materialMeshIndex.push(...mesh.materialNames.map(() => meshIndex));
        parts.push(...mesh.parts.map(part => ({ ...part, materialIndex: part.materialIndex + offset })));
    });
    return { parts, materialNames, materialMeshIndex, warnings: [...new Set(meshes.flatMap(m => m.warnings ?? []))] };
}
