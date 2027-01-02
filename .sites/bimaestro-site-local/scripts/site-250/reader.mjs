import {shareToken} from '../../lib/share-navigation';

export function readerHash(input) {
  try {
    const url=new URL(input.trim());
    if(url.origin!=='https://viewer.bimaestro.fr'||url.username||url.password||url.pathname!=='/'||!shareToken(url.hash))return null;
    return url.hash;
  } catch {return null}
}

export function requestShare(start){
  const form=document.createElement('form');
  form.id='read-publication';
  form.autocomplete='off';
  form.innerHTML='<small>BIMaestro · Site 250 m</small><h1>Ouvrir une maquette partagée</h1>'+
    '<p>Le calcul se fait sur cet ordinateur. La lecture demande une connexion à BIMaestro pour la maquette et à l’IGN pour le quartier. Le partage reste en lecture seule.</p>'+
    '<label for="read-link">Lien de partage BIMaestro</label>'+
    '<input id="read-link" type="url" required autocomplete="off" spellcheck="false" placeholder="https://viewer.bimaestro.fr/#/share/…">'+
    '<p role="alert" hidden>Lien de partage non reconnu.</p><button>Charger le site sur 250 m</button>';
  document.body.append(form);
  form.onsubmit=event=>{
    event.preventDefault();
    const field=form.querySelector('input'),hash=readerHash(field.value);
    if(!hash){form.querySelector('[role=alert]').hidden=false;return}
    field.value='';
    Object.defineProperty(window,'siteReaderHash',{value:hash});
    form.remove();
    start();
  };
}
