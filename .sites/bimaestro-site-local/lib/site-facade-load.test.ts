import {it,expect,vi} from 'vitest';
import * as T from 'three';
import {progressiveSite,disposeSite} from './site-context';
import {siteExchange} from './site-exchange';
import {roofIndex,cloudIndex} from './site-cloud-index';
import {geoFetch} from './site-cache';
import type {ViewerPackage} from './mep-contract';

vi.mock('./site-cache',async original=>({...await original<typeof import('./site-cache')>(),geoFetch:vi.fn()}));
vi.mock('./site-cloud-index',async original=>({...await original<typeof import('./site-cloud-index')>(),cloudIndex:vi.fn()}));
vi.mock('./site-cover',async original=>({...await original<typeof import('./site-cover')>(),loadCover:async()=>null}));
vi.mock('./site-parking',async original=>({...await original<typeof import('./site-parking')>(),parkingLots:async()=>null}));
vi.mock('./site-lidar',async original=>({...await original<typeof import('./site-lidar')>(),lidar:async()=>null}));
vi.mock('./site-civil',async original=>({...await original<typeof import('./site-civil')>(),readCivil:async()=>null}));
// The tree painter alone requires a browser canvas. Keep actual building
// construction, LiDAR fitting, relief generation, JSON export and rollback.
vi.mock('./site-detail',async original=>({...await original<typeof import('./site-detail')>(),woodland:()=>new T.Group()}));

it('enrichit le quartier au chargement LiDAR puis inclut les volumes dans le fichier Revit sans sélectionner de façade',async()=>{
 const ft=.3048,x=760000,y=6650000;
 const manifest={units:'revit-internal-feet',coordinateSystem:'right-handed-z-up',
   sourceDocumentId:'projet-test',sourceOrigin:[0,0,0],
   sharedCoordinates:{origin:[x/ft,y/ft,100/ft],xAxis:[1,0,0],crs:'EPSG:2154'}} as unknown as ViewerPackage['manifest'];
 const ring=[[10,8],[18,8],[18,20],[10,20],[10,8]];
 const buildings={numberMatched:1,features:[{geometry:{type:'MultiPolygon',coordinates:[[ring.map(([a,b])=>[x+a,y+b])]]},
   properties:{cleabs:'BATIMENT42',hauteur:12,altitude_minimale_sol:100}}]};
 // Both progressive passes read the same cached response.
const fixture=(value:unknown,status=200)=>Response.json(value,{status});
 vi.mocked(geoFetch).mockImplementation(async url=>{
   const s=String(url);
   if(s.includes('elevation.json'))return fixture({elevations:Array(33**2).fill(100)});
   if(s.includes(':batiment'))return fixture(buildings);
   if(s.includes(':zone_de_vegetation'))return fixture({features:[]});
   return fixture(null,404);
 });
 const points:number[]=[];
 for(let i=10;i<18;i+=.25)for(let k=8;k<20;k+=.25)points.push(i,k,112);
 for(let i=0;i<32;i++)points.push(10.2+i*.24,7.81,106);
 vi.mocked(cloudIndex).mockResolvedValue({...roofIndex([Float32Array.from(points)]),river:[],canopy:[],
   vegetationCount:0,vegetation:()=>0} as unknown as Awaited<ReturnType<typeof cloudIndex>>);
 const stages:string[]=[];
 let last:Awaited<ReturnType<typeof import('./site-context').loadSite>>|undefined;
 await progressiveSite(manifest,'L93',100,new T.Box3(),new AbortController().signal,true,[],(site,stage)=>{
   if(last&&last.group!==site.group)disposeSite(last.group);
   last=site;stages.push(stage);
   if(stage==='volumes')expect(site.blocks[0]?.architecture).toBeUndefined();
 });
 expect(stages).toEqual(['volumes','roofs','complete']);
 const final=last!;
 expect(final.autoScan.failed).toBe(false);
 expect(final.blocks[0].architecture?.elements.some(e=>e.kind==='moulure')).toBe(true);
 const data=siteExchange(final,manifest,{id:'test',revision:1},100,[],true,'L93',[],false);
 expect(data.buildings[0].facadeSolids?.length).toBeGreaterThan(0);
 expect(final.adjustFacades([],true,false).blocks[0].architecture).toBeUndefined();
 expect(final.adjustFacades([],true,true).blocks[0].architecture).toBeDefined();
 disposeSite(final.group);
},30000);
