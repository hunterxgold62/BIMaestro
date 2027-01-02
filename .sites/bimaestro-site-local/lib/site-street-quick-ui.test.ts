import {act,Children,createElement,isValidElement,type ReactNode} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {renderToStaticMarkup} from 'react-dom/server';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {useArchitecture} from '../components/site-architecture';
import {districtTargets,type Target} from './site-street';
import type {CompactObservation} from './site-facade-photo-auto';
import type {Survey} from './site-bays';

// Use real React effects, survey assembly and batch scheduling. The catalogue
// and worker responses are simulated without downloading any photos.
const {analyze,close}=vi.hoisted(()=>({analyze:vi.fn(),close:vi.fn()}));
vi.mock('./site-street',async original=>({
  ...await original<typeof import('./site-street')>(),districtTargets:vi.fn(),
}));
vi.mock('./site-street-session',()=>({streetSession:()=>({analyze,close})}));

type Props=Parameters<typeof useArchitecture>[0];
const block={id:'BATIMENT42',base:0,height:30,rings:[[[-5,0],[5,0],[5,8],[-5,8]]]};
const target:Target={
  buildingId:block.id,base:0,score:1,
  wall:{east:700000,north:6600000,ux:1,uy:0,width:10,height:9},
  views:['a','b'].map((id,i)=>({
    id,east:700000+3*i,north:6599990,heading:0,author:'test',
    date:'2022-10-12',updated:'2023-01-02',license:'etalab-2.0',
    instance:'https://panoramax.ign.fr',url:'',sequence:'seq',
  })),
};
const empty={queue:[],failed:0,photos:0};
const catalogue={queue:[target],failed:0,photos:2};
const pair:CompactObservation={
  target,arches:[],bands:[],
  data:{status:'review',matches:42,median:.03,p90:.05,viewIds:['a','b'],
    texture:{anchored:true,coverage:.8}},
  features:{
    single:{elements:[],estimated:[]},
    multiple:{estimated:[],elements:[
      {kind:'fenêtre',confidence:'strong',cx:0,cy:4,width:1.2,height:1.9},
    ]},
  },
};

let root:Root;
beforeEach(()=>{
  // The host returns null. React only needs an event target for the root
  // and a focus context. Render the controls as text after flushing effects.
  const document={addEventListener(){},activeElement:null,body:null};
  const window={document,HTMLIFrameElement:class {}};
  vi.stubGlobal('window',window);
  vi.stubGlobal('navigator',{hardwareConcurrency:4});
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  root=createRoot({nodeType:1,tagName:'DIV',addEventListener(){},
    ownerDocument:{...document,defaultView:window}} as unknown as Element);
  vi.mocked(districtTargets).mockReset().mockResolvedValue(catalogue);
  analyze.mockReset().mockResolvedValue(undefined);
  close.mockReset();
});
afterEach(async()=>{
  try {await act(async()=>root.unmount())}
  finally {vi.unstubAllGlobals()}
});

function resumeButton(node:ReactNode):(()=>void)|undefined{
  for(const child of Children.toArray(node)){
    if(!isValidElement<{children:ReactNode;onClick:()=>void}>(child))continue;
    if(child.type==='button'&&child.props.children==='Continuer avec les vues restantes')
      return child.props.onClick;
    const nested=resumeButton(child.props.children);
    if(nested)return nested;
  }
}

async function mount(){
  const site={...target.wall,r:100,group:{},aboveAt:()=>10,groundAt:()=>0,
    blocks:[block],autoScan:{rows:[],accesses:new Map(),walls:1}} as unknown as Props['site'];
  const apply=vi.fn((rows:Survey[])=>[{
    ...block,architecture:rows[0]?.architecture?.proof,
  }] as ReturnType<Props['apply']>);
  let state!:ReturnType<typeof useArchitecture>;
  function Panel(){
    state=useArchitecture({site,disabled:false,apply,longSession:'quick'});
    return null;
  }
  await act(async()=>root.render(createElement(Panel)));
  return {
    apply,
    busy:()=>state.busy,
    resume:()=>resumeButton(state.automaticControls),
    // Exclude the "240 paires" option from checks for "0 paire".
    status:()=>Array.from(renderToStaticMarkup(state.automaticControls)
      .matchAll(/<small role="status">([\s\S]*?)<\/small>/g),match=>match[1]).join(' '),
  };
}

it('does not present the LiDAR-only pass as a final negative while the catalogue is pending',async()=>{
  let finish!:(value:typeof empty)=>void;
  vi.mocked(districtTargets).mockReturnValueOnce(new Promise(resolve=>{finish=resolve}));
  const panel=await mount();
  expect(panel.busy()).toBe(true);
  expect(vi.mocked(districtTargets).mock.calls[0][3]).toMatchObject({radius:100,quick:true});
  expect(panel.status()).toContain('Recherche automatique');
  expect(panel.status()).not.toContain('Aucune fenêtre repérée');
  await act(async()=>finish(empty));
  expect(panel.busy()).toBe(false);
});

it('distinguishes an empty catalogue from a façade with no detected windows',async()=>{
  vi.mocked(districtTargets).mockResolvedValueOnce(empty);
  const panel=await mount();
  expect(panel.busy()).toBe(false);
  expect(analyze).not.toHaveBeenCalled();
  expect(panel.status()).toContain('Aucune paire exploitable');
  expect(panel.status()).not.toContain('Aucune fenêtre repérée');
});

it('reports rejected pairs even when no photo result can be applied',async()=>{
  const panel=await mount();
  expect(analyze).toHaveBeenCalledTimes(1);
  expect(panel.busy()).toBe(false);
  expect(panel.status()).toMatch(/1 recalages? refusé/);
  expect(panel.status()).not.toContain('Aucune fenêtre repérée');
  expect(panel.apply.mock.calls.every(([rows])=>rows.length===0)).toBe(true);
});

it('passes a confirmed multiview window through to the active geometry and clears the empty status',async()=>{
  analyze.mockResolvedValue(pair);
  const panel=await mount();
  expect(panel.busy()).toBe(false);
  expect(panel.apply.mock.calls.at(-1)?.[0][0]?.architecture?.proof.elements)
    .toContainEqual(expect.objectContaining({kind:'fenêtre',status:'photograph'}));
  expect(panel.status()).not.toContain('Aucune fenêtre repérée');
  expect(close).toHaveBeenCalled();
});

it('continues past 48 pairs from the button without replaying the catalogue or losing installed windows',async()=>{
  const queue=[target,...Array.from({length:49},(_,i)=>({
    ...target,score:10+i,buildingId:'OTHER'+i,
    views:target.views.map(view=>({...view,id:view.id+i})),
  }))];
  vi.mocked(districtTargets).mockResolvedValueOnce({queue,photos:100,failed:0});
  analyze.mockResolvedValueOnce(pair);
  const panel=await mount();
  expect(analyze).toHaveBeenCalledTimes(48);
  expect(panel.status()).toContain('2 paires restantes');
  const resume=panel.resume();
  expect(resume).toBeDefined();
  await act(async()=>resume!());
  expect(districtTargets).toHaveBeenCalledTimes(1);
  expect(analyze).toHaveBeenCalledTimes(50);
  expect(new Set(analyze.mock.calls.map(([,t])=>(t as Target).views.map(v=>v.id).join('/'))).size).toBe(50);
  expect(panel.busy()).toBe(false);
  expect(panel.resume()).toBeUndefined();
  expect(panel.apply.mock.calls.at(-1)?.[0][0]?.architecture?.proof.elements)
    .toContainEqual(expect.objectContaining({kind:'fenêtre',status:'photograph'}));
});
