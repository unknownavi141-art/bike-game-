/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { motion, AnimatePresence } from 'motion/react';
import { LucideZap, LucideTrophy, LucideAlertCircle } from 'lucide-react';

// --- Constants ---
const ROAD_WIDTH = 12;
const LANE_WIDTH = 4;
const ROAD_LENGTH = 1000;
const SEGMENT_COUNT = 10;
const SEGMENT_LENGTH = ROAD_LENGTH / SEGMENT_COUNT;
const MAX_SPEED = 1.5;
const ACCELERATION = 0.005;
const FRICTION = 0.002;
const LEAN_MAX = Math.PI / 6; // 30 degrees
const STEER_SPEED = 0.05;

// --- Types ---
interface TrafficCar {
  mesh: THREE.Group;
  lane: number;
  z: number;
  speed: number;
}

export default function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [speed, setSpeed] = useState(0);
  const [score, setScore] = useState(0);
  const [heat, setHeat] = useState(0);
  const [gameOver, setGameOver] = useState(false);
  const [highScore, setHighScore] = useState(0);
  const [multiplier, setMultiplier] = useState(1);

  // Game state refs (to avoid re-renders in the loop)
  const state = useRef({
    speed: 0,
    z: 0,
    laneOffset: 0,
    lean: 0,
    keys: { w: false, a: false, s: false, d: false },
    traffic: [] as TrafficCar[],
    lastTrafficSpawn: 0,
    score: 0,
    multiplier: 1,
    heat: 0,
    isGameOver: false,
  });

  useEffect(() => {
    if (!containerRef.current) return;

    // --- Scene Setup ---
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050505);
    scene.fog = new THREE.FogExp2(0x050505, 0.015);

    const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(window.devicePixelRatio);
    containerRef.current.appendChild(renderer.domElement);

    // --- Lights ---
    const ambientLight = new THREE.AmbientLight(0x404040, 0.5);
    scene.add(ambientLight);

    const directionalLight = new THREE.DirectionalLight(0xffffff, 0.8);
    directionalLight.position.set(0, 10, 5);
    scene.add(directionalLight);

    // --- Road ---
    const roadSegments: THREE.Mesh[] = [];
    const roadMaterial = new THREE.MeshStandardMaterial({ 
      color: 0x111111, 
      roughness: 0.8,
      metalness: 0.2
    });
    const roadGeometry = new THREE.PlaneGeometry(ROAD_WIDTH, SEGMENT_LENGTH);

    for (let i = 0; i < SEGMENT_COUNT; i++) {
      const segment = new THREE.Mesh(roadGeometry, roadMaterial);
      segment.rotation.x = -Math.PI / 2;
      segment.position.z = -i * SEGMENT_LENGTH;
      scene.add(segment);
      roadSegments.push(segment);

      // Lane lines
      const lineGeo = new THREE.PlaneGeometry(0.1, SEGMENT_LENGTH);
      const lineMat = new THREE.MeshBasicMaterial({ color: 0x00ffff, transparent: true, opacity: 0.3 });
      
      const leftLine = new THREE.Mesh(lineGeo, lineMat);
      leftLine.rotation.x = -Math.PI / 2;
      leftLine.position.set(-LANE_WIDTH / 2, 0.01, -i * SEGMENT_LENGTH);
      scene.add(leftLine);
      
      const rightLine = new THREE.Mesh(lineGeo, lineMat);
      rightLine.rotation.x = -Math.PI / 2;
      rightLine.position.set(LANE_WIDTH / 2, 0.01, -i * SEGMENT_LENGTH);
      scene.add(rightLine);
    }

    // --- Bike ---
    const bikeGroup = new THREE.Group();
    const bikeBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 0.6, 1.2),
      new THREE.MeshStandardMaterial({ color: 0xff00ff, emissive: 0xff00ff, emissiveIntensity: 0.5 })
    );
    bikeBody.position.y = 0.5;
    bikeGroup.add(bikeBody);

    // Wheels
    const wheelGeo = new THREE.CylinderGeometry(0.3, 0.3, 0.2, 12);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x222222 });
    
    const frontWheel = new THREE.Mesh(wheelGeo, wheelMat);
    frontWheel.rotation.z = Math.PI / 2;
    frontWheel.position.set(0, 0.3, 0.5);
    bikeGroup.add(frontWheel);

    const backWheel = new THREE.Mesh(wheelGeo, wheelMat);
    backWheel.rotation.z = Math.PI / 2;
    backWheel.position.set(0, 0.3, -0.5);
    bikeGroup.add(backWheel);

    // Headlight
    const headlight = new THREE.SpotLight(0x00ffff, 2, 20, Math.PI / 4, 0.5);
    headlight.position.set(0, 0.6, 0.6);
    headlight.target.position.set(0, 0, 10);
    bikeGroup.add(headlight);
    bikeGroup.add(headlight.target);

    scene.add(bikeGroup);

    // --- Traffic Helper ---
    const createTrafficCar = (lane: number, z: number) => {
      const group = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(1.5, 0.8, 2.5),
        new THREE.MeshStandardMaterial({ color: 0x333333 })
      );
      body.position.y = 0.4;
      group.add(body);

      // Tail lights
      const tailLightGeo = new THREE.BoxGeometry(0.4, 0.2, 0.1);
      const tailLightMat = new THREE.MeshBasicMaterial({ color: 0xff0000 });
      const leftTail = new THREE.Mesh(tailLightGeo, tailLightMat);
      leftTail.position.set(-0.5, 0.5, -1.25);
      group.add(leftTail);
      const rightTail = new THREE.Mesh(tailLightGeo, tailLightMat);
      rightTail.position.set(0.5, 0.5, -1.25);
      group.add(rightTail);

      group.position.set(lane * LANE_WIDTH, 0, z);
      scene.add(group);
      return { mesh: group, lane, z, speed: 0.2 + Math.random() * 0.3 };
    };

    // --- Input ---
    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (key === 'w' || key === 'arrowup') state.current.keys.w = true;
      if (key === 'a' || key === 'arrowleft') state.current.keys.a = true;
      if (key === 's' || key === 'arrowdown') state.current.keys.s = true;
      if (key === 'd' || key === 'arrowright') state.current.keys.d = true;
      if (key === ' ' && state.current.isGameOver) resetGame();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (key === 'w' || key === 'arrowup') state.current.keys.w = false;
      if (key === 'a' || key === 'arrowleft') state.current.keys.a = false;
      if (key === 's' || key === 'arrowdown') state.current.keys.s = false;
      if (key === 'd' || key === 'arrowright') state.current.keys.d = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    const resetGame = () => {
      state.current.isGameOver = false;
      state.current.speed = 0;
      state.current.score = 0;
      state.current.heat = 0;
      state.current.laneOffset = 0;
      state.current.z = 0;
      state.current.traffic.forEach(t => scene.remove(t.mesh));
      state.current.traffic = [];
      setGameOver(false);
      setScore(0);
      setSpeed(0);
      setHeat(0);
    };

    // --- Game Loop ---
    let frameId: number;
    const update = () => {
      if (state.current.isGameOver) {
        renderer.render(scene, camera);
        frameId = requestAnimationFrame(update);
        return;
      }

      const { keys } = state.current;

      // Physics: Acceleration
      if (keys.w) {
        state.current.speed += ACCELERATION;
      } else if (keys.s) {
        state.current.speed -= ACCELERATION * 2;
      } else {
        state.current.speed -= FRICTION;
      }
      state.current.speed = Math.max(0, Math.min(state.current.speed, MAX_SPEED));

      // Physics: Steering & Leaning
      let targetLean = 0;
      if (keys.a) {
        state.current.laneOffset -= STEER_SPEED * (state.current.speed / MAX_SPEED + 0.5);
        targetLean = LEAN_MAX;
      } else if (keys.d) {
        state.current.laneOffset += STEER_SPEED * (state.current.speed / MAX_SPEED + 0.5);
        targetLean = -LEAN_MAX;
      }
      state.current.laneOffset = Math.max(-ROAD_WIDTH/2 + 0.5, Math.min(state.current.laneOffset, ROAD_WIDTH/2 - 0.5));
      state.current.lean = THREE.MathUtils.lerp(state.current.lean, targetLean, 0.1);

      // Update Bike Position & Rotation
      bikeGroup.position.x = state.current.laneOffset;
      bikeGroup.rotation.z = state.current.lean;
      
      // Wheelie effect
      if (keys.w && state.current.speed > MAX_SPEED * 0.7) {
        bikeGroup.rotation.x = THREE.MathUtils.lerp(bikeGroup.rotation.x, -0.2, 0.1);
      } else {
        bikeGroup.rotation.x = THREE.MathUtils.lerp(bikeGroup.rotation.x, 0, 0.1);
      }

      // Move World
      state.current.z += state.current.speed;
      
      // Recycle Road
      roadSegments.forEach((segment, i) => {
        const relativeZ = (segment.position.z + state.current.z);
        if (relativeZ > SEGMENT_LENGTH) {
          segment.position.z -= SEGMENT_COUNT * SEGMENT_LENGTH;
        }
      });

      // Traffic Management
      if (Date.now() - state.current.lastTrafficSpawn > 2000 / (state.current.speed + 0.5)) {
        const lane = Math.floor(Math.random() * 3) - 1;
        state.current.traffic.push(createTrafficCar(lane, -state.current.z - 100));
        state.current.lastTrafficSpawn = Date.now();
      }

      state.current.traffic.forEach((car, index) => {
        car.z += car.speed;
        car.mesh.position.z = car.z + state.current.z;

        // Collision Detection
        const bikeBox = new THREE.Box3().setFromObject(bikeGroup);
        const carBox = new THREE.Box3().setFromObject(car.mesh);
        
        if (bikeBox.intersectsBox(carBox)) {
          state.current.isGameOver = true;
          setGameOver(true);
        }

        // Near Miss Scoring
        const dist = bikeGroup.position.distanceTo(car.mesh.position);
        if (dist < 2.5 && !state.current.isGameOver) {
          state.current.score += 10 * state.current.multiplier;
          state.current.heat = Math.min(100, state.current.heat + 0.5);
        }

        // Remove old traffic
        if (car.mesh.position.z > 20) {
          scene.remove(car.mesh);
          state.current.traffic.splice(index, 1);
        }
      });

      // Scoring & UI Updates
      state.current.score += Math.floor(state.current.speed * 10);
      setScore(state.current.score);
      setSpeed(Math.floor(state.current.speed * 150));
      setHeat(state.current.heat);

      // Camera Follow
      const cameraTargetPos = new THREE.Vector3(
        state.current.laneOffset * 0.5,
        2.5 + (state.current.speed * 0.5),
        5 + (state.current.speed * 2)
      );
      camera.position.lerp(cameraTargetPos, 0.1);
      camera.lookAt(new THREE.Vector3(state.current.laneOffset, 1, -10));
      camera.fov = 75 + (state.current.speed * 20);
      camera.updateProjectionMatrix();

      renderer.render(scene, camera);
      frameId = requestAnimationFrame(update);
    };
    update();

    // Resize Handler
    const handleResize = () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', handleResize);
      cancelAnimationFrame(frameId);
      if (containerRef.current) {
        containerRef.current.removeChild(renderer.domElement);
      }
    };
  }, []);

  useEffect(() => {
    if (score > highScore) setHighScore(score);
  }, [score, highScore]);

  return (
    <div className="relative w-full h-screen bg-black overflow-hidden font-mono text-white">
      {/* 3D Canvas Container */}
      <div ref={containerRef} className="absolute inset-0" />

      {/* HUD Overlay */}
      <div className="absolute inset-0 pointer-events-none flex flex-col justify-between p-8">
        {/* Top Bar */}
        <div className="flex justify-between items-start">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-cyan-400">
              <LucideTrophy size={20} />
              <span className="text-sm uppercase tracking-widest opacity-70">Score</span>
            </div>
            <div className="text-4xl font-bold tracking-tighter italic">
              {score.toLocaleString()}
            </div>
          </div>
          
          <div className="text-right space-y-1">
            <div className="text-sm uppercase tracking-widest opacity-50">High Score</div>
            <div className="text-xl font-semibold text-pink-500">
              {highScore.toLocaleString()}
            </div>
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="flex justify-between items-end">
          {/* Heat Meter */}
          <div className="w-64 space-y-2">
            <div className="flex justify-between items-end">
              <div className="flex items-center gap-2 text-orange-500">
                <LucideZap size={18} />
                <span className="text-xs uppercase tracking-widest font-bold">Heat Level</span>
              </div>
              <span className="text-xs">{Math.floor(heat)}%</span>
            </div>
            <div className="h-2 bg-gray-900 rounded-full overflow-hidden border border-white/10">
              <motion.div 
                className="h-full bg-gradient-to-r from-orange-500 to-red-500"
                initial={{ width: 0 }}
                animate={{ width: `${heat}%` }}
              />
            </div>
          </div>

          {/* Speedometer */}
          <div className="text-right">
            <div className="text-6xl font-black italic tracking-tighter flex items-baseline gap-2">
              <span>{speed}</span>
              <span className="text-xl not-italic font-normal opacity-50">KM/H</span>
            </div>
            <div className="text-xs uppercase tracking-[0.3em] text-cyan-400 font-bold mt-1">
              Velocity
            </div>
          </div>
        </div>
      </div>

      {/* Speed Lines Effect */}
      {speed > 100 && (
        <div className="absolute inset-0 pointer-events-none overflow-hidden">
          {[...Array(20)].map((_, i) => (
            <motion.div
              key={i}
              className="absolute h-px bg-white/20"
              style={{
                width: Math.random() * 200 + 100,
                left: Math.random() * 100 + '%',
                top: Math.random() * 100 + '%',
                transform: 'rotate(-5deg)'
              }}
              animate={{
                x: [-1000, 2000],
                opacity: [0, 1, 0]
              }}
              transition={{
                duration: 0.5 / (speed / 100),
                repeat: Infinity,
                delay: Math.random() * 2
              }}
            />
          ))}
        </div>
      )}

      {/* Game Over Screen */}
      <AnimatePresence>
        {gameOver && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 z-50"
          >
            <motion.div 
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              className="max-w-md w-full bg-gray-900 border-2 border-pink-500 p-8 rounded-2xl shadow-[0_0_50px_rgba(236,72,153,0.3)] text-center"
            >
              <LucideAlertCircle className="mx-auto text-pink-500 mb-4" size={64} />
              <h2 className="text-4xl font-black italic uppercase tracking-tighter mb-2">Wasted</h2>
              <p className="text-gray-400 mb-8">You pushed it too far. The city claimed another rider.</p>
              
              <div className="grid grid-cols-2 gap-4 mb-8">
                <div className="bg-black/50 p-4 rounded-xl border border-white/5">
                  <div className="text-xs uppercase opacity-50 mb-1">Final Score</div>
                  <div className="text-2xl font-bold text-cyan-400">{score.toLocaleString()}</div>
                </div>
                <div className="bg-black/50 p-4 rounded-xl border border-white/5">
                  <div className="text-xs uppercase opacity-50 mb-1">Max Speed</div>
                  <div className="text-2xl font-bold text-orange-400">{speed} KM/H</div>
                </div>
              </div>

              <button 
                onClick={() => window.location.reload()}
                className="w-full py-4 bg-pink-500 hover:bg-pink-400 text-white font-bold rounded-xl transition-colors uppercase tracking-widest"
              >
                Respawn (Space)
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Start Instructions */}
      {!gameOver && speed === 0 && (
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="absolute inset-0 flex items-center justify-center pointer-events-none"
        >
          <div className="text-center space-y-4">
            <div className="text-xs uppercase tracking-[0.5em] opacity-50">Controls</div>
            <div className="flex gap-4 justify-center">
              <div className="px-3 py-2 border border-white/20 rounded bg-white/5">W</div>
              <div className="px-3 py-2 border border-white/20 rounded bg-white/5">A</div>
              <div className="px-3 py-2 border border-white/20 rounded bg-white/5">S</div>
              <div className="px-3 py-2 border border-white/20 rounded bg-white/5">D</div>
            </div>
            <div className="text-sm text-cyan-400 animate-pulse">Hold W to Accelerate</div>
          </div>
        </motion.div>
      )}
    </div>
  );
}
