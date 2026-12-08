import test from 'node:test';import assert from 'node:assert/strict';
import {findMeshMdf,findTextureEntry,sortModOptions,modFolderOf} from '../lib/browser-asset-resolver.js';
test('MDF association prefers component and permits unique exact native-path fallback',()=>{const mesh='component/natives/stm/model/a.mesh.230110883';assert.equal(findMeshMdf({'component/natives/stm/model/a_v00.mdf2.31':0},mesh),'component/natives/stm/model/a_v00.mdf2.31');assert.equal(findMeshMdf({'other/natives/stm/model/a_v00.mdf2.31':0},mesh),'other/natives/stm/model/a_v00.mdf2.31');assert.equal(findMeshMdf({'component/natives/stm/model/a_v00.mdf2.31':0,'component/natives/stm/model/a.mdf2.31':0},mesh),null);});
test('texture association requires complete path and prefers the mesh component',()=>{const entries={'one/natives/stm/model/a.tex.9':0,'two/natives/stm/model/a.tex.9':0};assert.equal(findTextureEntry(entries,'model/a.tex','one/natives/stm/model/a.mesh.1'),'one/natives/stm/model/a.tex.9');assert.equal(findTextureEntry(entries,'a.tex'),null);
  // Two copies in the mesh's own component stay ambiguous.
  assert.equal(findTextureEntry({'one/natives/stm/model/a.tex.9':0,'one/natives/stm/model/a.tex.10':0},'model/a.tex','one/natives/stm/model/a.mesh.1'),null);
  // Copies only in other option folders: the default option's, as for material files.
  const tex=folder=>`(Drive tech mai)/${folder}/natives/stm/product/model/esf/esf028/005/01/band_atos.tex.241101895`;
  assert.equal(findTextureEntry({[tex('hide ponytail dtmai')]:0,[tex('1) Main files dtmai')]:0},'product/model/esf/esf028/005/01/band_atos.tex','(Drive tech mai)/3) def bf dtmai/natives/stm/product/model/esf/esf028/005/01/esf028_005_01.mesh.230110883'),tex('1) Main files dtmai'));
  assert.equal(findTextureEntry(entries,'model/a.tex'),'one/natives/stm/model/a.tex.9');});
test('supporting assets ZIP includes only bounded asset data',async()=>{const {zipSync}=await import('../lib/fflate.js');const {readPreviewAssetsZip}=await import('../lib/browser-asset-resolver.js');const data=await readPreviewAssetsZip(zipSync({'natives/stm/a.tex.1':new Uint8Array([1]),'note.txt':new Uint8Array([2])}));assert.deepEqual(Object.keys(data),['natives/stm/a.tex.1']);await assert.rejects(readPreviewAssetsZip(zipSync({'../a.tex.1':new Uint8Array([1])})),/unsafe/);});

test('scene combination preserves part identity offsets without mutating inputs',async()=>{const {combinePreviewMeshes}=await import('../lib/browser-asset-resolver.js');const a={materialNames:['a'],parts:[{materialIndex:0}]},b={materialNames:['b'],parts:[{materialIndex:0}]};const scene=combinePreviewMeshes([a,b]);assert.deepEqual(scene.materialNames,['a','b']);assert.deepEqual(scene.parts.map(p=>p.materialIndex),[0,1]);assert.equal(b.parts[0].materialIndex,0);});
test('option folders share one material file: the default option is used, never none',()=>{
  const mdf=folder=>`(Drive tech mai)/${folder}/natives/stm/product/model/esf/esf028/005/01/esf028_005_01_v00.mdf2.31`;
  const entries={[mdf('2) bdmg dtmai')]:0,[mdf('2) shiny dtmai')]:0,[mdf('2) Def dtmai')]:0,[mdf('2) oily dtmai')]:0};
  const mesh='(Drive tech mai)/3) def bf dtmai thicc/natives/stm/product/model/esf/esf028/005/01/esf028_005_01.mesh.230110883';
  assert.equal(findMeshMdf(entries,mesh),mdf('2) Def dtmai'));
  assert.equal(findMeshMdf(entries,mesh,'product/model/esf/esf028/005/01/esf028_005_01_v00.mdf2'),mdf('2) Def dtmai'));
  // Without a default-named folder the first folder by name is used.
  assert.equal(findMeshMdf({'c/natives/stm/model/b_v00.mdf2.31':0,'a/natives/stm/model/b_v00.mdf2.31':0},'other/natives/stm/model/b.mesh.1'),'a/natives/stm/model/b_v00.mdf2.31');
  // Two material files in the mesh's own folder are still ambiguous.
  assert.equal(findMeshMdf({'m/natives/stm/model/b.mdf2.31':0,'m/natives/stm/model/b_v00.mdf2.31':0},'m/natives/stm/model/b.mesh.1'),null);
  // With the scene's hint, versions of the named file in the mesh's own folder win over other folders.
  const own=v=>`(Drive tech mai)/3) def bf dtmai thicc/natives/stm/product/model/esf/esf028/005/01/esf028_005_01_v00.mdf2.${v}`;
  assert.equal(findMeshMdf({...entries,[own(31)]:0,[own(40)]:0},mesh,'product/model/esf/esf028/005/01/esf028_005_01_v00.mdf2'),own(31));
});

test('mod options order: default folder first, then folder by folder',()=>{
  const mesh=folder=>`(Drive tech mai)/${folder}/natives/stm/product/model/esf/esf028/005/01/esf028_005_01.mesh.230110883`;
  const sorted=['3) panty bf dtmai','3) def bf dtmai thicc','3) def shoes dtmai','3) def bf dtmai'].map(mesh);
  const sorted2=sortModOptions(sorted);
  // Base options first ("def bf" and "def shoes"), then the options that add words to them ("thicc").
  assert.deepEqual(sorted2.map(modFolderOf),['3) def bf dtmai','3) def shoes dtmai','3) def bf dtmai thicc','3) panty bf dtmai']);
  assert.equal(modFolderOf('natives/stm/a.mesh.1'),'');
  // "natives" is a whole folder name, not the end of "Alternatives".
  assert.equal(modFolderOf('Hair Alternatives/natives/stm/a.mesh.1'),'Hair Alternatives');
  // The same order whatever order the files come in (no cycles such as Skirt < Long Skirt < Pants < Skirt).
  const cyc=['Skirt','Long Skirt','Pants'].map(f=>`${f}/natives/stm/a.mesh.1`);
  const orders=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]].map(o=>sortModOptions(o.map(i=>cyc[i])).map(modFolderOf).join('|'));
  assert.equal(new Set(orders).size,1);
  assert.deepEqual(orders[0].split('|'),['Pants','Skirt','Long Skirt']);
  assert.equal(sortModOptions(['x/natives/stm/a.mesh.1','natives/stm/a.mesh.1'])[0],'natives/stm/a.mesh.1');
  // Names from real mods (checked against a library of 653 mod ZIPs).
  const first=(...folders)=>modFolderOf(sortModOptions(folders.map(f=>`${f}/natives/stm/a.mesh.1`))[0]);
  // The plain look before damage, oil, sweat or shine options; "Sweat off" is the plain one.
  assert.equal(first('2) Shine gothmaic1','2) def gothmaic1'),'2) def gothmaic1');
  assert.equal(first('2) dmg skin mai md','2) sweat off skin mai md'),'2) sweat off skin mai md');
  assert.equal(first('2) Oilyskin cgmai c2','2) Sweat off CgMai c2'),'2) Sweat off CgMai c2');
  assert.equal(first('2) bdmg dtmai','2) shiny dtmai','2) oily dtmai','2) plain dtmai'),'2) plain dtmai');
  assert.equal(first('Oily','No Oil'),'No Oil');
  assert.equal(first('Damaged','No Damage'),'No Damage');
  // Words that only start like a look are not one.
  assert.equal(first('Tornado Hair','Bob Hair'),'Bob Hair');
  assert.equal(first('Battle Outfit','Casual Outfit'),'Battle Outfit');
  // The base option before the same name with words added, whatever the separators.
  assert.equal(first('Gore Magala  - No wings','Gore Magala'),'Gore Magala');
  assert.equal(first('Mai_C1_L+Chest+NoSkirt_swap_to_JP_C1','Mai_C1_L_swap_to_JP_C1'),'Mai_C1_L_swap_to_JP_C1');
  assert.equal(first('BellyDancer-Bikini_swap_to_EHonda_C3','BellyDancer_swap_to_EHonda_C3'),'BellyDancer_swap_to_EHonda_C3');
  assert.equal(first('Juri_hakama_No_weapon_01outfit','Juri_hakama01outfit'),'Juri_hakama01outfit');
  // Otherwise the modder's own order stays: "!" main folders and numbering.
  assert.equal(first('JuriC1Face_Glasses+Piercing_Choice1','!MioHoodieJuriC1-UMA_swap_to_Ryu_C2'),'!MioHoodieJuriC1-UMA_swap_to_Ryu_C2');
  assert.equal(first('03A Hood - Full - Barefoot','02A Hood - Full - C1 Shoes'),'02A Hood - Full - C1 Shoes');
  assert.equal(first('TT','PJ Manon'),'PJ Manon');
  // "Original" names one stock feature, not the default outfit.
  assert.equal(first('Skirt Original Hairstyle','New Hairstyle Skirt','New Hairstyle No Skirt'),'New Hairstyle Skirt');
});

test('scene material equality ignores file offsets but preserves actual values',async()=>{const {previewMaterialSignature}=await import('../lib/browser-asset-resolver.js');const a={name:'skin',materialIndex:1,parameters:[{name:'BaseColor',values:[1,1,1,1],dataOffset:100}]},b={name:'skin',materialIndex:8,parameters:[{name:'BaseColor',values:[1,1,1,1],dataOffset:500}]};assert.equal(previewMaterialSignature(a),previewMaterialSignature(b));b.parameters[0].values[0]=.5;assert.notEqual(previewMaterialSignature(a),previewMaterialSignature(b));});
