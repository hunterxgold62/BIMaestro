import {useEffect,useRef,useState} from 'react';
import {importCity,maxCityBytes,type CityDataset,type CitySite} from '../lib/site-city-import';

type State={group:object;dataset?:CityDataset;pending?:boolean;message?:string};

// Keep parsed geometry in this site session only. A replacement that cannot
// be loaded should leave the last usable import intact.
export function useCityImport(site:(CitySite&{group:object})|null,disabled:boolean){
  const [state,set]=useState<State>();
  const token=useRef(0);
  const group=site?.group;
  const current=state?.group===group?state:undefined;
  const dataset=current?.dataset;
  useEffect(()=>{
    set(undefined);
    // Archive and interactive loads share one request generation. Explicit
    // selection always wins over a late asynchronous decompression.
    const archive=typeof window==='undefined'?undefined:
      (window as Window&{siteArchive?:(name:string)=>Promise<Response>}).siteArchive;
    if(archive&&site&&group){
      const request=++token.current;
      const scene=site;
      void (async()=>{
        try{
          const response=await archive('/local/city.json');
          if(!response.ok||token.current!==request)return;
          const entry=await response.json();
          if(!entry||typeof entry!=='object'||!('source' in entry)||
            !('name' in entry)||typeof entry.name!=='string')throw Error('Dalle municipale illisible.');
          const {source,name}=entry;
          if(token.current!==request)return;
          const next=importCity(scene,source,name);
          if(!next.matched)throw Error('Dalle municipale sans ouverture LoD3 compatible avec les murs.');
          set({group,dataset:next});
        }catch(error){
          if(token.current===request)set({group,message:error instanceof Error?error.message:'Dalle municipale illisible.'});
        }
      })();
    }
    return ()=>{token.current++};
  },[group]);

  async function load(file:File){
    if(!site||!group||disabled||current?.pending)return;
    const request=++token.current;
    set({group,dataset,pending:true});
    try{
      if(file.size>maxCityBytes)throw Error('Fichier trop volumineux. Utiliser une dalle de 16 Mio maximum.');
      const input=await file.text();
      if(token.current!==request)return;
      const next=importCity(site,JSON.parse(input),file.name);
      if(!next.inspected)throw Error('Aucune fenêtre ou porte sémantique LoD3 ou supérieur. Les volumes seuls ne donnent pas d’ouvertures.');
      if(!next.matched)throw Error('Aucune ouverture compatible avec les murs du site. Vérifier la zone et le référentiel vertical.');
      set({group,dataset:next});
    }catch(error){
      if(token.current!==request)return;
      const message=error instanceof Error&&!(error instanceof SyntaxError)?error.message:'Le fichier JSON est illisible.';
      set({group,dataset,message});
    }
  }

  const controls=site&&<details className="geo-sub">
    <summary>Maquette municipale{dataset?' · '+dataset.matched+' baies compatibles':''}</summary>
    <div>
      <small>CityJSON LoD3 · Lambert-93. Fenêtres et portes décrites dans le fichier, profondeur estimée. Lecture locale uniquement.</small>
      <label>Choisir une dalle
        <input style={{maxWidth:'100%',minWidth:0}} type="file" accept=".json,.cityjson"
          disabled={disabled||current?.pending} onChange={event=>{
            const file=event.target.files?.[0];
            event.target.value='';
            if(file)void load(file);
          }}/>
      </label>
      {current?.pending&&<small role="status">Recherche des façades concordantes…</small>}
      {current?.message&&<small role="alert">{current.message}</small>}
      {dataset&&<>
        <small style={{overflowWrap:'anywhere'}}>{[dataset.source.file,dataset.source.title,
          dataset.source.producer,dataset.source.date,dataset.source.license].filter(Boolean).join(' · ')}</small>
        <small role="status">{dataset.matched} / {dataset.inspected} ouvertures compatibles avant fusion. Les relevés existants gardent la priorité.</small>
        <button type="button" disabled={disabled} onClick={()=>{token.current++;set(undefined)}}>
          Retirer la dalle
        </button>
      </>}
    </div>
  </details>;
  return {controls,dataset};
}
