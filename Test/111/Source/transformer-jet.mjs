import * as THREE from 'three';

function quatTrack(nodeName, times, eulers) {
  const values = [];
  const q = new THREE.Quaternion();
  for (const [x, y, z] of eulers) {
    q.setFromEuler(new THREE.Euler(x, y, z, 'XYZ'));
    values.push(q.x, q.y, q.z, q.w);
  }
  return new THREE.QuaternionKeyframeTrack(`${nodeName}.quaternion`, times, values);
}

function vecTrack(nodeName, times, vectors) {
  const values = [];
  for (const [x, y, z] of vectors) values.push(x, y, z);
  return new THREE.VectorKeyframeTrack(`${nodeName}.position`, times, values);
}

export function createModel() {
  const root = new THREE.Group();
  root.name = 'TransformerJet';

  // Low-Poly flat-shaded materials
  const matBlue = new THREE.MeshStandardMaterial({
    name: 'armorBlue',
    color: 0x2b5ca8,
    metalness: 0.35,
    roughness: 0.45,
    flatShading: true,
  });
  const matWhite = new THREE.MeshStandardMaterial({
    name: 'armorWhite',
    color: 0xe4e9f0,
    metalness: 0.15,
    roughness: 0.55,
    flatShading: true,
  });
  const matFrame = new THREE.MeshStandardMaterial({
    name: 'frameDark',
    color: 0x2a2f38,
    metalness: 0.55,
    roughness: 0.5,
    flatShading: true,
  });
  const matCanopy = new THREE.MeshStandardMaterial({
    name: 'canopyGlass',
    color: 0x3ec6ff,
    emissive: 0x0b4c78,
    emissiveIntensity: 0.45,
    metalness: 0.15,
    roughness: 0.18,
    flatShading: true,
  });
  const matGlow = new THREE.MeshStandardMaterial({
    name: 'glowCyan',
    color: 0x7ef2ff,
    emissive: 0x00d9ff,
    emissiveIntensity: 1.5,
    metalness: 0.05,
    roughness: 0.25,
    flatShading: true,
  });
  const matRed = new THREE.MeshStandardMaterial({
    name: 'accentRed',
    color: 0xe6483c,
    metalness: 0.2,
    roughness: 0.45,
    flatShading: true,
  });

  // BodyRoot
  const bodyRoot = new THREE.Group();
  bodyRoot.name = 'BodyRoot';
  bodyRoot.position.set(0, 1.05, 0);
  root.add(bodyRoot);

  const pelvis = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.18, 0.18, 6), matFrame);
  pelvis.name = 'Pelvis';
  pelvis.position.set(0, -0.04, 0);
  bodyRoot.add(pelvis);

  const waistSkirt = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.11, 0.26), matWhite);
  waistSkirt.name = 'WaistSkirt';
  waistSkirt.position.set(0, -0.01, 0.02);
  bodyRoot.add(waistSkirt);

  // Chest
  const chest = new THREE.Group();
  chest.name = 'Chest';
  chest.position.set(0, 0.24, 0);
  bodyRoot.add(chest);

  const torsoCore = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.22, 0.42, 6), matBlue);
  torsoCore.name = 'TorsoCore';
  torsoCore.scale.set(1.15, 1.0, 0.72);
  chest.add(torsoCore);

  const chestPlate = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.22, 0.1), matWhite);
  chestPlate.name = 'ChestPlate';
  chestPlate.position.set(0, 0.07, 0.15);
  chest.add(chestPlate);

  const chestCrest = new THREE.Mesh(new THREE.OctahedronGeometry(0.08, 0), matRed);
  chestCrest.name = 'ChestCrest';
  chestCrest.position.set(0, 0.12, 0.21);
  chestCrest.scale.set(1.4, 0.7, 0.5);
  chest.add(chestCrest);

  // Faceted Low-Poly Canopy
  const canopy = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 0.34, 6), matCanopy);
  canopy.name = 'Canopy';
  canopy.position.set(0, 0.01, 0.18);
  canopy.scale.set(1.0, 1.0, 0.65);
  chest.add(canopy);

  // HeadPivot (retracts inside Chest in Jet Mode)
  const headPivot = new THREE.Group();
  headPivot.name = 'HeadPivot';
  headPivot.position.set(0, 0.34, 0.02);
  chest.add(headPivot);

  const headHelmet = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 0.23, 6), matWhite);
  headHelmet.name = 'HeadHelmet';
  headPivot.add(headHelmet);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.055, 0.05), matGlow);
  visor.name = 'Visor';
  visor.position.set(0, 0.02, 0.11);
  headPivot.add(visor);

  const crestL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.035, 0.03), matRed);
  crestL.name = 'HeadCrest_L';
  crestL.position.set(-0.07, 0.13, 0.08);
  crestL.rotation.z = 0.48;
  headPivot.add(crestL);

  const crestR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.035, 0.03), matRed);
  crestR.name = 'HeadCrest_R';
  crestR.position.set(0.07, 0.13, 0.08);
  crestR.rotation.z = -0.48;
  headPivot.add(crestR);

  // BackPack + NoseCone + Wings + TailFins
  const backPack = new THREE.Group();
  backPack.name = 'BackPack';
  backPack.position.set(0, 0.06, -0.2);
  chest.add(backPack);

  const packCore = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.14), matFrame);
  packCore.name = 'PackCore';
  backPack.add(packCore);

  // Low-Poly Faceted NoseCone (6-sided)
  const nosePivot = new THREE.Group();
  nosePivot.name = 'NosePivot';
  nosePivot.position.set(0, 0.18, -0.02);
  nosePivot.rotation.set(Math.PI, 0, 0);
  backPack.add(nosePivot);

  const noseBase = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.17, 0.34, 6), matWhite);
  noseBase.name = 'NoseBase';
  noseBase.position.set(0, 0.17, 0.12);
  nosePivot.add(noseBase);

  const noseTip = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.5, 6), matBlue);
  noseTip.name = 'NoseTip';
  noseTip.position.set(0, 0.59, 0.12);
  nosePivot.add(noseTip);

  const noseStripe = new THREE.Mesh(new THREE.CylinderGeometry(0.136, 0.136, 0.06, 6), matRed);
  noseStripe.name = 'NoseStripe';
  noseStripe.position.set(0, 0.35, 0.12);
  nosePivot.add(noseStripe);

  // Low-Poly Delta Wings
  function buildWing(side) {
    const sign = side === 'L' ? -1 : 1;
    const wing = new THREE.Group();
    wing.name = `Wing_${side}`;
    wing.position.set(sign * 0.18, 0.06, -0.04);
    wing.rotation.set(0.12, sign * 1.15, sign * -0.25);

    const shape = new THREE.Shape();
    shape.moveTo(0, 0.3);
    shape.lineTo(sign * 0.94, -0.22);
    shape.lineTo(sign * 0.94, -0.42);
    shape.lineTo(0, -0.34);
    shape.closePath();

    const wingGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.035, bevelEnabled: false });
    const wingMesh = new THREE.Mesh(wingGeo, matWhite);
    wingMesh.name = `WingBlade_${side}`;
    wingMesh.position.set(0, 0, -0.0175);
    wing.add(wingMesh);

    const wingStripe = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.2, 0.045), matRed);
    wingStripe.name = `WingTip_${side}`;
    wingStripe.position.set(sign * 0.86, -0.31, 0);
    wing.add(wingStripe);

    const missile = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.4, 5), matBlue);
    missile.name = `WingPod_${side}`;
    missile.position.set(sign * 0.5, -0.22, 0.045);
    wing.add(missile);

    return wing;
  }

  backPack.add(buildWing('L'), buildWing('R'));

  // Low-Poly Tail Fins
  function buildTailFin(side) {
    const sign = side === 'L' ? -1 : 1;
    const finPivot = new THREE.Group();
    finPivot.name = `TailFin_${side}`;
    finPivot.position.set(sign * 0.16, -0.14, -0.06);
    finPivot.rotation.set(0, 0, sign * 1.4);

    const finMesh = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.34, 0.2), matBlue);
    finMesh.name = `TailFinMesh_${side}`;
    finMesh.position.set(0, 0.16, -0.08);
    finMesh.rotation.x = -0.35;
    finPivot.add(finMesh);

    const finTip = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.07, 0.13), matRed);
    finTip.name = `TailFinTip_${side}`;
    finTip.position.set(0, 0.31, -0.13);
    finTip.rotation.x = -0.35;
    finPivot.add(finTip);

    return finPivot;
  }

  backPack.add(buildTailFin('L'), buildTailFin('R'));

  // Low-Poly Arms
  function buildArm(side) {
    const sign = side === 'L' ? -1 : 1;
    const shoulder = new THREE.Group();
    shoulder.name = `Shoulder_${side}`;
    shoulder.position.set(sign * 0.34, 0.14, 0);

    const pauldron = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.22, 6), matBlue);
    pauldron.name = `Pauldron_${side}`;
    shoulder.add(pauldron);

    const upperArm = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.065, 0.24, 6), matFrame);
    upperArm.name = `UpperArm_${side}`;
    upperArm.position.set(0, -0.2, 0);
    shoulder.add(upperArm);

    const foreArm = new THREE.Group();
    foreArm.name = `Arm_${side}`;
    foreArm.position.set(0, -0.34, 0);
    foreArm.rotation.set(-0.18, 0, 0);
    shoulder.add(foreArm);

    const gauntlet = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.08, 0.32, 6), matWhite);
    gauntlet.name = `Gauntlet_${side}`;
    gauntlet.position.set(0, -0.14, 0);
    foreArm.add(gauntlet);

    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.09), matFrame);
    hand.name = `Hand_${side}`;
    hand.position.set(0, -0.34, 0);
    foreArm.add(hand);

    return shoulder;
  }

  chest.add(buildArm('L'), buildArm('R'));

  // Low-Poly Legs + Thrusters
  function buildLeg(side) {
    const sign = side === 'L' ? -1 : 1;
    const hip = new THREE.Group();
    hip.name = `Hip_${side}`;
    hip.position.set(sign * 0.15, -0.14, 0);

    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.09, 0.38, 6), matWhite);
    thigh.name = `Thigh_${side}`;
    thigh.position.set(0, -0.19, 0);
    hip.add(thigh);

    const leg = new THREE.Group();
    leg.name = `Leg_${side}`;
    leg.position.set(0, -0.4, 0);
    hip.add(leg);

    const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.1, 0.44, 6), matBlue);
    shin.name = `Shin_${side}`;
    shin.position.set(0, -0.22, 0);
    leg.add(shin);

    const kneePad = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.13, 0.07), matRed);
    kneePad.name = `KneePad_${side}`;
    kneePad.position.set(0, -0.04, 0.12);
    leg.add(kneePad);

    const foot = new THREE.Group();
    foot.name = `Foot_${side}`;
    foot.position.set(0, -0.45, 0);
    leg.add(foot);

    const footSole = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 0.32), matFrame);
    footSole.name = `FootSole_${side}`;
    footSole.position.set(0, -0.05, 0.06);
    foot.add(footSole);

    const thruster = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.14, 6), matFrame);
    thruster.name = `Thruster_${side}`;
    thruster.position.set(0, -0.44, -0.02);
    leg.add(thruster);

    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.18, 5), matGlow);
    flame.name = `Afterburner_${side}`;
    flame.position.set(0, -0.56, -0.02);
    flame.rotation.x = Math.PI;
    flame.scale.set(0.3, 0.2, 0.3);
    leg.add(flame);

    return hip;
  }

  bodyRoot.add(buildLeg('L'), buildLeg('R'));

  // ---------------- Animation Clips ----------------
  const idleClip = new THREE.AnimationClip('Idle', 2.4, [
    vecTrack('BodyRoot', [0, 1.2, 2.4], [[0, 1.05, 0], [0, 1.07, 0], [0, 1.05, 0]]),
    quatTrack('HeadPivot', [0, 0.8, 1.6, 2.4], [[0, 0, 0], [0, 0.18, 0], [0, -0.18, 0], [0, 0, 0]]),
    quatTrack('Shoulder_L', [0, 1.2, 2.4], [[0, 0, 0.08], [0, 0, 0.14], [0, 0, 0.08]]),
    quatTrack('Shoulder_R', [0, 1.2, 2.4], [[0, 0, -0.08], [0, 0, -0.14], [0, 0, -0.08]]),
  ]);

  const tTransform = [0, 0.6, 1.4, 2.2];
  const toJetTracks = [
    quatTrack('BodyRoot', tTransform, [[0, 0, 0], [0.25, 0, 0], [1.25, 0, 0], [Math.PI / 2, 0, 0]]),
    vecTrack('BodyRoot', tTransform, [[0, 1.05, 0], [0, 1.12, 0], [0, 1.18, 0], [0, 1.15, 0]]),
    vecTrack('HeadPivot', tTransform, [[0, 0.34, 0.02], [0, 0.34, 0.02], [0, 0.14, 0], [0, 0.06, 0]]),
    quatTrack('NosePivot', tTransform, [[Math.PI, 0, 0], [Math.PI * 0.72, 0, 0], [0.35, 0, 0], [0, 0, 0]]),
    quatTrack('Wing_L', tTransform, [[0.12, -1.15, 0.25], [0.08, -0.75, 0.16], [0.02, -0.15, 0.04], [0, 0, 0]]),
    quatTrack('Wing_R', tTransform, [[0.12, 1.15, -0.25], [0.08, 0.75, -0.16], [0.02, 0.15, -0.04], [0, 0, 0]]),
    quatTrack('TailFin_L', tTransform, [[0, 0, -1.4], [0, 0, -1.0], [0, 0, -0.3], [-Math.PI / 2, 0.25, 0]]),
    quatTrack('TailFin_R', tTransform, [[0, 0, 1.4], [0, 0, 1.0], [0, 0, 0.3], [-Math.PI / 2, -0.25, 0]]),
    vecTrack('Shoulder_L', tTransform, [[-0.34, 0.14, 0], [-0.30, 0.12, 0], [-0.24, 0.06, -0.02], [-0.22, 0.02, -0.04]]),
    vecTrack('Shoulder_R', tTransform, [[0.34, 0.14, 0], [0.30, 0.12, 0], [0.24, 0.06, -0.02], [0.22, 0.02, -0.04]]),
    quatTrack('Shoulder_L', tTransform, [[0, 0, 0.08], [0.2, 0, 0.05], [0.1, 0, 0.02], [0, 0, 0]]),
    quatTrack('Shoulder_R', tTransform, [[0, 0, -0.08], [0.2, 0, -0.05], [0.1, 0, -0.02], [0, 0, 0]]),
    quatTrack('Arm_L', tTransform, [[-0.18, 0, 0], [-0.1, 0, 0], [0, 0, 0], [0, 0, 0]]),
    quatTrack('Arm_R', tTransform, [[-0.18, 0, 0], [-0.1, 0, 0], [0, 0, 0], [0, 0, 0]]),
    vecTrack('Hip_L', tTransform, [[-0.15, -0.14, 0], [-0.12, -0.14, 0], [-0.11, -0.14, 0], [-0.11, -0.14, 0]]),
    vecTrack('Hip_R', tTransform, [[0.15, -0.14, 0], [0.12, -0.14, 0], [0.11, -0.14, 0], [0.11, -0.14, 0]]),
    quatTrack('Foot_L', tTransform, [[0, 0, 0], [0.4, 0, 0], [1.1, 0, 0], [1.45, 0, 0]]),
    quatTrack('Foot_R', tTransform, [[0, 0, 0], [0.4, 0, 0], [1.1, 0, 0], [1.45, 0, 0]]),
    new THREE.VectorKeyframeTrack('Afterburner_L.scale', tTransform, [0.3, 0.2, 0.3, 0.4, 0.3, 0.4, 0.8, 0.9, 0.8, 1.0, 1.3, 1.0]),
    new THREE.VectorKeyframeTrack('Afterburner_R.scale', tTransform, [0.3, 0.2, 0.3, 0.4, 0.3, 0.4, 0.8, 0.9, 0.8, 1.0, 1.3, 1.0]),
  ];

  const transformToJetClip = new THREE.AnimationClip('TransformToJet', 2.2, toJetTracks);

  const jetFlightClip = new THREE.AnimationClip('JetFlight', 2.0, [
    vecTrack('BodyRoot', [0, 1.0, 2.0], [[0, 1.15, 0], [0, 1.24, 0], [0, 1.15, 0]]),
    quatTrack('BodyRoot', [0, 0.5, 1.5, 2.0], [[Math.PI / 2, 0, 0], [Math.PI / 2, 0.14, 0], [Math.PI / 2, -0.14, 0], [Math.PI / 2, 0, 0]]),
    vecTrack('HeadPivot', [0, 2.0], [[0, 0.06, 0], [0, 0.06, 0]]),
    quatTrack('NosePivot', [0, 2.0], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Wing_L', [0, 2.0], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Wing_R', [0, 2.0], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('TailFin_L', [0, 2.0], [[-Math.PI / 2, 0.25, 0], [-Math.PI / 2, 0.25, 0]]),
    quatTrack('TailFin_R', [0, 2.0], [[-Math.PI / 2, -0.25, 0], [-Math.PI / 2, -0.25, 0]]),
    vecTrack('Shoulder_L', [0, 2.0], [[-0.22, 0.02, -0.04], [-0.22, 0.02, -0.04]]),
    vecTrack('Shoulder_R', [0, 2.0], [[0.22, 0.02, -0.04], [0.22, 0.02, -0.04]]),
    quatTrack('Arm_L', [0, 2.0], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Arm_R', [0, 2.0], [[0, 0, 0], [0, 0, 0]]),
    vecTrack('Hip_L', [0, 2.0], [[-0.11, -0.14, 0], [-0.11, -0.14, 0]]),
    vecTrack('Hip_R', [0, 2.0], [[0.11, -0.14, 0], [0.11, -0.14, 0]]),
    quatTrack('Foot_L', [0, 2.0], [[1.45, 0, 0], [1.45, 0, 0]]),
    quatTrack('Foot_R', [0, 2.0], [[1.45, 0, 0], [1.45, 0, 0]]),
    new THREE.VectorKeyframeTrack('Afterburner_L.scale', [0, 0.5, 1.0, 1.5, 2.0], [1.0, 1.2, 1.0, 1.15, 1.6, 1.15, 1.0, 1.2, 1.0, 1.15, 1.6, 1.15, 1.0, 1.2, 1.0]),
    new THREE.VectorKeyframeTrack('Afterburner_R.scale', [0, 0.5, 1.0, 1.5, 2.0], [1.0, 1.2, 1.0, 1.15, 1.6, 1.15, 1.0, 1.2, 1.0, 1.15, 1.6, 1.15, 1.0, 1.2, 1.0]),
  ]);

  const toRobotTracks = toJetTracks.map((track) => {
    const stride = track.getValueSize();
    const times = Array.from(track.times).map((t) => Number((2.2 - t).toFixed(4))).reverse();
    const values = [];
    for (let i = track.times.length - 1; i >= 0; i--) {
      for (let k = 0; k < stride; k++) values.push(track.values[i * stride + k]);
    }
    const Ctor = track.constructor;
    return new Ctor(track.name, times, values);
  });
  const transformToRobotClip = new THREE.AnimationClip('TransformToRobot', 2.2, toRobotTracks);

  root.animations = [idleClip, transformToJetClip, jetFlightClip, transformToRobotClip];
  return root;
}
