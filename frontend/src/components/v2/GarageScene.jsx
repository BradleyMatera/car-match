import { useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import * as THREE from 'three';

// Painterly NPR garage diorama — "a moment from a larger world": a coupe on
// stands under a hanging work lamp, neon sign humming on the back wall.
// Honest 3D: procedural geometry, toon ramps, ink outlines, literal light
// sources (warm lamp key, cool neon). Mounted lazily by GarageDiorama.

const ink = '#0b0e12';

const rampTexture = (steps) => {
  const data = new Uint8Array(steps.flatMap(s => [s, s, s, 255]));
  const t = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
  t.minFilter = THREE.NearestFilter;
  t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
};

const ramp3 = rampTexture([70, 150, 235]);
const rampWarm = rampTexture([120, 210, 255]);

const InkHull = ({ scale = 1.045, children }) => (
  <mesh scale={scale} material={new THREE.MeshBasicMaterial({ color: ink, side: THREE.BackSide })}>
    {children}
  </mesh>
);

const Toon = ({ color, ramp = ramp3, emissive = '#000000', emissiveIntensity = 0 }) => (
  <meshToonMaterial color={color} gradientMap={ramp} emissive={emissive} emissiveIntensity={emissiveIntensity} />
);

const Wheel = ({ position }) => (
  <group position={position} rotation={[0, 0, Math.PI / 2]}>
    <mesh>
      <cylinderGeometry args={[0.34, 0.34, 0.24, 20]} />
      <Toon color="#15181d" />
    </mesh>
    <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0.125, 0]}>
      <cylinderGeometry args={[0.15, 0.15, 0.02, 12]} />
      <meshToonMaterial color="#8a9099" gradientMap={ramp3} />
    </mesh>
    <InkHull scale={1.06}><cylinderGeometry args={[0.34, 0.34, 0.24, 20]} /></InkHull>
  </group>
);

const Car = () => (
  <group position={[0.15, 0, 0]}>
    {/* body — long low coupe */}
    <mesh position={[0, 0.62, 0]}>
      <boxGeometry args={[3.5, 0.55, 1.45]} />
      <Toon color="#8f2f26" ramp={rampWarm} />
    </mesh>
    {/* nose taper + rear deck */}
    <mesh position={[1.62, 0.55, 0]}>
      <boxGeometry args={[0.35, 0.4, 1.35]} />
      <Toon color="#8f2f26" ramp={rampWarm} />
    </mesh>
    {/* cabin */}
    <mesh position={[-0.25, 1.08, 0]}>
      <boxGeometry args={[1.7, 0.5, 1.25]} />
      <Toon color="#5e2620" ramp={rampWarm} />
    </mesh>
    {/* greenhouse glass */}
    <mesh position={[-0.25, 1.1, 0]}>
      <boxGeometry args={[1.5, 0.36, 1.27]} />
      <meshToonMaterial color="#20262e" gradientMap={ramp3} />
    </mesh>
    {/* sill + splitter accents */}
    <mesh position={[0, 0.38, 0]}>
      <boxGeometry args={[3.6, 0.14, 1.5]} />
      <Toon color="#10141a" />
    </mesh>
    {/* tail lamp bar — literal light */}
    <mesh position={[-1.78, 0.68, 0]}>
      <boxGeometry args={[0.05, 0.09, 1.1]} />
      <meshBasicMaterial color="#ff5a3c" />
    </mesh>
    <Wheel position={[1.15, 0.34, 0.72]} />
    <Wheel position={[1.15, 0.34, -0.72]} />
    <Wheel position={[-1.15, 0.34, 0.72]} />
    <Wheel position={[-1.15, 0.34, -0.72]} />
    {/* ink hulls on main masses */}
    <mesh position={[0, 0.62, 0]} scale={1.035}>
      <boxGeometry args={[3.5, 0.55, 1.45]} />
      <meshBasicMaterial color={ink} side={THREE.BackSide} />
    </mesh>
    <mesh position={[-0.25, 1.08, 0]} scale={1.05}>
      <boxGeometry args={[1.7, 0.5, 1.25]} />
      <meshBasicMaterial color={ink} side={THREE.BackSide} />
    </mesh>
  </group>
);

const Lamp = () => {
  const cone = useRef();
  const light = useRef();
  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    const flicker = 0.92 + Math.sin(t * 0.9) * 0.05 + Math.sin(t * 7.3) * 0.03;
    if (light.current) light.current.intensity = 42 * flicker;
    if (cone.current) cone.current.material.opacity = 0.10 + (flicker - 0.9) * 0.5;
  });
  return (
    <group position={[0.4, 3.4, 0.2]}>
      {/* cord */}
      <mesh position={[0, 0.8, 0]}>
        <cylinderGeometry args={[0.015, 0.015, 1.6, 6]} />
        <meshBasicMaterial color={ink} />
      </mesh>
      {/* shade */}
      <mesh>
        <coneGeometry args={[0.5, 0.42, 24, 1, true]} />
        <meshToonMaterial color="#2c3540" gradientMap={ramp3} side={THREE.DoubleSide} />
      </mesh>
      {/* bulb — literal warm source */}
      <mesh position={[0, -0.12, 0]}>
        <sphereGeometry args={[0.09, 12, 12]} />
        <meshBasicMaterial color="#ffd9a0" />
      </mesh>
      {/* visible cone of light */}
      <mesh ref={cone} position={[0, -1.1, 0]}>
        <coneGeometry args={[1.35, 2.1, 24, 1, true]} />
        <meshBasicMaterial color="#ffb46b" transparent opacity={0.12} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <pointLight ref={light} color="#ffb46b" intensity={42} distance={9} decay={1.8} position={[0, -0.4, 0]} />
    </group>
  );
};

const NeonSign = () => {
  const tube = useRef();
  const glow = useRef();
  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    // long-cycle hum + rare dip
    const hum = 0.9 + Math.sin(t * 0.6) * 0.08;
    const dip = (Math.sin(t * 11.0) > 0.985 || Math.sin(t * 4.7 + 2.1) > 0.995) ? 0.55 : 1;
    const v = hum * dip;
    if (tube.current) tube.current.material.color.setRGB(0.47 * v, 0.89 * v, 0.84 * v);
    if (glow.current) glow.current.intensity = 6 * v;
  });
  return (
    <group position={[-1.7, 2.15, -2.38]} rotation={[0, 0, 0]}>
      <mesh ref={tube}>
        <boxGeometry args={[1.7, 0.09, 0.05]} />
        <meshBasicMaterial color="#77e3d7" toneMapped={false} />
      </mesh>
      <mesh position={[0, -0.16, 0]}>
        <boxGeometry args={[1.15, 0.06, 0.05]} />
        <meshBasicMaterial color="#77e3d7" toneMapped={false} />
      </mesh>
      <pointLight ref={glow} color="#77e3d7" intensity={6} distance={6} decay={1.9} position={[0, 0, 0.5]} />
    </group>
  );
};

const Props = () => (
  <>
    {/* tire stack */}
    {[[2.35, 0.16, -1.15], [2.35, 0.42, -1.15], [2.35, 0.68, -1.12]].map((p, i) => (
      <mesh key={i} position={p}>
        <cylinderGeometry args={[0.36, 0.36, 0.24, 18]} />
        <meshToonMaterial color="#171b21" gradientMap={ramp3} />
      </mesh>
    ))}
    {/* crate */}
    <mesh position={[-2.5, 0.3, -0.7]} rotation={[0, 0.28, 0]}>
      <boxGeometry args={[0.62, 0.6, 0.62]} />
      <meshToonMaterial color="#6e5a3d" gradientMap={rampWarm} />
    </mesh>
    {/* workbench silhouette */}
    <group position={[-2.1, 0, -2.1]}>
      <mesh position={[0, 0.82, 0]}>
        <boxGeometry args={[1.5, 0.09, 0.6]} />
        <meshToonMaterial color="#3a2f24" gradientMap={rampWarm} />
      </mesh>
      <mesh position={[-0.6, 0.4, 0]}><boxGeometry args={[0.1, 0.8, 0.5]} /><meshToonMaterial color="#241d16" gradientMap={rampWarm} /></mesh>
      <mesh position={[0.6, 0.4, 0]}><boxGeometry args={[0.1, 0.8, 0.5]} /><meshToonMaterial color="#241d16" gradientMap={rampWarm} /></mesh>
    </group>
  </>
);

const Scene = () => (
  <>
    <color attach="background" args={['#10161d']} />
    <fog attach="fog" args={['#10161d', 7.5, 14]} />
    <ambientLight intensity={0.22} color="#8fa0b3" />
    <directionalLight position={[4, 6, 5]} intensity={0.35} color="#c7d2dd" />
    <Lamp />
    <NeonSign />
    {/* floor */}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]}>
      <planeGeometry args={[18, 14]} />
      <meshToonMaterial color="#1a212a" gradientMap={ramp3} />
    </mesh>
    {/* painted floor slab under the car */}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0.15, 0.012, 0]}>
      <planeGeometry args={[5.4, 3.4]} />
      <meshToonMaterial color="#232c37" gradientMap={ramp3} />
    </mesh>
    {/* back wall */}
    <mesh position={[0, 2.2, -2.45]}>
      <planeGeometry args={[18, 5]} />
      <meshToonMaterial color="#1c232d" gradientMap={ramp3} />
    </mesh>
    <Car />
    <Props />
  </>
);

const GarageScene = ({ animate = true }) => (
  <Canvas
    dpr={[1, 2]}
    frameloop={animate ? 'always' : 'demand'}
    camera={{ position: [4.6, 2.5, 5.4], fov: 40 }}
    gl={{ antialias: true, powerPreference: 'low-power' }}
    style={{ width: '100%', height: '100%' }}
    onCreated={({ camera }) => camera.lookAt(0.1, 0.9, -0.4)}
  >
    <Scene />
  </Canvas>
);

export default GarageScene;
