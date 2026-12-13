import { useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { ContactShadows } from '@react-three/drei';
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

const poolTexture = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255, 190, 110, 0.55)');
  grad.addColorStop(0.55, 'rgba(255, 170, 90, 0.18)');
  grad.addColorStop(1, 'rgba(255, 160, 80, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  return t;
})();

const InkHull = ({ scale = 1.045, children }) => (
  <mesh scale={scale} material={new THREE.MeshBasicMaterial({ color: ink, side: THREE.BackSide })}>
    {children}
  </mesh>
);

const Toon = ({ color, ramp = ramp3, emissive = '#000000', emissiveIntensity = 0 }) => (
  <meshToonMaterial color={color} gradientMap={ramp} emissive={emissive} emissiveIntensity={emissiveIntensity} />
);

const Wheel = ({ position }) => {
  const side = Math.sign(position[2]) || 1;
  return (
    <group position={position} rotation={[Math.PI / 2, 0, 0]}>
      {/* tire */}
      <mesh>
        <cylinderGeometry args={[0.37, 0.37, 0.26, 24]} />
        <Toon color="#14181e" />
      </mesh>
      {/* steel rim on the outer face */}
      <mesh position={[0, side * 0.135, 0]}>
        <cylinderGeometry args={[0.21, 0.21, 0.03, 20]} />
        <meshToonMaterial color="#a8adb4" gradientMap={ramp3} />
      </mesh>
      <mesh position={[0, side * 0.152, 0]}>
        <cylinderGeometry args={[0.07, 0.07, 0.02, 12]} />
        <meshToonMaterial color="#d8d2c4" gradientMap={rampWarm} />
      </mesh>
      <InkHull scale={1.05}><cylinderGeometry args={[0.37, 0.37, 0.26, 24]} /></InkHull>
    </group>
  );
};

const Car = () => (
  <group position={[0.15, 0, 0]}>
    {/* lower shell — long low fastback, cream like the illustration it replaces */}
    <mesh position={[0, 0.56, 0]}>
      <boxGeometry args={[3.6, 0.5, 1.5]} />
      <Toon color="#e4dbc6" ramp={rampWarm} />
    </mesh>
    {/* hood line — drops toward the nose */}
    <mesh position={[1.55, 0.72, 0]} rotation={[0, 0, -0.09]}>
      <boxGeometry args={[0.9, 0.22, 1.42]} />
      <Toon color="#e4dbc6" ramp={rampWarm} />
    </mesh>
    {/* fastback deck — slopes down to the tail */}
    <mesh position={[-1.55, 0.78, 0]} rotation={[0, 0, 0.16]}>
      <boxGeometry args={[0.85, 0.22, 1.42]} />
      <Toon color="#e4dbc6" ramp={rampWarm} />
    </mesh>
    {/* cabin — short glass band pushed back; raked windshield, fastback rear */}
    <mesh position={[-0.45, 1.0, 0]}>
      <boxGeometry args={[1.5, 0.36, 1.32]} />
      <meshToonMaterial color="#46586a" gradientMap={ramp3} />
    </mesh>
    <mesh position={[-0.55, 1.2, 0]}>
      <boxGeometry args={[1.15, 0.14, 1.16]} />
      <Toon color="#e4dbc6" ramp={rampWarm} />
    </mesh>
    {/* pillars — cream posts frame the glass so it reads as a cabin */}
    {[-1.28, -0.28].map(x => [0.68, -0.68].map(z => (
      <mesh key={`${x}-${z}`} position={[x, 1.08, z]}>
        <boxGeometry args={[0.1, 0.4, 0.06]} />
        <Toon color="#e4dbc6" ramp={rampWarm} />
      </mesh>
    )))}
    {/* red rally stripe along the sill — the illustration's accent */}
    <mesh position={[0, 0.42, 0]}>
      <boxGeometry args={[3.66, 0.14, 1.54]} />
      <Toon color="#a03024" ramp={rampWarm} />
    </mesh>
    {/* bumpers */}
    <mesh position={[1.86, 0.46, 0]}>
      <boxGeometry args={[0.14, 0.18, 1.44]} />
      <Toon color="#1a2027" />
    </mesh>
    <mesh position={[-1.86, 0.46, 0]}>
      <boxGeometry args={[0.14, 0.18, 1.44]} />
      <Toon color="#1a2027" />
    </mesh>
    {/* headlamps + tail bar — literal lights */}
    {[0.45, -0.45].map(z => (
      <mesh key={z} position={[1.94, 0.62, z]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.09, 0.09, 0.04, 16]} />
        <meshBasicMaterial color="#ffe9b8" />
      </mesh>
    ))}
    <mesh position={[-1.94, 0.66, 0]}>
      <boxGeometry args={[0.04, 0.08, 1.15]} />
      <meshBasicMaterial color="#ff5a3c" />
    </mesh>
    {/* wheel arches — dark half-disc recesses on the body sides */}
    {[1.15, -1.15].map(x => [0.77, -0.77].map(z => (
      <mesh key={`${x}-${z}`} position={[x, 0.34, z]}>
        <circleGeometry args={[0.44, 20, 0, Math.PI]} />
        <meshBasicMaterial color={ink} side={THREE.DoubleSide} />
      </mesh>
    )))}
    <Wheel position={[1.15, 0.37, 0.72]} />
    <Wheel position={[1.15, 0.37, -0.72]} />
    <Wheel position={[-1.15, 0.37, 0.72]} />
    <Wheel position={[-1.15, 0.37, -0.72]} />
    {/* ink hulls on the main masses */}
    <mesh position={[0, 0.56, 0]} scale={1.03}>
      <boxGeometry args={[3.6, 0.5, 1.5]} />
      <meshBasicMaterial color={ink} side={THREE.BackSide} />
    </mesh>
    <mesh position={[-0.45, 1.0, 0]} scale={1.045}>
      <boxGeometry args={[1.5, 0.32, 1.32]} />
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
    if (cone.current) cone.current.material.opacity = 0.06 + (flicker - 0.9) * 0.4;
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
      {/* visible cone of light — sheer, reads as air not geometry */}
      <mesh ref={cone} position={[0, -1.1, 0]}>
        <coneGeometry args={[1.35, 2.1, 24, 1, true]} />
        <meshBasicMaterial color="#ffb46b" transparent opacity={0.07} side={THREE.DoubleSide} depthWrite={false} />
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

// slow dolly drift — a breathing camera, amplitude small enough to feel
// like a held shot rather than motion for its own sake
const CameraRig = () => {
  useFrame(({ camera, clock }) => {
    const t = clock.getElapsedTime();
    camera.position.x = 4.0 + Math.sin(t * 0.11) * 0.3;
    camera.position.y = 1.75 + Math.sin(t * 0.07) * 0.08;
    camera.position.z = 4.3 + Math.cos(t * 0.09) * 0.25;
    camera.lookAt(0.1, 0.72, -0.2);
  });
  return null;
};

const Scene = ({ animate }) => (
  <>
    <color attach="background" args={['#10161d']} />
    <fog attach="fog" args={['#10161d', 8, 15]} />
    <ambientLight intensity={0.3} color="#8fa0b3" />
    {/* cool rim from the rear so the roofline separates from the wall */}
    <directionalLight position={[-5, 4, -4]} intensity={0.55} color="#9fb6cc" />
    <directionalLight position={[5, 6, 6]} intensity={0.18} color="#c7d2dd" />
    <Lamp />
    <NeonSign />
    {/* floor */}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]}>
      <planeGeometry args={[18, 14]} />
      <meshToonMaterial color="#1a212a" gradientMap={ramp3} />
    </mesh>
    {/* painted floor slab under the car */}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0.15, 0.012, 0]}>
      <planeGeometry args={[5.6, 3.6]} />
      <meshToonMaterial color="#263039" gradientMap={ramp3} />
    </mesh>
    {/* warm pool of lamplight on the slab — soft falloff, no hard edge */}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0.4, 0.02, 0.2]}>
      <circleGeometry args={[2.1, 32]} />
      <meshBasicMaterial map={poolTexture} transparent depthWrite={false} />
    </mesh>
    {/* back wall */}
    <mesh position={[0, 2.2, -2.45]}>
      <planeGeometry args={[18, 5]} />
      <meshToonMaterial color="#1c232d" gradientMap={ramp3} />
    </mesh>
    <Car />
    <Props />
    <ContactShadows position={[0.15, 0.02, 0]} opacity={0.62} scale={7} blur={2.2} far={2.4} color="#05080b" />
    {animate && <CameraRig />}
  </>
);

const GarageScene = ({ animate = true }) => (
  <Canvas
    dpr={[1, 2]}
    frameloop={animate ? 'always' : 'demand'}
    camera={{ position: [4.0, 1.75, 4.3], fov: 38 }}
    gl={{ antialias: true, powerPreference: 'low-power' }}
    style={{ width: '100%', height: '100%' }}
    onCreated={({ camera }) => camera.lookAt(0.1, 0.72, -0.2)}
  >
    <Scene animate={animate} />
  </Canvas>
);

export default GarageScene;
