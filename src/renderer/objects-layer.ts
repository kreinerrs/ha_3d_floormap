import * as THREE from 'three';
import {
  deriveObjectState, deriveRemaining, displayLook, formatRemaining, resolveDisplay,
  deriveObjectDoorState, type DisplayDefaults, type ObjectDisplay, type ObjectIndicator, type ObjectState, type ObjectDoorState, type ResolvedObject, type FloorplanObject,
} from '../core/objects';
import type { StateProvider } from '../core/types';
import { buildPrimitive } from './object-primitives';
import { animateDoorAngle } from '../core/door-motion';

const BODY_COLORS = { appliance: 0xd8dde2, furniture: 0xb08d6a } as const;
const ACTIVE_COLOR = new THREE.Color(0x2e9bff);
const DONE_COLOR = new THREE.Color(0x35c46a);
const UNAVAILABLE_COLOR = new THREE.Color(0x777777);
const READY_STORAGE_PREFIX = 'three-floorplan-card:ready:';

interface ObjectVisual {
  source: FloorplanObject;
  resolved: ResolvedObject;
  group: THREE.Group;
  body: THREE.Object3D;
  material: THREE.MeshStandardMaterial;
  accent: THREE.MeshStandardMaterial;
  spinner?: THREE.Object3D;
  baseColor: THREE.Color;
  indicator: ObjectIndicator;
  statusEntity?: string;
  doorEntity?: string;
  door?: {
    pivot: THREE.Group;
    axis: 'x' | 'y';
    openAngle: number;
    current: number;
    from: number;
    target: number;
    startedAt: number;
  };
  readyBadge?: THREE.Group;
  ready: boolean;
  readyAcknowledged: boolean;
  readyInitialized: boolean;
  label?: { sprite: THREE.Sprite; canvas: HTMLCanvasElement; context: CanvasRenderingContext2D; texture: THREE.CanvasTexture; last: string };
  ring?: THREE.Mesh;
  state: ObjectState;
  display: ObjectDisplay;
}

/**
 * Draws floorplan objects as boxes and keeps their look in step with Home Assistant states.
 * The renderer owns placement in the scene; this class owns materials, indicators and display modes.
 */
export class ObjectsLayer {
  private readonly visuals = new Map<string, ObjectVisual>();
  private defaults: DisplayDefaults = {};
  private runtime = new Map<string, ObjectDisplay>();
  private lastRefresh = 0;
  private states?: Pick<StateProvider, 'getEntity'>;

  setDefaults(defaults: DisplayDefaults): void {
    this.defaults = defaults;
    this.visuals.forEach(visual => { visual.display = this.displayOf(visual); });
    if (this.states) this.refresh(this.states, Date.now());
  }

  /** Temporary override for one category ('appliance' / 'furniture') or undefined to clear it. */
  setCategoryOverride(category: 'appliance' | 'furniture', display?: ObjectDisplay): void {
    if (display) this.runtime.set(category, display);
    else this.runtime.delete(category);
    this.visuals.forEach(visual => { visual.display = this.displayOf(visual); });
    if (this.states) this.refresh(this.states, Date.now());
  }

  private displayOf(visual: ObjectVisual): ObjectDisplay {
    return resolveDisplay(visual.resolved, this.defaults, this.runtime.get(visual.resolved.category));
  }

  /**
   * Creates the group for one object, centred on its footprint with the front facing the given direction.
   * @param source The object as written in the file.
   * @param resolved The object with sizes and defaults applied.
   * @param statusEntity The Home Assistant entity that tells its status, if any.
   * @param origin World position of the footprint centre at floor level (y = top of the floor).
   * @returns The group to add to the scene.
   */
  create(source: FloorplanObject, resolved: ResolvedObject, statusEntity: string | undefined, origin: THREE.Vector3): THREE.Group {
    const group = new THREE.Group();
    group.position.copy(origin);
    group.rotation.y = -THREE.MathUtils.degToRad(source.facingDegrees ?? 0);
    const baseColor = new THREE.Color(resolved.visual.color ?? BODY_COLORS[resolved.category]);
    const material = new THREE.MeshStandardMaterial({ color: baseColor.clone(), roughness: 0.7 });
    const accent = new THREE.MeshStandardMaterial({ color: baseColor.clone().multiplyScalar(0.55), roughness: 0.8 });
    const doorEntity = source.status?.door?.entity;
    const kind = resolved.visual.kind ?? 'primitive';
    const primitive = kind === 'box' ? undefined
      : buildPrimitive(
        resolved.type,
        { width: resolved.width, depth: resolved.depth, height: resolved.height },
        material,
        accent,
        { removableDoor: !!doorEntity },
      );
    let body: THREE.Object3D;
    if (primitive) {
      body = primitive.group;
    } else {
      const box = new THREE.Group();
      const block = new THREE.Mesh(new THREE.BoxGeometry(resolved.width, resolved.height, resolved.depth), material);
      block.position.y = resolved.height / 2;
      block.castShadow = true;
      block.receiveShadow = true;
      // A darker strip on the front face shows which way the object faces.
      const strip = new THREE.Mesh(new THREE.BoxGeometry(resolved.width * 0.9, Math.min(0.05, resolved.height * 0.2), 0.01), accent);
      strip.position.set(0, resolved.height * 0.9, -resolved.depth / 2 - 0.004);
      box.add(block, strip);
      body = box;
    }
    body.position.y = resolved.elevation;
    group.add(body);
    if (statusEntity || source.controls?.programEntity || source.controls?.actions?.length) {
      group.userData.interactionTarget = `object:${source.id}`;
    }
    const indicator = resolved.indicator ?? (source.status?.remaining ? 'bar' : 'tint');
    const door = doorEntity ? this.createDoor(source, resolved, group, baseColor) : undefined;
    const confirmFinished = source.status?.confirmFinished ?? !!source.status?.remaining;
    const visual: ObjectVisual = {
      source, resolved, group, body, material, accent, spinner: primitive?.spinner, baseColor, indicator, statusEntity, doorEntity, door,
      readyBadge: statusEntity && confirmFinished ? this.createReadyBadge(source, resolved, group) : undefined,
      ready: false, readyAcknowledged: false, readyInitialized: false, state: 'inactive', display: 'shown',
    };
    if (indicator === 'bar' || indicator === 'label') this.addLabel(visual);
    if (indicator === 'ring') {
      const radius = Math.max(resolved.width, resolved.depth) / 2 + 0.12;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(radius, radius + 0.06, 40),
        new THREE.MeshBasicMaterial({ color: ACTIVE_COLOR, transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.012;
      ring.visible = false;
      group.add(ring);
      visual.ring = ring;
    }
    visual.display = this.displayOf(visual);
    this.visuals.set(source.id, visual);
    return group;
  }

  private createReadyBadge(source: FloorplanObject, resolved: ResolvedObject, group: THREE.Group): THREE.Group {
    const badge = new THREE.Group();
    badge.position.set(0, resolved.elevation + resolved.height + 0.18, 0);
    badge.userData.interactionTarget = `object-ready:${source.id}`;
    const plateMaterial = new THREE.MeshStandardMaterial({
      color: 0x16844c,
      emissive: 0x0b522e,
      emissiveIntensity: 0.7,
      side: THREE.DoubleSide,
    });
    const checkMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.025), plateMaterial);
    badge.add(plate);
    const check = new THREE.Shape();
    check.moveTo(-0.075, 0.002);
    check.lineTo(-0.05, 0.027);
    check.lineTo(-0.015, -0.008);
    check.lineTo(0.055, 0.055);
    check.lineTo(0.08, 0.03);
    check.lineTo(-0.015, -0.058);
    check.closePath();
    const mark = new THREE.Mesh(new THREE.ShapeGeometry(check), checkMaterial);
    mark.position.z = 0.014;
    const reverseMark = mark.clone();
    reverseMark.position.z = -0.014;
    badge.add(mark, reverseMark);
    badge.visible = false;
    group.add(badge);
    return badge;
  }

  private storedReadiness(entityId: string): 'ready' | 'acknowledged' | undefined {
    try {
      const state = globalThis.localStorage?.getItem(`${READY_STORAGE_PREFIX}${encodeURIComponent(entityId)}`);
      return state === 'ready' || state === 'acknowledged' ? state : undefined;
    } catch (error) {
      console.warn(`three-floorplan-card: unable to restore ready state for ${entityId}: ${String(error)}`);
      return undefined;
    }
  }

  private persistReadiness(entityId: string, state: 'ready' | 'acknowledged' | undefined): void {
    try {
      const key = `${READY_STORAGE_PREFIX}${encodeURIComponent(entityId)}`;
      if (state) globalThis.localStorage?.setItem(key, state);
      else globalThis.localStorage?.removeItem(key);
    } catch (error) {
      console.warn(`three-floorplan-card: unable to save ready state for ${entityId}: ${String(error)}`);
    }
  }

  private setReady(visual: ObjectVisual, ready: boolean, acknowledged = false): void {
    if (visual.ready === ready && visual.readyAcknowledged === acknowledged) return;
    visual.ready = ready;
    visual.readyAcknowledged = acknowledged;
    if (visual.readyBadge) visual.readyBadge.visible = ready;
    if (visual.statusEntity) this.persistReadiness(
      visual.statusEntity,
      ready ? 'ready' : acknowledged ? 'acknowledged' : undefined,
    );
  }

  /** Acknowledges a finished object from its ready badge. */
  acknowledgeObject(objectId: string): boolean {
    const visual = this.visuals.get(objectId);
    if (!visual?.ready) return false;
    this.setReady(visual, false, true);
    return true;
  }

  private createDoor(
    source: FloorplanObject,
    resolved: ResolvedObject,
    group: THREE.Group,
    baseColor: THREE.Color,
  ): NonNullable<ObjectVisual['door']> {
    const dishwasher = resolved.type === 'dishwasher';
    const panelWidth = resolved.width * 0.94;
    const panelHeight = resolved.height * (dishwasher ? 0.86 : 0.84);
    const thickness = Math.max(0.025, Math.min(resolved.width, resolved.height) * 0.045);
    const pivot = new THREE.Group();
    const axis = dishwasher ? 'x' : 'y';
    const openAngle = THREE.MathUtils.degToRad(dishwasher ? -20 : 62);
    const panelMaterial = new THREE.MeshStandardMaterial({
      color: baseColor.clone().multiplyScalar(0.86),
      roughness: 0.65,
      metalness: 0.05,
    });
    const detailMaterial = new THREE.MeshStandardMaterial({
      color: baseColor.clone().multiplyScalar(0.58),
      roughness: 0.5,
      metalness: 0.15,
    });
    const panel = new THREE.Mesh(new THREE.BoxGeometry(panelWidth, panelHeight, thickness), panelMaterial);
    panel.castShadow = true;
    panel.receiveShadow = true;
    pivot.userData.interactionTarget = `object-door:${source.id}`;
    pivot.add(panel);

    if (dishwasher) {
      pivot.position.set(0, resolved.elevation + 0.015, -resolved.depth / 2 - thickness / 2 - 0.008);
      panel.position.y = panelHeight / 2;
      const handle = new THREE.Mesh(
        new THREE.BoxGeometry(panelWidth * 0.24, 0.022, 0.018),
        detailMaterial,
      );
      handle.position.set(0, panelHeight * 0.88, -thickness / 2 - 0.01);
      pivot.add(handle);
    } else {
      pivot.position.set(-panelWidth / 2, resolved.elevation + resolved.height * 0.08, -resolved.depth / 2 - thickness / 2 - 0.008);
      panel.position.set(panelWidth / 2, panelHeight / 2, 0);
      const handle = new THREE.Mesh(
        new THREE.BoxGeometry(0.022, panelHeight * 0.18, 0.018),
        detailMaterial,
      );
      handle.position.set(panelWidth * 0.82, panelHeight * 0.52, -thickness / 2 - 0.01);
      pivot.add(handle);
      if (resolved.type === 'washing-machine' || resolved.type === 'dryer') {
        const radius = Math.min(panelWidth, panelHeight) * 0.28;
        const windowMaterial = new THREE.MeshStandardMaterial({ color: 0x253744, roughness: 0.25, metalness: 0.2 });
        const window = new THREE.Mesh(
          new THREE.CircleGeometry(radius, 24),
          windowMaterial,
        );
        window.position.set(panelWidth / 2, panelHeight * 0.46, -thickness / 2 - 0.006);
        pivot.add(window);
        const frame = new THREE.Mesh(
          new THREE.TorusGeometry(radius, 0.018, 6, 24),
          detailMaterial,
        );
        frame.position.copy(window.position);
        pivot.add(frame);
      }
    }

    group.add(pivot);
    return { pivot, axis, openAngle, current: 0, from: 0, target: 0, startedAt: 0 };
  }

  private addLabel(visual: ObjectVisual): void {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const context = canvas.getContext('2d');
    if (!context) return;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
    sprite.scale.set(0.9, 0.225, 1);
    sprite.position.y = visual.resolved.elevation + visual.resolved.height + 0.2;
    sprite.visible = false;
    visual.group.add(sprite);
    visual.label = { sprite, canvas, context, texture, last: '' };
  }

  /** Home Assistant entity of an object, used for the more-info dialog. */
  entityOf(objectId: string): string | undefined {
    return this.visuals.get(objectId)?.statusEntity;
  }

  doorEntityOf(objectId: string): string | undefined {
    return this.visuals.get(objectId)?.doorEntity;
  }

  get count(): number {
    return this.visuals.size;
  }

  clear(): void {
    this.visuals.forEach(visual => {
      visual.group.traverse(object => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Sprite) {
          (object as THREE.Mesh).geometry?.dispose();
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach(material => { (material as THREE.SpriteMaterial).map?.dispose(); material.dispose(); });
        }
      });
      visual.accent.dispose();
      visual.group.removeFromParent();
    });
    this.visuals.clear();
  }

  /**
   * Re-reads every object's state and updates body, indicator and label.
   * @param states Entity state provider.
   * @param nowMs Current time in milliseconds.
   */
  refresh(states: Pick<StateProvider, 'getEntity'>, nowMs: number): void {
    this.states = states;
    this.lastRefresh = nowMs;
    for (const visual of this.visuals.values()) {
      const status = visual.source.status;
      const entity = visual.statusEntity ? states.getEntity(visual.statusEntity) : undefined;
      const previousState = visual.state;
      const explicitlyFinished = !!entity && status?.finishedWhen?.includes(entity.state) === true;
      const nextState = explicitlyFinished
        ? 'inactive'
        : visual.statusEntity ? deriveObjectState(entity, status?.activeWhen) : 'inactive';
      if (visual.readyBadge && visual.statusEntity) {
        if (!visual.readyInitialized) {
          const stored = this.storedReadiness(visual.statusEntity);
          visual.ready = nextState !== 'active' && stored === 'ready';
          visual.readyAcknowledged = nextState !== 'active' && stored === 'acknowledged';
          visual.readyBadge.visible = visual.ready;
          visual.readyInitialized = true;
          if (nextState === 'active') this.persistReadiness(visual.statusEntity, undefined);
        }
        if (nextState === 'active') {
          this.setReady(visual, false);
        } else if (explicitlyFinished) {
          if (!visual.readyAcknowledged) this.setReady(visual, true);
        } else if (previousState === 'active' && nextState === 'inactive') {
          this.setReady(visual, true);
        }
      }
      visual.state = nextState;
      if (visual.door && visual.doorEntity) {
        const doorState = deriveObjectDoorState(
          states.getEntity(visual.doorEntity),
          status?.door?.openWhen,
        );
        this.applyDoorState(visual.door, doorState, nowMs);
        if (visual.ready && doorState === 'open') this.setReady(visual, false, true);
      }
      const look = displayLook(visual.display, visual.state);
      const remaining = visual.state === 'active' ? deriveRemaining(status?.remaining, states, nowMs) : {};
      this.applyLook(visual, look, remaining.progress);
      this.applyLabel(visual, remaining, entity?.state);
    }
  }

  private applyDoorState(
    door: NonNullable<ObjectVisual['door']>,
    state: ObjectDoorState,
    nowMs: number,
  ): void {
    if (state === 'unavailable') return;
    const target = state === 'open' ? door.openAngle : 0;
    if (target === door.target) return;
    door.from = door.current;
    door.target = target;
    door.startedAt = nowMs;
  }

  /** Re-reads states about once a second so countdowns tick. */
  tick(nowMs: number): void {
    if (this.states && nowMs - this.lastRefresh >= 1000) this.refresh(this.states, nowMs);
    for (const visual of this.visuals.values()) {
      if (visual.door && visual.door.current !== visual.door.target) {
        visual.door.current = animateDoorAngle(
          visual.door.from,
          visual.door.target,
          visual.door.startedAt,
          nowMs,
        );
        visual.door.pivot.rotation[visual.door.axis] = visual.door.current;
      }
      if (visual.spinner && visual.state === 'active') visual.spinner.rotation.y = nowMs / 1000 * 4;
      if (visual.indicator === 'pulse' && visual.state === 'active') {
        visual.material.emissiveIntensity = 0.35 + 0.35 * Math.sin(nowMs / 1000 * Math.PI * 2);
      }
    }
  }

  private applyLook(visual: ObjectVisual, look: { visible: boolean; opacity: number }, progress?: number): void {
    visual.group.visible = true;
    visual.body.visible = look.visible;
    const material = visual.material;
    for (const item of [material, visual.accent]) {
      item.transparent = look.opacity < 1;
      item.opacity = look.opacity;
      item.depthWrite = look.opacity >= 1;
    }
    visual.body.traverse(part => { if (part instanceof THREE.Mesh) part.castShadow = look.opacity >= 1; });
    material.color.copy(visual.state === 'unavailable' ? UNAVAILABLE_COLOR : visual.baseColor);
    visual.accent.color.copy(material.color).multiplyScalar(0.55);
    material.emissive.set(0x000000);
    material.emissiveIntensity = 1;
    if (visual.state === 'active' && (visual.indicator === 'tint' || visual.indicator === 'pulse')) {
      const colour = progress === undefined ? ACTIVE_COLOR : ACTIVE_COLOR.clone().lerp(DONE_COLOR, progress);
      material.emissive.copy(colour);
      material.emissiveIntensity = visual.indicator === 'pulse' ? 0.5 : 0.45;
    }
    if (visual.ring) {
      visual.ring.visible = visual.state === 'active';
      const colour = progress === undefined ? ACTIVE_COLOR : ACTIVE_COLOR.clone().lerp(DONE_COLOR, progress);
      (visual.ring.material as THREE.MeshBasicMaterial).color.copy(colour);
    }
  }

  private applyLabel(visual: ObjectVisual, remaining: { seconds?: number; progress?: number }, state?: string): void {
    const label = visual.label;
    if (!label) return;
    const show = visual.state === 'active';
    label.sprite.visible = show;
    if (!show) return;
    const text = remaining.seconds !== undefined ? formatRemaining(remaining.seconds)
      : remaining.progress !== undefined ? `${Math.round(remaining.progress * 100)} %`
        : state ?? '';
    const progress = visual.indicator === 'bar' ? remaining.progress ?? -1 : -2;
    const key = `${text}|${progress.toFixed(3)}`;
    if (key === label.last) return;
    label.last = key;
    const { context, canvas, texture } = label;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = 'rgba(15, 23, 32, 0.78)';
    context.beginPath();
    context.roundRect(2, 2, canvas.width - 4, canvas.height - 4, 14);
    context.fill();
    if (progress >= 0) {
      context.fillStyle = 'rgba(255, 255, 255, 0.18)';
      context.fillRect(14, 44, canvas.width - 28, 10);
      context.fillStyle = `#${ACTIVE_COLOR.clone().lerp(DONE_COLOR, progress).getHexString()}`;
      context.fillRect(14, 44, (canvas.width - 28) * progress, 10);
    }
    context.fillStyle = '#ffffff';
    context.font = '600 26px system-ui, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(text, canvas.width / 2, progress >= 0 || progress === -1 ? 24 : 32);
    texture.needsUpdate = true;
  }
}
