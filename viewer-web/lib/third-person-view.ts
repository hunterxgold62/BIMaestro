import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const METRES_PER_FOOT = .3048;
const STANDING_HEIGHT = 1.80;
/** Segments du bras (m, avant mise à l'échelle) : épaule→coude, coude→poignet, poignet→prise. */
const UPPER_ARM = .248, FOREARM = .25, GRIP_FROM_WRIST = .05;
const WAIST_Y = .97, NECK_Y = 1.47;
type Ring = [height: number, halfWidth: number, halfDepth: number, offsetZ?: number];
/** Section d'un volume allongé vers l'avant (-z) : position, demi-largeur, dessous, dessus. */
type Station = [z: number, halfWidth: number, bottom: number, top: number];

export class ThirdPersonView {
  readonly body = new THREE.Group();
  readonly camera = new THREE.PerspectiveCamera();
  private readonly figure = new THREE.Group();
  private readonly torso = new THREE.Group();
  private readonly legs: THREE.Group[] = [];
  private readonly knees: THREE.Group[] = [];
  private readonly shoulders: THREE.Group[] = [];
  private readonly elbows: THREE.Group[] = [];
  /** Dos : pivote à la taille ; cou : pivote à la base de la tête. */
  private readonly chest = new THREE.Group();
  private readonly neck = new THREE.Group();
  private readonly wrists: THREE.Group[] = [];
  private readonly fingers: THREE.Group[] = [];
  private readonly thumbs: THREE.Group[] = [];
  /** Deuxième phalange des quatre doigts, par main. */
  private readonly fingerTips: THREE.Group[][] = [];
  private lean = 0;
  private readonly lookTarget = new THREE.Vector3();
  private looking = false;
  private headYaw = 0;
  private headPitch = 0;
  private lastPose = performance.now();
  private readonly lookLocal = new THREE.Vector3();
  private readonly geometries = new Set<THREE.BufferGeometry>();
  private readonly materials = new Map<string, THREE.MeshStandardMaterial>();
  private readonly ray = new THREE.Raycaster();
  private readonly direction = new THREE.Vector3();
  private readonly boom = new THREE.Vector3();
  private readonly last = new THREE.Vector3();
  private phase = 0;
  private reachStart = -Infinity;
  private readonly handTargets: (THREE.Vector3 | null)[] = [null, null];
  private handWeight = 0;
  private readonly ikLocal = new THREE.Vector3();
  private readonly ikDir = new THREE.Vector3();
  private readonly ikPerp = new THREE.Vector3();
  private readonly ikUpper = new THREE.Vector3();
  private readonly ikFore = new THREE.Vector3();
  private readonly ikQuaternion = new THREE.Quaternion();
  private readonly ikInverse = new THREE.Quaternion();

  reachForDoor() { this.reachStart = performance.now(); }

  /**
   * Pose le personnage comme un acteur autonome, sans caméra : pied, cap
   * (rad, 0 = regard vers -z), accroupissement 0..1 et pas parcouru (pieds).
   */
  pose(foot: THREE.Vector3, yaw: number, crouch: number, stride: number) {
    if (stride > 0 && stride < 2) this.phase += stride * METRES_PER_FOOT * 4.7;
    this.body.visible = true;
    this.body.position.copy(foot);
    this.body.rotation.y = yaw;
    this.poseLimbs(stride > 0, THREE.MathUtils.clamp(crouch, 0, 1));
  }

  /**
   * Posture du haut du corps : inclinaison du dos (rad, + = buste vers l'avant,
   * - = cambré) et point du monde regardé (null = droit devant).
   */
  setPosture(lean: number, look: THREE.Vector3 | null) {
    this.lean = THREE.MathUtils.clamp(lean, -.35, 1.1);
    this.looking = !!look;
    if (look) this.lookTarget.copy(look);
  }

  /** Point de prise de la main (0 = gauche, 1 = droite), dans le monde. */
  gripPoint(index: 0 | 1, target = new THREE.Vector3()) {
    this.body.updateMatrixWorld(true);
    return this.wrists[index].localToWorld(target.set(0, -GRIP_FROM_WRIST, 0));
  }

  /**
   * Mains posées sur des points du monde (null = bras libre). `weight` fond la
   * pose de marche vers la prise, de 0 à 1.
   */
  setHandTargets(left: THREE.Vector3 | null, right: THREE.Vector3 | null, weight: number) {
    [left, right].forEach((target, i) => {
      if (!target) this.handTargets[i] = null;
      else (this.handTargets[i] ??= new THREE.Vector3()).copy(target);
    });
    this.handWeight = THREE.MathUtils.clamp(weight, 0, 1);
  }

  /** Cinématique inverse à deux segments (épaule, coude), coude vers l'extérieur et l'arrière. */
  private applyHandTargets() {
    if (this.handWeight <= .001 || !this.body.visible) return;
    this.body.updateMatrixWorld(true);
    const DOWN = new THREE.Vector3(0, -1, 0), upper = UPPER_ARM, fore = FOREARM + GRIP_FROM_WRIST;
    for (let i = 0; i < 2; i++) {
      const target = this.handTargets[i];
      if (!target) continue;
      const side = i === 0 ? -1 : 1, shoulder = this.shoulders[i], elbow = this.elbows[i];
      const local = shoulder.parent!.worldToLocal(this.ikLocal.copy(target));
      const dir = this.ikDir.copy(local).sub(shoulder.position);
      const distance = THREE.MathUtils.clamp(dir.length(), Math.abs(upper - fore) + .01, upper + fore - .002);
      if (dir.lengthSq() < 1e-8) continue;
      dir.normalize();
      const perp = this.ikPerp.set(side * .7, -.6, .35);
      perp.addScaledVector(dir, -perp.dot(dir));
      if (perp.lengthSq() < 1e-6) perp.set(side, 0, 0).addScaledVector(dir, -side * dir.x);
      perp.normalize();
      const cos = THREE.MathUtils.clamp((upper * upper + distance * distance - fore * fore) / (2 * upper * distance), -1, 1);
      const angle = Math.acos(cos);
      const upperDir = this.ikUpper.copy(dir).multiplyScalar(Math.cos(angle)).addScaledVector(perp, Math.sin(angle)).normalize();
      // Main = épaule + direction × distance atteignable ; avant-bras = main − coude.
      const foreDir = this.ikFore.copy(dir).multiplyScalar(distance).addScaledVector(upperDir, -upper).normalize();
      this.ikQuaternion.setFromUnitVectors(DOWN, upperDir);
      shoulder.quaternion.slerp(this.ikQuaternion, this.handWeight);
      this.ikInverse.copy(shoulder.quaternion).invert();
      this.ikQuaternion.setFromUnitVectors(DOWN, foreDir.applyQuaternion(this.ikInverse));
      elbow.quaternion.slerp(this.ikQuaternion, this.handWeight);
    }
  }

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
    // Sections successives du talon vers l'avant : dessous presque plat, dessus arrondi.
    const loft = (p: THREE.Group, c: string, stations: Station[]) => {
      const pos: number[] = [], indices: number[] = [], n = 22;
      const shape = (v: number, e: number) => Math.sign(v) * Math.abs(v) ** e;
      for (const [z, w, bottom, top] of stations) {
        const yc = (bottom + top) / 2, hh = (top - bottom) / 2;
        for (let i = 0; i < n; i++) {
          const a = i * Math.PI * 2 / n, s = Math.sin(a);
          pos.push(w * shape(Math.cos(a), .62), yc + hh * shape(s, s < 0 ? .35 : .85), z);
        }
      }
      for (let j = 0; j < stations.length - 1; j++) for (let i = 0; i < n; i++) {
        const a = j*n+i, b = j*n+(i+1)%n;
        indices.push(a,a+n,b, b,a+n,b+n);
      }
      const last = (stations.length-1)*n;
      for (let i=1;i<n-1;i++) indices.push(0,i,i+1,last,last+i+1,last+i);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos,3));
      g.setIndex(indices); g.computeVertexNormals();
      return mesh(p,g,c);
    };
    const capsule = (p: THREE.Group, c: string, x: number, y: number, z: number, radius: number, length: number) =>
      mesh(p, new THREE.CapsuleGeometry(radius, Math.max(length - 2 * radius, .001), 4, 10), c, x, y, z);
    const glove = '#3b4249', cuff = '#5d666e', sole = '#1d1f21';

    this.body.add(this.figure);
    this.figure.add(this.torso);
    const t = this.torso;
    // Le buste pivote à la taille ; c porte les pièces dans le repère d'origine.
    this.chest.position.y = WAIST_Y; t.add(this.chest);
    const c = this.joint(this.chest, 0, -WAIST_Y);
    this.neck.position.y = NECK_Y; c.add(this.neck);
    const h = this.joint(this.neck, 0, -NECK_Y);
    form(t, navy, [[.80,.155,.098],[.87,.179,.122],[.97,.16,.108],[1.04,.15,.1]]);
    form(c, vest, [[.964,.168,.114],[1,.173,.119],[1.13,.163,.112],[1.29,.20,.132],[1.39,.201,.113],[1.43,.146,.087],[1.445,.08,.065]]);
    form(c, tape, [[1.025,.174,.121],[1.051,.172,.12]]);
    form(c, tape, [[1.092,.169,.117],[1.119,.167,.116]]);
    for(const side of [-1,1]){
      const strip = box(c,tape,side*.105,1.289,.109,.034,.267,.012);
      strip.rotation.x=-.09; strip.rotation.z=-side*.21;
      box(c,navy,side*.10,1.23,-.119,.083,.073,.017);
    }
    form(t, black, [[.939,.171,.115],[.966,.171,.115]]);
    box(t,boot,.17,.899,.045,.082,.139,.085);
    box(t,navy,.17,.949,.052,.088,.038,.088);
    box(c,navy,-.119,1.225,.103,.058,.105,.048);
    box(c,black,-.127,1.304,.108,.009,.066,.011);
    for(let i=0;i<3;i++) box(c,fabric,-.12,1.242-i*.012,.128,.036,.004,.004);
    oval(c,skin,0,1.458,0,.059,.088,.057);
    form(h,skin,[[1.482,.043,.05,-.018],[1.512,.063,.077,-.014],[1.57,.081,.089],[1.626,.083,.091],[1.688,.072,.08],[1.71,.04,.042]]);
    oval(h,skin,0,1.582,-.088,.018,.024,.023);
    for(const side of [-1,1]){
      oval(h,skin,side*.08,1.58,.002,.013,.025,.017);
      oval(h,black,side*.033,1.608,-.084,.009,.004,.004);
    }
    oval(h,'#49382f',0,1.628,.027,.084,.059,.077);
    form(h,black,[[1.626,.086,.098],[1.643,.092,.104]]);
    form(h,helmet,[[1.641,.11,.139,-.012],[1.652,.113,.141,-.012],[1.66,.097,.111],[1.714,.091,.104],[1.754,.077,.081],[1.777,.049,.061],[1.783,.019,.037]]);
    box(h,helmet,0,1.777,.003,.039,.046,.128,.018);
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
      // Tige de la chaussure, ajustée au cou-de-pied pour ne pas traverser l'empeigne.
      form(knee,boot,[[-.405,.071,.084,-.004],[-.36,.072,.082,-.004],[-.325,.072,.076],[-.29,.07,.072]]);
      // Chaussure de sécurité : talon, cou-de-pied, bout arrondi et semelle crantée débordante.
      loft(knee,boot,[[.078,.03,-.447,-.405],[.07,.05,-.447,-.385],[.05,.062,-.447,-.372],[.02,.066,-.447,-.37],[-.02,.068,-.447,-.371],
        [-.06,.07,-.447,-.378],[-.1,.071,-.447,-.391],[-.135,.069,-.447,-.401],[-.16,.063,-.447,-.405],[-.178,.051,-.446,-.407],
        [-.19,.033,-.444,-.41],[-.197,.012,-.44,-.418]]);
      loft(knee,sole,[[.085,.034,-.467,-.443],[.077,.057,-.467,-.443],[.05,.067,-.467,-.443],[0,.07,-.467,-.443],[-.06,.074,-.467,-.443],
        [-.12,.075,-.467,-.443],[-.165,.068,-.467,-.443],[-.19,.05,-.465,-.443],[-.202,.027,-.462,-.443],[-.207,.01,-.458,-.444]]);
      // Lacets : sur la languette puis sur le cou-de-pied.
      for(const [y,z] of [[-.305,-.068],[-.33,-.073],[-.355,-.081]]) box(knee,black,0,y,z,.05,.005,.006,.002);
      const lace=box(knee,black,0,-.384,-.094,.056,.005,.012,.002); lace.rotation.x=-.54;
      const arm=this.joint(c,side*.204,1.367); arm.rotation.z=side*.075;
      const elbow=this.joint(arm,0,-UPPER_ARM);
      this.shoulders.push(arm); this.elbows.push(elbow);
      form(arm,fabric,[[-.264,.056,.057],[-.18,.063,.067],[-.074,.071,.074],[-.002,.071,.074],[.039,.045,.049]]);
      form(elbow,fabric,[[-.226,.042,.042],[-.13,.05,.054],[-.042,.057,.056],[.022,.05,.053]]);
      form(elbow,navy,[[-.226,.044,.044],[-.198,.045,.046]]);
      // Main : paume au poignet, doigts et pouce articulés (paume tournée vers le corps).
      // Gant : manchette, paume plate (épaisseur vers le corps), quatre doigts à deux phalanges et pouce vers l'avant.
      const wrist=this.joint(elbow,0,-FOREARM);
      form(wrist,cuff,[[-.016,.024,.031],[.01,.026,.033]]);
      form(wrist,glove,[[-.006,.016,.03],[-.02,.017,.035],[-.045,.016,.037],[-.064,.013,.035]]);
      const finger=this.joint(wrist,0,-.058), tips: THREE.Group[] = [];
      for (const [z, first, second] of [[-.026,.029,.023],[-.009,.033,.027],[.009,.032,.025],[.026,.025,.02]]) {
        capsule(finger,glove,0,-first/2,z,.0086,first);
        const tip=this.joint(finger,0,-first+.005,z);
        capsule(tip,glove,0,-second/2,0,.0079,second);
        tips.push(tip);
      }
      const thumb=this.joint(wrist,-side*.011,-.02,-.03);
      const thumbBone=capsule(thumb,glove,0,-.016,-.004,.0108,.034); thumbBone.rotation.set(.38,0,-side*.28);
      this.wrists.push(wrist); this.fingers.push(finger); this.thumbs.push(thumb); this.fingerTips.push(tips);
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
    this.last.copy(eyes.position);
    this.body.position.set(x,footY,z);
    eyes.getWorldDirection(this.direction);
    this.body.rotation.y=Math.atan2(-this.direction.x,-this.direction.z);
    this.poseLimbs(moving,crouch);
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

  private poseLimbs(moving: boolean, crouch: number) {
    const kneeAngle=crouch*1.12;
    this.figure.position.y=-.80*(1-Math.cos(kneeAngle))/METRES_PER_FOOT;
    const reach=Math.sin(Math.PI*THREE.MathUtils.clamp((performance.now()-this.reachStart)/650,0,1));
    for(let i=0;i<2;i++){
      const swing=moving?Math.sin(this.phase+i*Math.PI):0;
      this.legs[i].rotation.x=kneeAngle+swing*.45;
      this.knees[i].rotation.x=-2*kneeAngle-Math.max(0,-swing)*.57;
      // set() complet : la prise des mains peut avoir écrit les trois axes à l'image précédente.
      this.shoulders[i].rotation.set(-swing*.36+(i===1?reach*.98:0),0,(i===0?-1:1)*.075);
      this.elbows[i].rotation.set(.12+Math.max(0,-swing)*.24+(i===1?reach*.5:0),0,0);
    }
    this.poseSpine();
    this.applyHandTargets();
    this.poseHands();
  }

  /** Dos incliné puis tête orientée vers le point regardé, amortis et bornés. */
  private poseSpine() {
    const now = performance.now(), dt = THREE.MathUtils.clamp((now - this.lastPose) / 1000, 0, .1);
    this.lastPose = now;
    // Rotation x négative = buste vers l'avant (le personnage regarde vers -z).
    this.chest.rotation.x = THREE.MathUtils.damp(this.chest.rotation.x, -this.lean, 7, dt);
    let yaw = 0, pitch = 0;
    if (this.looking && this.body.visible) {
      this.chest.updateWorldMatrix(true, false);
      const local = this.neck.parent!.worldToLocal(this.lookLocal.copy(this.lookTarget)).sub(this.neck.position);
      local.y -= .14; // des yeux, pas de la base du cou
      yaw = THREE.MathUtils.clamp(Math.atan2(-local.x, -local.z), -1.1, 1.1);
      pitch = THREE.MathUtils.clamp(Math.atan2(local.y, Math.hypot(local.x, local.z)), -.75, .6);
    }
    this.headYaw = THREE.MathUtils.damp(this.headYaw, yaw, 6, dt);
    this.headPitch = THREE.MathUtils.damp(this.headPitch, pitch, 6, dt);
    this.neck.rotation.set(this.headPitch, this.headYaw, 0, 'YXZ');
  }

  /** Poignet légèrement fléchi et doigts refermés sur la prise. */
  private poseHands() {
    for (let i = 0; i < 2; i++) {
      const grip = this.handTargets[i] ? this.handWeight : 0, side = i === 0 ? -1 : 1;
      this.wrists[i].rotation.set(-.25 * grip, 0, 0);
      this.fingers[i].rotation.set(0, 0, -side * (.18 + 1.25 * grip));
      this.thumbs[i].rotation.set(-.35 * grip, 0, -side * (.1 + .55 * grip));
      for (const tip of this.fingerTips[i]) tip.rotation.set(0, 0, -side * (.14 + .8 * grip));
    }
  }

  dispose() {
    this.body.removeFromParent();
    this.geometries.forEach(geometry => geometry.dispose());
    this.materials.forEach(material => material.dispose());
  }
}
