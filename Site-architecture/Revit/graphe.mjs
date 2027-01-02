// Génère un graphe local en exécution manuelle, sans module Dynamo externe.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const dir=path.dirname(fileURLToPath(import.meta.url));
const reliefs=process.argv.includes('--reliefs');
const photos=process.argv.includes('--photos');
const target=path.join(dir,'2025',reliefs?'BIMaestro.CampusReliefs.dll':photos?'BIMaestro.CampusPhotos2.dll':'BIMaestro.EssaiCampus.dll');
fs.accessSync(target);
const code=`import clr
clr.AddReference("RevitServices")
from RevitServices.Persistence import DocumentManager
from System import Array, Object
from System.Reflection import Assembly
ui = DocumentManager.Instance.CurrentUIApplication
if ui.Application.VersionNumber != "2025":
    raise Exception("Ce test utilise Revit 2025.")
assembly = Assembly.LoadFrom(${JSON.stringify(target)})
entry = assembly.GetType("BIMaestro.SiteLocal.EssaiCampus", True).GetMethod("${reliefs?"RunReliefs":photos?"RunPhotos":"Run"}")
OUT = entry.Invoke(None, Array[Object]([ui]))`;
const port=(Id,Name,Description)=>({Id,Name,Description,UsingDefaultValue:false,Level:2,UseLevels:false,KeepListStructure:false});
const id=photos?'56481217e26b486bbf429a4ec255f738':'af1eb75061934ea4b68c9e2d722f053a';
const outlet=photos?'47ef1246a0404ece8032e9753c3cf072':'a35d6f4982ba41dda51d1f6b6cd6501e';
const graph={
  Uuid:reliefs?'28a5e79e-558a-4a43-9957-526ffcbd2f60':photos?'194617b4-ce6c-4001-9ae5-c423bea4afb7':'60371d89-168e-4331-ac66-d3510d0ff02e',IsCustomNode:false,
  Name:reliefs?'Site · Reliefs estimés':photos?'Site · Campus Photos':'Site · Arts et Métiers',Author:'BIMaestro',
  Description:reliefs?'Vérifie les reliefs automatiques dans une nouvelle copie Campus-Reliefs.rvt.':photos?'Importe le quartier depuis Halle-photos, vérifie les reliefs et enregistre une copie Campus-Photos.rvt avec cinq vues de contrôle.':'Teste les reliefs automatiques de Site sur une nouvelle copie de la Halle. Le document actif reste intact.',
  ElementResolver:{ResolutionMap:{}},Inputs:[],Outputs:[],
  Nodes:[{ConcreteType:'PythonNodeModels.PythonNode, PythonNodeModels',Code:code,Engine:'CPython3',EngineName:'CPython3',
    VariableInputPorts:true,Id:id,NodeType:'PythonScriptNode',Inputs:[],
    Outputs:[port(outlet,'OUT','Emplacement de la maquette RVT contrôlée')],
    Replication:'Disabled',Description:'Import du fichier Site, réimport, création des vues 3D et relecture du RVT.'}],
  Connectors:[],Dependencies:[],NodeLibraryDependencies:[],ExtensionWorkspaceData:[],Bindings:[],Thumbnail:'',
  View:{
    Dynamo:{ScaleFactor:1,HasRunWithoutCrash:false,IsVisibleInDynamoLibrary:false,Version:'3.3.0.0',RunType:'Manual',RunPeriod:'1000'},
    ConnectorPins:[],NodeViews:[{Id:id,Name:photos?'Créer Campus-Photos.rvt et exporter les vues':'Créer et contrôler la copie de la Halle',IsSetAsInput:false,IsSetAsOutput:true,Excluded:false,ShowGeometry:false,X:80,Y:140}],
    Annotations:[],X:50,Y:50,Zoom:1
  }
};
fs.writeFileSync(path.join(dir,reliefs?'Site-Reliefs.dyn':photos?'Site-Campus-Photos.dyn':'Site-Arts-et-Metiers.dyn'),JSON.stringify(graph,null,2));
// Local, inert until the user chooses to register this separate command.
const escape=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
if(!photos&&!reliefs)fs.writeFileSync(path.join(dir,'BIMaestro.EssaiCampus.addin'),`<?xml version="1.0" encoding="utf-8"?>
<RevitAddIns>
  <AddIn Type="Command">
    <Assembly>${escape(target)}</Assembly>
    <AddInId>8b633d68-2491-4751-a7e8-490c3f64a23e</AddInId>
    <FullClassName>BIMaestro.SiteLocal.CampusCommand</FullClassName>
    <Text>Site · Essai Arts et Métiers</Text>
    <Description>Contrôler la copie de la Halle et ouvrir le résultat dans Revit 2025.</Description>
    <VisibilityMode>NotVisibleWhenNoActiveDocument</VisibilityMode>
    <VendorId>BIMA</VendorId>
    <VendorDescription>BIMaestro · Test local de Site</VendorDescription>
  </AddIn>
</RevitAddIns>
`);
