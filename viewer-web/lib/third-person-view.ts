import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const METRES_PER_FOOT = .3048;
const STANDING_HEIGHT = 1.80;
type Ring = [height: number, halfWidth: number, halfDepth: number, offsetZ?: number];

export class ThirdPersonView {
  readonly body = new THREE.Group();
  readonly camera = new THREE.PerspectiveCamera();
  private readonly figure = new THREE.Group();
  private readonly torso = new THREE.Group();
  private readonly legs: THREE.Group[] = [];
  private readonly knees: THREE.Group[] = [];
  private readonly shoulders: THREE.Group[] = [];
  private readonly elbows: THREE.Group[] = [];
  private readonly geometries = new Set<THREE.BufferGeometry>();
  private readonly materials = new Map<string, THREE.MeshStandardMaterial>();
  private readonly ray = new THREE.Raycaster();
  private readonly direction = new THREE.Vector3();
  private readonly boom = new THREE.Vector3();
  private readonly last = new THREE.Vector3();
  private phase = 0;
  private reachStart = -Infinity;

  reachForDoor() { this.reachStart = performance.now(); }

  private joint(parent: THREE.Group, x: number, y: number, z = 0) {
    const joint = new THREE.Group();
    joint.position.set(x, y, z);
    parent.add(joint);
    return joint;
  }

  constructor() {
    const navy = '#273e50', fabric = '#465f70', boot = '#302e2e', vest = '#e87924';
    const tape = '#d9e0d9', helmet = '#f1efe3', skin = '#b67e60', black = '#262c30';
    const sphere = new THREE.SphereGeometry(1, 20, 16);
    const mesh = (parent: THREE.Group, geometry: THREE.BufferGeometry, color: string, x = 0, y = 0, z = 0) => {
      this.geometries.add(geometry);
      let material = this.materials.get(color);
      if (!material) {
        material = new THREE.MeshStandardMaterial({color, roughness: color === helmet ? .42 : .84});
        this.materials.set(color, material);
      }
      const part = new THREE.Mesh(geometry, material);
      part.position.set(x, y, z);
      parent.add(part);
      return part;
    };
    const oval = (p: THREE.Group, c: string, x: number, y: number, z: number, w: number, h: number, d: number) => {
      const m = mesh(p, sphere, c, x, y, z); m.scale.set(w, h, d); return m;
    };
    const box = (p: THREE.Group, c: string, x: number, y: number, z: number, w: number, h: number, d: number, r = .008) =>
      mesh(p, new RoundedBoxGeometry(w, h, d, 2, r), c, x, y, z);
    // Elliptical cross-sections give cloth seams and reflective bands a continuous contour.
    const form = (p: THREE.Group, c: string, rings: Ring[]) => {
      const pos: number[] = [], indices: number[] = [], n = 24;
      for (const [y, w, d, z = 0] of rings) {
        for (let i = 0; i < n; i++) {
          const a = i * Math.PI * 2 / n;
          pos.push(Math.cos(a) * w, y, z + Math.sin(a) * d);
        }
      }
      for (let j = 0; j < rings.length - 1; j++) for (let i = 0; i < n; i++) {
        const a = j*n+i, b = j*n+(i+1)%n;
        indices.push(a,a+n,b, b,a+n,b+n);
      }
      const top = (rings.length-1)*n;
      for (let i=1;i<n-1;i++) indices.push(0,i,i+1,top,top+i+1,top+i);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos,3));
      g.setIndex(indices); g.computeVertexNormals();
      return mesh(p,g,c);
    };

    this.body.add(this.figure);
    this.figure.add(this.torso);
    const t = this.torso;
    form(t, navy, [[.80,.155,.098],[.87,.179,.122],[.97,.16,.108],[1.04,.15,.1]]);
    form(t, vest, [[.964,.168,.114],[1,.173,.119],[1.13,.163,.112],[1.29,.20,.132],[1.39,.201,.113],[1.43,.146,.087],[1.445,.08,.065]]);
    form(t, tape, [[1.025,.174,.121],[1.051,.172,.12]]);
    form(t, tape, [[1.092,.169,.117],[1.119,.167,.116]]);
    for(const side of [-1,1]){
      const strip = box(t,tape,side*.105,1.289,.109,.034,.267,.012);
      strip.rotation.x=-.09; strip.rotation.z=-side*.21;
      box(t,navy,side*.10,1.23,-.119,.083,.073,.017);
    }
    form(t, black, [[.939,.171,.115],[.966,.171,.115]]);
    box(t,boot,.17,.899,.045,.082,.139,.085);
    box(t,navy,.17,.949,.052,.088,.038,.088);
    box(t,navy,-.119,1.225,.103,.058,.105,.048);
    box(t,black,-.127,1.304,.108,.009,.066,.011);
    for(let i=0;i<3;i++) box(t,fabric,-.12,1.242-i*.012,.128,.036,.004,.004);
    oval(t,skin,0,1.458,0,.059,.088,.057);
    form(t,skin,[[1.482,.043,.05,-.018],[1.512,.063,.077,-.014],[1.57,.081,.089],[1.626,.083,.091],[1.688,.072,.08],[1.71,.04,.042]]);
    oval(t,skin,0,1.582,-.088,.018,.024,.023);
    for(const side of [-1,1]){
      oval(t,skin,side*.08,1.58,.002,.013,.025,.017);
      oval(t,black,side*.033,1.608,-.084,.009,.004,.004);
    }
    oval(t,'#49382f',0,1.628,.027,.084,.059,.077);
    form(t,black,[[1.626,.086,.098],[1.643,.092,.104]]);
    form(t,helmet,[[1.641,.11,.139,-.012],[1.652,.113,.141,-.012],[1.66,.097,.111],[1.714,.091,.104],[1.754,.077,.081],[1.777,.049,.061],[1.783,.019,.037]]);
    box(t,helmet,0,1.777,.003,.039,.046,.128,.018);
    for(const side of [-1,1]){
      const leg=this.joint(this.figure,side*.096,.864);
      const knee=this.joint(leg,0,-.399);
      this.legs.push(leg); this.knees.push(knee);
      form(leg,navy,[[-.42,.073,.07],[-.35,.078,.081],[-.19,.091,.09],[-.06,.096,.101],[.037,.085,.092]]);
      box(leg,fabric,side*.079,-.175,.005,.032,.143,.103);
      box(leg,navy,side*.086,-.126,.005,.03,.036,.112);
      form(knee,navy,[[-.344,.066,.066],[-.25,.065,.061],[-.13,.077,.075],[-.025,.074,.077],[.038,.067,.068]]);
      box(knee,fabric,0,-.035,-.063,.111,.121,.031,.014);
      form(knee,tape,[[-.288,.068,.066],[-.266,.068,.066]]);
      form(knee,boot,[[-.417,.071,.109,-.031],[-.368,.069,.104,-.028],[-.325,.066,.073],[-.276,.063,.065]]);
      box(knee,boot,0,-.403,-.057,.146,.088,.258,.026);
      box(knee,black,0,-.449,-.054,.15,.032,.265);
      const arm=this.joint(t,side*.204,1.367); arm.rotation.z=side*.075;
      const elbow=this.joint(arm,0,-.248);
      this.shoulders.push(arm); this.elbows.push(elbow);
      form(arm,fabric,[[-.264,.056,.057],[-.18,.063,.067],[-.074,.071,.074],[-.002,.071,.074],[.039,.045,.049]]);
      form(elbow,fabric,[[-.226,.042,.042],[-.13,.05,.054],[-.042,.057,.056],[.022,.05,.053]]);
      form(elbow,navy,[[-.226,.044,.044],[-.198,.045,.046]]);
      oval(elbow,black,0,-.267,0,.039,.067,.03);
      oval(elbow,boot,-side*.029,-.252,-.015,.019,.04,.019);
    }
    // The sole rests on the ground; scale all axes together to the requested helmet height.
    const bounds = new THREE.Box3().setFromObject(this.figure,true);
    const scale = STANDING_HEIGHT / (bounds.max.y-bounds.min.y) / METRES_PER_FOOT;
    this.figure.scale.setScalar(scale);
    this.figure.position.y = -bounds.min.y * scale;
    this.ray.firstHitOnly = true;
    this.body.visible = false;
  }

  update(eyes: THREE.PerspectiveCamera, footY: number, obstacles: THREE.Object3D[], walking: boolean) {
    const {x,z} = eyes.position;
    const distance=Math.hypot(x-this.last.x,z-this.last.z);
    const moving=this.body.visible && walking && distance>.0001 && distance<2;
    if(moving) this.phase+=distance*METRES_PER_FOOT*4.7;
    const crouch=THREE.MathUtils.clamp((5.28-(eyes.position.y-footY))/2.56,0,1);
    const kneeAngle=crouch*1.12;
    this.figure.position.y=-.80*(1-Math.cos(kneeAngle))/METRES_PER_FOOT;
    this.last.copy(eyes.position);
    this.body.position.set(x,footY,z);
    eyes.getWorldDirection(this.direction);
    this.body.rotation.y=Math.atan2(-this.direction.x,-this.direction.z);
    const reach=Math.sin(Math.PI*THREE.MathUtils.clamp((performance.now()-this.reachStart)/650,0,1));
    for(let i=0;i<2;i++){
      const swing=moving?Math.sin(this.phase+i*Math.PI):0;
      this.legs[i].rotation.x=kneeAngle+swing*.45;
      this.knees[i].rotation.x=-2*kneeAngle-Math.max(0,-swing)*.57;
      this.shoulders[i].rotation.x=-swing*.36+(i===1?reach*.98:0);
      this.elbows[i].rotation.x=.12+Math.max(0,-swing)*.24+(i===1?reach*.5:0);
    }
    this.camera.copy(eyes, false);
    this.boom.copy(this.direction).multiplyScalar(-10.5);
    this.boom.y += 2.2;
    const length = this.boom.length();
    this.ray.set(eyes.position, this.boom.normalize());
    this.ray.far = length + .35;
    const hit = this.ray.intersectObjects(obstacles, false).find(h => h.object.visible);
    const clearance = hit ? Math.max(0, Math.min(length, hit.distance - .35)) : length;
    this.body.visible = clearance > 1.35;
    this.camera.position.addScaledVector(this.boom, clearance);
    this.camera.lookAt(this.direction.multiplyScalar(4).add(eyes.position).addScaledVector(eyes.up, -1.4));
    this.camera.updateMatrixWorld();
    return this.camera;
  }

  dispose() {
    this.body.removeFromParent();
    this.geometries.forEach(geometry => geometry.dispose());
    this.materials.forEach(material => material.dispose());
  }
}
