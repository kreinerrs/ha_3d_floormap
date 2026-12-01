import type { EntityPlacement, Binding } from '../core/types';
import type { FloorplanObject } from '../core/objects';
import { diagnoseFloorplan, type FloorplanDiagnostic } from './floorplan-diagnostics';
import { mergeCardPlacementBindings, updateObjectActions, updateObjectBinding, updatePlacementBinding, type CardObjectBindingConfig, type GlobalBindingsFile, type ThreeFloorplanCardConfig } from './card-config';
import type { HomeAssistant } from '../adapters/home-assistant-adapter';

type EntityPicker = HTMLElement & {
  hass?: HomeAssistant;
  value?: string;
  label?: string;
  includeDomains?: string[];
};

const domainsByPlacement: Record<EntityPlacement['type'], string[]> = {
  light: ['light', 'switch'],
  'water-leak': ['binary_sensor'],
  'door-contact': ['binary_sensor'],
  'window-contact': ['binary_sensor'],
  lock: ['lock'],
  cover: ['cover'],
  'environment-sensor': ['sensor'],
  'motion-sensor': ['binary_sensor'],
  'presence-sensor': ['binary_sensor'],
};

const placementGroups: Array<{ type: EntityPlacement['type']; label: string }> = [
  { type: 'light', label: 'Lights' },
  { type: 'water-leak', label: 'Water-leak sensors' },
  { type: 'door-contact', label: 'Door and window contacts' },
  { type: 'window-contact', label: 'Window contacts' },
  { type: 'lock', label: 'Door locks' },
  { type: 'cover', label: 'Covers' },
  { type: 'environment-sensor', label: 'Environmental sensors' },
  { type: 'motion-sensor', label: 'Motion sensors' },
  { type: 'presence-sensor', label: 'Presence sensors' },
];

function placementKind(placement: EntityPlacement): Binding['kind'] {
  switch (placement.type) {
    case 'window-contact':
      return 'door-contact';
    case 'light':
    case 'water-leak':
    case 'door-contact':
    case 'cover':
    case 'lock':
    case 'environment-sensor':
    case 'motion-sensor':
    case 'presence-sensor':
      return placement.type;
  }
}

export class ThreeFloorplanCardEditor extends HTMLElement {
  private _hass?: HomeAssistant;
  private config?: ThreeFloorplanCardConfig;
  private configuredSource?: string;
  private loadedSource?: string;
  private loadedFloorplanValue?: unknown;
  private diagnosticsLoadError?: string;
  private loadedPlacements?: EntityPlacement[];
  private loadedObjects?: FloorplanObject[];
  private availableFloors: Array<{ id: string; name: string }> = [];
  private availableRooms: Array<{ id: string; name: string; floor?: string }> = [];
  private loadGeneration = 0;
  private readonly expandedGroups = new Set<EntityPlacement['type']>();
  private readonly root: ShadowRoot;
  private sharedBindingsRevision?: number;
  private sharedBindingsData?: GlobalBindingsFile;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });
  }

  set hass(hass: HomeAssistant) {
    this._hass = hass;
    this.root.querySelectorAll<EntityPicker>('ha-entity-picker')
      .forEach(picker => { picker.hass = hass; });
  }

  get hass(): HomeAssistant | undefined {
    return this._hass;
  }

  setConfig(config: ThreeFloorplanCardConfig): void {
    this.config = {
      ...config,
      bindings: { ...config.bindings },
      object_bindings: { ...config.object_bindings },
    };
    const source = typeof config.floorplan === 'string' ? config.floorplan : config.floorplan.source;
    this.render();
    if (source !== this.configuredSource) {
      this.configuredSource = source;
      this.loadedSource = undefined;
      this.loadedFloorplanValue = undefined;
      this.diagnosticsLoadError = undefined;
      this.loadedPlacements = undefined;
      this.loadedObjects = undefined;
      this.availableFloors = [];
      this.availableRooms = [];
      this.loadGeneration += 1;
      this.populateOptionControls();
      void this.loadPlacements(source);
    } else if (this.loadedSource === this.configuredSource && this.loadedPlacements) {
      this.renderPlacements(this.loadedPlacements, this.loadedObjects ?? []);
    } else if (this.diagnosticsLoadError) {
      this.renderDiagnostics();
    }
  }

  private render(): void {
    this.root.innerHTML = `
      <style>
        :host { display: block; color: var(--primary-text-color); }
        .field { display: grid; gap: 8px; margin: 12px 0 20px; }
        input, select { box-sizing: border-box; width: 100%; min-height: 40px; padding: 8px 12px;
          border: 1px solid var(--divider-color); border-radius: 4px;
          background: var(--input-fill-color, var(--card-background-color)); color: inherit; }
        select[multiple] { min-height: 96px; padding: 6px; }
        input[type="checkbox"] { width: 20px; min-height: 20px; }
        .placement { display: grid; grid-template-columns: minmax(140px, 1fr) minmax(220px, 2fr);
          align-items: center; gap: 16px; padding: 10px 0; border-top: 1px solid var(--divider-color); }
        .object-fields { display: grid; gap: 8px; }
        .object-actions { display: grid; gap: 8px; padding-top: 8px; border-top: 1px solid var(--divider-color); }
        .action-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
        .action-row ha-entity-picker { grid-column: 1 / -1; }
        .action-add, .action-remove { min-height: 36px; padding: 6px 10px; cursor: pointer; }
        details { margin: 8px 0; border: 1px solid var(--divider-color); border-radius: 6px; }
        summary { padding: 12px; cursor: pointer; font-weight: 500; }
        .group-content { padding: 0 12px 8px; }
        .name { font-weight: 500; }
        .detail, .hint { color: var(--secondary-text-color); font-size: 0.9em; }
        .message { margin: 12px 0; color: var(--secondary-text-color); }
        .error { color: var(--error-color, #b3261e); }
        textarea { box-sizing: border-box; width: 100%; min-height: 240px; padding: 10px;
          border: 1px solid var(--divider-color); border-radius: 4px;
          background: var(--input-fill-color, var(--card-background-color)); color: inherit;
          font: 13px/1.5 monospace; }
        .shared-actions { display: flex; flex-wrap: wrap; gap: 8px; }
        .shared-actions button { min-height: 36px; padding: 6px 12px; cursor: pointer; }
        .shared-placement-editor { margin: 16px 0; }
        .shared-placement-editor h4 { margin: 0 0 8px; }
        .shared-placement-list details { margin: 8px 0; border: 1px solid var(--divider-color); border-radius: 6px; }
        .shared-placement-list .group-content { padding: 0 12px 8px; }
        .shared-import { min-height: 36px; padding: 6px 12px; cursor: pointer; }
        .diagnostics { margin: 12px 0 20px; }
        .diagnostics-summary { color: var(--secondary-text-color); font-weight: 400; }
        .diagnostic-list { display: grid; gap: 6px; padding: 0 12px 12px; }
        .diagnostic { margin: 0; }
        .diagnostic[data-severity="error"] { color: var(--error-color, #b3261e); }
        .diagnostic[data-severity="warning"] { color: var(--warning-color, #8a5700); }
        .diagnostic[data-severity="info"] { color: var(--secondary-text-color); }
        @media (max-width: 520px) { .placement { grid-template-columns: 1fr; gap: 4px; } }
      </style>
      <label class="field">
        <span>Visualization style</span>
        <select class="style">
          <option value="standard">Standard</option>
          <option value="comic">Comic</option>
          <option value="futuristic">Futuristic</option>
        </select>
      </label>
      <label class="field">
        <span>Outline thickness (px; comic and futuristic)</span>
        <input class="line-thickness" type="number" min="1" step="0.5">
      </label>
      <label class="field">
        <span>Visible rooms (use Ctrl/Command-click to select multiple rooms)</span>
        <select class="rooms" multiple size="5"></select>
      </label>
      <label class="field">
        <span>Visible floors (use Ctrl/Command-click to select multiple floors)</span>
        <select class="floors" multiple size="4"></select>
      </label>
      <label class="field">
        <span>Expanded floor gap (floorplan units)</span>
        <input class="floor-gap" type="number" min="0" step="0.1">
      </label>
      <label class="field">
        <span>Default view</span>
        <select class="default-view"></select>
      </label>
      <label class="field">
        <span>Initial wall display (the toolbar button cycles through all three modes)</span>
        <select class="wall-display">
          <option value="full">Full walls</option>
          <option value="percentage">Front walls at configured percentage</option>
          <option value="none">No front walls</option>
        </select>
      </label>
      <label class="field">
        <span>Front-wall transparency in cutaway (%)</span>
        <input class="wall-transparency" type="number" min="0" max="100" step="1">
      </label>
      <label class="field">
        <span>Front-wall height in cutaway (% from room floor)</span>
        <input class="wall-height" type="number" min="0" max="100" step="5">
      </label>
      <label class="field">
        <span>Wall thickness (floorplan units; blank uses floorplan value)</span>
        <input class="wall-thickness" type="number" min="0.01" step="0.01">
      </label>
      <label class="field">
        <span>Motion/presence sensor display</span>
        <select class="sensor-display">
          <option value="coverage">Coverage + clickable sensor marker</option>
          <option value="icons">Sensor markers only</option>
        </select>
      </label>
      <label class="field">
        <span>Enable temperature overlay toggle</span>
        <input class="temperature-overlay" type="checkbox">
      </label>
      <label class="field">
        <span>Show appliances</span>
        <input class="appliances-visible" type="checkbox">
      </label>
      <label class="field">
        <span>Enable debug tools</span>
        <input class="debug-enabled" type="checkbox">
      </label>
      <label class="field">
        <span>Floorplan JSON URL</span>
        <input class="source" type="text" placeholder="/local/floorplans/home.json">
      </label>
      <label class="field">
        <span>Use Home Assistant shared bindings storage</span>
        <input class="bindings-store" type="checkbox">
      </label>
      <details class="shared-editor">
        <summary>Edit shared bindings in Home Assistant storage</summary>
        <p class="hint">Requires the companion integration. Changes are shared by cards using this storage; reload those cards to apply updates.</p>
        <div class="shared-actions">
          <button class="shared-load" type="button">Load from Home Assistant</button>
          <button class="shared-save" type="button">Save to Home Assistant</button>
          <button class="shared-export" type="button">Download JSON backup</button>
        </div>
        <p class="shared-message message" role="status">Load shared bindings to edit them here.</p>
        <div class="shared-placement-editor">
          <h4>Placement bindings</h4>
          <p class="hint">Choose entities for this floorplan. Changes update the shared JSON below; save to publish them.</p>
          <button class="shared-import" type="button">Import card-level placement bindings</button>
          <div class="shared-placement-list"></div>
        </div>
        <label class="field">
          <span>Advanced shared JSON</span>
          <textarea class="shared-json" spellcheck="false" aria-label="Shared bindings JSON"></textarea>
        </label>
      </details>
      <p class="hint">Choose a Home Assistant entity for each placement. Assignments use stable placement IDs, so they remain linked when a placement moves.</p>
      <div class="message" role="status">Enter a floorplan URL to load its entity placements.</div>
      <details class="diagnostics" open>
        <summary>Floorplan diagnostics <span class="diagnostics-summary">Waiting for floorplan</span></summary>
        <div class="diagnostic-list" aria-live="polite">
          <p class="hint">Diagnostics run automatically after the floorplan loads.</p>
        </div>
      </details>
      <div class="placements"></div>`;

    const sourceInput = this.root.querySelector<HTMLInputElement>('.source')!;
    const styleSelect = this.root.querySelector<HTMLSelectElement>('.style')!;
    styleSelect.value = this.config?.appearance?.style ?? 'standard';
    styleSelect.addEventListener('change', () => {
      if (!this.config) return;
      const style = styleSelect.value;
      if (style !== 'standard' && style !== 'comic' && style !== 'futuristic') return;
      this.dispatchConfig({
        ...this.config,
        appearance: { ...this.config.appearance, style },
      });
    });
    const lineThicknessInput = this.root.querySelector<HTMLInputElement>('.line-thickness')!;
    lineThicknessInput.value = String(this.config?.appearance?.line_thickness ?? 3);
    lineThicknessInput.addEventListener('change', () => {
      if (!this.config) return;
      const lineThickness = Number(lineThicknessInput.value);
      if (!Number.isFinite(lineThickness) || lineThickness < 1) return;
      this.dispatchConfig({
        ...this.config,
        appearance: { ...this.config.appearance, line_thickness: lineThickness },
      });
    });
    const floorGapInput = this.root.querySelector<HTMLInputElement>('.floor-gap')!;
    floorGapInput.value = String(this.config?.floor_gap ?? 2);
    floorGapInput.addEventListener('change', () => {
      if (!this.config) return;
      const floorGap = Number(floorGapInput.value);
      if (!Number.isFinite(floorGap) || floorGap < 0) return;
      this.dispatchConfig({ ...this.config, floor_gap: floorGap });
    });
    const defaultViewSelect = this.root.querySelector<HTMLSelectElement>('.default-view')!;
    defaultViewSelect.addEventListener('change', () => {
      if (this.config && defaultViewSelect.value) {
        this.dispatchConfig({ ...this.config, default_view: defaultViewSelect.value });
      }
    });
    const wallDisplaySelect = this.root.querySelector<HTMLSelectElement>('.wall-display')!;
    wallDisplaySelect.value = this.config?.appearance?.wall_display ?? 'full';
    wallDisplaySelect.addEventListener('change', () => {
      const wallDisplay = wallDisplaySelect.value;
      if (!this.config || (wallDisplay !== 'full' && wallDisplay !== 'percentage' && wallDisplay !== 'none')) return;
      this.dispatchConfig({
        ...this.config,
        appearance: { ...this.config.appearance, wall_display: wallDisplay },
      });
    });
    const floorsSelect = this.root.querySelector<HTMLSelectElement>('.floors')!;
    floorsSelect.addEventListener('change', () => {
      if (!this.config) return;
      const selected = Array.from(floorsSelect.selectedOptions, option => option.value);
      const switchingToAll = selected.includes('all') && this.config.floors !== 'all';
      const selectedFloors = selected.filter(id => id !== 'all');
      const floors: 'all' | string[] = switchingToAll || !selectedFloors.length
        ? 'all'
        : selectedFloors;
      this.dispatchConfig({ ...this.config, floors });
      this.populateOptionControls();
    });
    const roomsSelect = this.root.querySelector<HTMLSelectElement>('.rooms')!;
    roomsSelect.addEventListener('change', () => {
      if (!this.config) return;
      const selected = Array.from(roomsSelect.selectedOptions, option => option.value);
      const switchingToAll = selected.includes('__all_rooms__') && this.config.rooms !== undefined;
      const selectedRooms = selected.filter(id => id !== '__all_rooms__');
      const next = { ...this.config };
      if (switchingToAll || !selectedRooms.length) delete next.rooms;
      else next.rooms = selectedRooms;
      this.dispatchConfig(next);
      this.populateOptionControls();
    });
    const wallTransparencyInput = this.root.querySelector<HTMLInputElement>('.wall-transparency')!;
    wallTransparencyInput.value = String(this.config?.appearance?.wall_transparency ?? 70);
    wallTransparencyInput.addEventListener('change', () => {
      if (!this.config) return;
      const wallTransparency = Number(wallTransparencyInput.value);
      if (!Number.isFinite(wallTransparency) || wallTransparency < 0 || wallTransparency > 100) return;
      this.dispatchConfig({
        ...this.config,
        appearance: { ...this.config.appearance, wall_transparency: wallTransparency },
      });
    });
    const wallHeightInput = this.root.querySelector<HTMLInputElement>('.wall-height')!;
    wallHeightInput.value = String(this.config?.appearance?.wall_height ?? 100);
    wallHeightInput.addEventListener('change', () => {
      if (!this.config) return;
      const wallHeight = Number(wallHeightInput.value);
      if (!Number.isFinite(wallHeight) || wallHeight < 0 || wallHeight > 100) return;
      this.dispatchConfig({
        ...this.config,
        appearance: { ...this.config.appearance, wall_height: wallHeight },
      });
    });
    const wallThicknessInput = this.root.querySelector<HTMLInputElement>('.wall-thickness')!;
    wallThicknessInput.value = String(this.config?.appearance?.wall_thickness ?? '');
    wallThicknessInput.addEventListener('change', () => {
      if (!this.config) return;
      const wallThickness = wallThicknessInput.value.trim() ? Number(wallThicknessInput.value) : undefined;
      if (wallThickness !== undefined && (!Number.isFinite(wallThickness) || wallThickness < 0.01)) return;
      const appearance = { ...this.config.appearance };
      if (wallThickness === undefined) delete appearance.wall_thickness;
      else appearance.wall_thickness = wallThickness;
      this.dispatchConfig({ ...this.config, appearance });
    });
    const sensorDisplaySelect = this.root.querySelector<HTMLSelectElement>('.sensor-display')!;
    sensorDisplaySelect.value = this.config?.sensors?.display ?? 'coverage';
    sensorDisplaySelect.addEventListener('change', () => {
      if (this.config && (sensorDisplaySelect.value === 'coverage' || sensorDisplaySelect.value === 'icons')) {
        this.dispatchConfig({
          ...this.config,
          sensors: { ...this.config.sensors, display: sensorDisplaySelect.value },
        });
      }
    });
    const temperatureOverlayInput = this.root.querySelector<HTMLInputElement>('.temperature-overlay')!;
    temperatureOverlayInput.checked = this.config?.temperature_overlay ?? false;
    temperatureOverlayInput.addEventListener('change', () => {
      if (this.config) this.dispatchConfig({ ...this.config, temperature_overlay: temperatureOverlayInput.checked });
    });
    const appliancesVisibleInput = this.root.querySelector<HTMLInputElement>('.appliances-visible')!;
    appliancesVisibleInput.checked = this.config?.objects?.appliance !== 'hidden';
    appliancesVisibleInput.addEventListener('change', () => {
      if (!this.config) return;
      this.dispatchConfig({
        ...this.config,
        objects: { ...this.config.objects, appliance: appliancesVisibleInput.checked ? 'shown' : 'hidden' },
      });
    });
    const debugEnabledInput = this.root.querySelector<HTMLInputElement>('.debug-enabled')!;
    debugEnabledInput.checked = this.config?.debug ?? false;
    debugEnabledInput.addEventListener('change', () => {
      if (this.config) this.dispatchConfig({ ...this.config, debug: debugEnabledInput.checked });
    });
    const bindingsStoreInput = this.root.querySelector<HTMLInputElement>('.bindings-store')!;
    bindingsStoreInput.checked = this.config?.bindings_store ?? false;
    bindingsStoreInput.addEventListener('change', () => {
      if (!this.config) return;
      const next = { ...this.config, bindings_store: bindingsStoreInput.checked };
      if (bindingsStoreInput.checked) delete next.bindings_file;
      this.dispatchConfig(next);
    });
    this.root.querySelector<HTMLButtonElement>('.shared-load')!
      .addEventListener('click', () => { void this.loadSharedBindings(); });
    this.root.querySelector<HTMLButtonElement>('.shared-save')!
      .addEventListener('click', () => { void this.saveSharedBindings(); });
    this.root.querySelector<HTMLButtonElement>('.shared-export')!
      .addEventListener('click', () => this.downloadSharedBindings());
    this.root.querySelector<HTMLButtonElement>('.shared-import')!
      .addEventListener('click', () => this.importCardPlacementBindings());
    this.root.querySelector<HTMLTextAreaElement>('.shared-json')!
      .addEventListener('change', () => {
        if (this.syncSharedBindingsFromJson()) {
          this.setSharedMessage('Placement fields updated from JSON. Save to persist changes.');
        }
      });
    sourceInput.value = typeof this.config?.floorplan === 'string'
      ? this.config.floorplan
      : this.config?.floorplan.source ?? '';
    sourceInput.addEventListener('change', () => {
      const source = sourceInput.value.trim();
      if (!source || !this.config) return;
      const next = { ...this.config, floorplan: { source } };
      this.configuredSource = source;
      this.loadedSource = undefined;
      this.loadedFloorplanValue = undefined;
      this.diagnosticsLoadError = undefined;
      this.loadedPlacements = undefined;
      this.loadedObjects = undefined;
      this.availableFloors = [];
      this.availableRooms = [];
      this.populateOptionControls();
      this.dispatchConfig(next);
      void this.loadPlacements(source);
    });
    this.populateOptionControls();
  }

  private async loadPlacements(source: string): Promise<void> {
    if (!source) return;
    const generation = ++this.loadGeneration;
    this.showMessage('Loading placements…');
    try {
      const response = await fetch(source, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const value: unknown = await response.json();
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Floorplan must contain a JSON object');
      }
      const floorplan = value as { entityPlacements?: unknown; objects?: unknown };
      if (floorplan.entityPlacements !== undefined && !Array.isArray(floorplan.entityPlacements)) {
        throw new Error('Floorplan entityPlacements must be an array');
      }
      if (floorplan.objects !== undefined && !Array.isArray(floorplan.objects)) {
        throw new Error('Floorplan objects must be an array');
      }
      if (generation !== this.loadGeneration) return;
      this.loadedFloorplanValue = value;
      this.diagnosticsLoadError = undefined;
      const all = (floorplan.entityPlacements ?? []) as unknown[];
      const placements = all.filter(placement => !!placement && typeof placement === 'object'
        && typeof (placement as { id?: unknown }).id === 'string'
        && typeof (placement as { type?: unknown }).type === 'string'
        && Object.hasOwn(domainsByPlacement, (placement as { type: string }).type));
      const skipped = all.length - placements.length;
      if (skipped) console.warn(`${skipped} entity placement${skipped === 1 ? '' : 's'} with an unsupported type or no ID were skipped in the card editor`);
      const rawObjects = (floorplan.objects ?? []) as unknown[];
      const objects = rawObjects.filter(object => !!object && typeof object === 'object'
        && typeof (object as { id?: unknown }).id === 'string'
        && typeof (object as { type?: unknown }).type === 'string') as FloorplanObject[];
      const skippedObjects = rawObjects.length - objects.length;
      if (skippedObjects) console.warn(`${skippedObjects} floorplan object${skippedObjects === 1 ? '' : 's'} with no ID or type were skipped in the card editor`);
      this.loadedSource = source;
      this.loadedPlacements = placements as EntityPlacement[];
      this.loadedObjects = objects;
      const floorDefinitions = Array.isArray((value as { floors?: unknown }).floors)
        ? (value as { floors: unknown[] }).floors : [];
      this.availableFloors = floorDefinitions.flatMap((floor, index) => {
        if (!floor || typeof floor !== 'object' || Array.isArray(floor)
          || typeof (floor as { id?: unknown }).id !== 'string') return [];
        const id = (floor as { id: string }).id;
        const name = typeof (floor as { name?: unknown }).name === 'string'
          ? (floor as { name: string }).name : `Floor ${index + 1}`;
        return [{ id, name }];
      });
      const roomDefinitions = Array.isArray((value as { rooms?: unknown }).rooms)
        ? (value as { rooms: unknown[] }).rooms : [];
      this.availableRooms = roomDefinitions.flatMap(room => {
        if (!room || typeof room !== 'object' || Array.isArray(room)
          || typeof (room as { id?: unknown }).id !== 'string') return [];
        const id = (room as { id: string }).id;
        const name = typeof (room as { name?: unknown }).name === 'string'
          ? (room as { name: string }).name : id;
        const floor = typeof (room as { floor?: unknown }).floor === 'string'
          ? (room as { floor: string }).floor : undefined;
        return [{ id, name, ...(floor ? { floor } : {}) }];
      });
      this.populateOptionControls();
      this.renderPlacements(this.loadedPlacements, objects);
    } catch (error) {
      if (generation === this.loadGeneration) {
        this.diagnosticsLoadError = `Unable to load floorplan: ${String(error)}`;
        this.showMessage(`Unable to load floorplan placements: ${String(error)}`, true);
        this.renderDiagnostics();
      }
    }
  }

  private populateOptionControls(): void {
    const roomsSelect = this.root.querySelector<HTMLSelectElement>('.rooms');
    if (roomsSelect) {
      roomsSelect.replaceChildren(new Option('All rooms', '__all_rooms__'));
      this.availableRooms.filter(room => room.id !== 'outside')
        .forEach(room => roomsSelect.append(new Option(room.name, room.id)));
      const configured = this.config?.rooms;
      configured?.filter(id => !this.availableRooms.some(room => room.id === id))
        .forEach(id => roomsSelect.append(new Option(`Unknown room: ${id}`, id)));
      Array.from(roomsSelect.options).forEach(option => {
        option.selected = configured === undefined
          ? option.value === '__all_rooms__'
          : configured.includes(option.value);
      });
    }

    const floorsSelect = this.root.querySelector<HTMLSelectElement>('.floors');
    if (floorsSelect) {
      floorsSelect.replaceChildren(new Option('All floors', 'all'));
      const selectedRooms = this.config?.rooms ? new Set(this.config.rooms) : undefined;
      const visibleFloors = selectedRooms
        ? this.availableFloors.filter(floor => this.availableRooms.some(room =>
          selectedRooms.has(room.id) && (room.floor ?? this.availableFloors[0]?.id) === floor.id))
        : this.availableFloors;
      visibleFloors.forEach(floor => floorsSelect.append(new Option(floor.name, floor.id)));
      const configured = this.config?.floors ?? 'all';
      Array.from(floorsSelect.options).forEach(option => {
        option.selected = configured === 'all' ? option.value === 'all' : configured.includes(option.value);
      });
    }

    const defaultViewSelect = this.root.querySelector<HTMLSelectElement>('.default-view');
    if (!defaultViewSelect) return;
    defaultViewSelect.replaceChildren(new Option('Overview', 'overview'));
    if (this.availableRooms.length) {
      const rooms = document.createElement('optgroup');
      rooms.label = 'Rooms';
      const selectedRooms = this.config?.rooms ? new Set(this.config.rooms) : undefined;
      this.availableRooms.filter(room => room.id !== 'outside' && (!selectedRooms || selectedRooms.has(room.id)))
        .forEach(room => rooms.append(new Option(room.name, `room:${room.id}`)));
      defaultViewSelect.append(rooms);
    }
    if (this.config?.camera_views?.length) {
      const views = document.createElement('optgroup');
      views.label = 'Saved camera views';
      this.config.camera_views.forEach(view => views.append(new Option(view.name, `view:${view.id}`)));
      defaultViewSelect.append(views);
    }
    const configured = this.config?.default_view ?? 'overview';
    if (!Array.from(defaultViewSelect.options).some(option => option.value === configured)) {
      defaultViewSelect.append(new Option(`Unknown destination: ${configured}`, configured));
    }
    defaultViewSelect.value = configured;
  }

  private renderPlacements(placements: EntityPlacement[], objects: FloorplanObject[]): void {
    const container = this.root.querySelector<HTMLDivElement>('.placements');
    if (!container || !this.config) return;
    container.replaceChildren();
    const validIds = new Set(placements.map(placement => placement.id));
    const staleBindings = Object.keys(this.config.bindings ?? {}).filter(id => !validIds.has(id));
    const count = [
      placements.length ? `${placements.length} entity placement${placements.length === 1 ? '' : 's'}` : '',
      objects.length ? `${objects.length} object${objects.length === 1 ? '' : 's'}` : '',
    ].filter(Boolean).join(' and ');
    this.showMessage(count ? `${count} found.` : 'No entity placements or objects are defined in this floorplan.');

    for (const group of placementGroups) {
      const items = placements.filter(placement => placement.type === group.type);
      if (!items.length) continue;
      const assignedCount = items.filter(placement => this.config?.bindings?.[placement.id]?.entity).length;
      const section = document.createElement('details');
      section.open = this.expandedGroups.has(group.type);
      section.addEventListener('toggle', () => {
        if (section.open) this.expandedGroups.add(group.type);
        else this.expandedGroups.delete(group.type);
      });
      const summary = document.createElement('summary');
      summary.textContent = `${group.label} (${assignedCount}/${items.length} assigned)`;
      const content = document.createElement('div');
      content.className = 'group-content';

      for (const placement of items) {
        const row = document.createElement('div');
        row.className = 'placement';
        const title = document.createElement('div');
        title.innerHTML = `<div class="name"></div><div class="detail"></div>`;
        title.querySelector('.name')!.textContent = placement.id;
        title.querySelector('.detail')!.textContent = 'areaId' in placement
          ? placement.areaId ?? ''
          : 'roomId' in placement
            ? placement.roomId ?? ''
            : placement.connectorId;
        const picker = document.createElement('ha-entity-picker') as EntityPicker;
        picker.hass = this._hass;
        picker.label = 'Home Assistant entity';
        picker.includeDomains = domainsByPlacement[placement.type];
        picker.value = this.config.bindings?.[placement.id]?.entity ?? '';
        picker.addEventListener('value-changed', event => {
          const entityId = (event as CustomEvent<{ value?: string }>).detail?.value ?? '';
          if (!this.config) return;
          this.dispatchConfig(updatePlacementBinding(
            this.config,
            placement.id,
            entityId,
            placementKind(placement),
          ));
        });
        row.append(title, picker);
        content.append(row);
      }

      section.append(summary, content);
      container.append(section);
    }

    for (const id of staleBindings) {
      const note = document.createElement('p');
      note.className = 'message';
      note.textContent = `Saved binding "${id}" is not present in the current floorplan. It has been preserved.`;
      container.append(note);
    }

    this.renderObjectBindings(objects, container);
    this.renderSharedPlacementBindings();
    this.renderDiagnostics();
  }

  private renderDiagnostics(): void {
    const summary = this.root.querySelector<HTMLSpanElement>('.diagnostics-summary');
    const container = this.root.querySelector<HTMLDivElement>('.diagnostic-list');
    if (!summary || !container) return;
    container.replaceChildren();

    let diagnostics: FloorplanDiagnostic[];
    if (this.diagnosticsLoadError) {
      diagnostics = [{ severity: 'error', category: 'Structure', message: this.diagnosticsLoadError }];
    } else if (this.loadedFloorplanValue === undefined || !this.config) {
      summary.textContent = 'Waiting for floorplan';
      const message = document.createElement('p');
      message.className = 'hint';
      message.textContent = 'Diagnostics run automatically after the floorplan loads.';
      container.append(message);
      return;
    } else {
      diagnostics = diagnoseFloorplan(this.loadedFloorplanValue, this.config, this.sharedBindingsData);
    }

    const errors = diagnostics.filter(item => item.severity === 'error').length;
    const warnings = diagnostics.filter(item => item.severity === 'warning').length;
    const infos = diagnostics.filter(item => item.severity === 'info').length;
    summary.textContent = diagnostics.length
      ? `${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'}${infos ? `, ${infos} info` : ''}`
      : 'No issues found';
    if (!diagnostics.length) {
      const message = document.createElement('p');
      message.className = 'hint';
      message.textContent = 'No structural, reference, binding, geometry, or elevation issues were found.';
      container.append(message);
      return;
    }

    diagnostics.forEach(item => {
      const message = document.createElement('p');
      message.className = 'diagnostic';
      message.dataset.severity = item.severity;
      message.textContent = `${item.severity.toUpperCase()} · ${item.category}: ${item.message}`;
      container.append(message);
    });
  }

  private renderObjectBindings(objects: FloorplanObject[], container: HTMLDivElement): void {
    if (!this.config) return;
    const validIds = new Set(objects.map(object => object.id));
    const staleBindings = Object.keys(this.config.object_bindings ?? {}).filter(id => !validIds.has(id));
    if (objects.length) {
      const heading = document.createElement('h3');
      heading.textContent = 'Appliances and objects';
      container.append(heading);
      const hint = document.createElement('p');
      hint.className = 'hint';
      hint.textContent = 'Status rules stay in the floorplan JSON. Entity assignments, program selectors, and popup actions are stored in object_bindings.';
      container.append(hint);
    }

    for (const object of objects) {
      const row = document.createElement('div');
      row.className = 'placement';
      const title = document.createElement('div');
      title.innerHTML = '<div class="name"></div><div class="detail"></div>';
      title.querySelector('.name')!.textContent = object.name ?? object.id;
      title.querySelector('.detail')!.textContent = object.id;
      const fields = document.createElement('div');
      fields.className = 'object-fields';
      const binding = this.config.object_bindings?.[object.id];
      this.appendObjectPicker(fields, object, 'entity', 'Status entity', binding?.entity ?? object.status?.entity);
      this.appendObjectPicker(fields, object, 'door_entity', 'Door open/closed entity',
        binding?.door_entity ?? object.status?.door?.entity);
      if (object.status?.remaining) {
        this.appendObjectPicker(fields, object, 'remaining_entity', 'Remaining-time entity',
          binding?.remaining_entity ?? object.status.remaining.entity);
      }
      this.appendObjectPicker(fields, object, 'program_entity', 'Program selector',
        binding?.program_entity, ['select', 'input_select']);
      this.renderObjectActions(fields, object, binding?.actions ?? []);
      row.append(title, fields);
      container.append(row);
    }

    for (const id of staleBindings) {
      const note = document.createElement('p');
      note.className = 'message';
      note.textContent = `Saved object binding "${id}" is not present in the current floorplan. It has been preserved.`;
      container.append(note);
    }
  }

  private appendObjectPicker(
    container: HTMLDivElement,
    object: FloorplanObject,
    field: Exclude<keyof CardObjectBindingConfig, 'actions'>,
    label: string,
    value?: string,
    includeDomains?: string[],
  ): void {
    const picker = document.createElement('ha-entity-picker') as EntityPicker;
    picker.hass = this._hass;
    picker.label = label;
    picker.value = value ?? '';
    if (includeDomains) picker.includeDomains = includeDomains;
    picker.addEventListener('value-changed', event => {
      const entityId = (event as CustomEvent<{ value?: string }>).detail?.value ?? '';
      if (this.config) this.dispatchConfig(updateObjectBinding(this.config, object.id, field, entityId));
    });
    container.append(picker);
  }

  private renderObjectActions(
    container: HTMLDivElement,
    object: FloorplanObject,
    configuredActions: CardObjectBindingConfig['actions'] = [],
  ): void {
    const section = document.createElement('div');
    section.className = 'object-actions';
    const heading = document.createElement('strong');
    heading.textContent = 'Popup actions';
    const hint = document.createElement('span');
    hint.className = 'detail';
    hint.textContent = 'Use a Home Assistant domain.service (for example, button.press); each action targets its selected entity.';
    section.append(heading, hint);
    const rows = document.createElement('div');
    const actions = configuredActions.map(action => ({ ...action }));
    const isComplete = (action: NonNullable<CardObjectBindingConfig['actions']>[number]): boolean =>
      !!action.label.trim()
      && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(action.service)
      && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(action.entity);
    const save = (): void => {
      if (!this.config || !actions.every(isComplete)) return;
      this.dispatchConfig(updateObjectActions(this.config, object.id, actions));
    };

    const renderRows = (): void => {
      rows.replaceChildren();
      actions.forEach((action, index) => {
        const row = document.createElement('div');
        row.className = 'action-row';
        const labelInput = document.createElement('input');
        labelInput.type = 'text';
        labelInput.value = action.label;
        labelInput.placeholder = 'Button label';
        labelInput.setAttribute('aria-label', `Action ${index + 1} label`);
        labelInput.addEventListener('change', () => {
          action.label = labelInput.value.trim();
          save();
        });
        const serviceInput = document.createElement('input');
        serviceInput.type = 'text';
        serviceInput.value = action.service;
        serviceInput.placeholder = 'domain.service';
        serviceInput.setAttribute('aria-label', `Action ${index + 1} service`);
        serviceInput.addEventListener('change', () => {
          action.service = serviceInput.value.trim();
          save();
        });
        const picker = document.createElement('ha-entity-picker') as EntityPicker;
        picker.hass = this._hass;
        picker.label = `${action.label || `Action ${index + 1}`} target entity`;
        picker.value = action.entity;
        picker.addEventListener('value-changed', event => {
          action.entity = (event as CustomEvent<{ value?: string }>).detail?.value ?? '';
          save();
        });
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'action-remove';
        remove.textContent = 'Remove';
        remove.addEventListener('click', () => {
          actions.splice(index, 1);
          renderRows();
          save();
        });
        row.append(labelInput, serviceInput, picker, remove);
        rows.append(row);
      });
    };
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'action-add';
    add.textContent = 'Add popup action';
    add.addEventListener('click', () => {
      actions.push({ label: 'Start', service: 'button.press', entity: '' });
      renderRows();
    });
    renderRows();
    section.append(rows, add);
    container.append(section);
  }

  private showMessage(message: string, error = false): void {
    const status = this.root.querySelector<HTMLParagraphElement>('.message');
    if (!status) return;
    status.textContent = message;
    status.classList.toggle('error', error);
  }

  private setSharedMessage(message: string, error = false): void {
    const status = this.root.querySelector<HTMLParagraphElement>('.shared-message');
    if (!status) return;
    status.textContent = message;
    status.classList.toggle('error', error);
  }

  private renderSharedPlacementBindings(): void {
    const container = this.root.querySelector<HTMLDivElement>('.shared-placement-list');
    if (!container) return;
    container.replaceChildren();
    if (!this.sharedBindingsData) {
      const message = document.createElement('p');
      message.className = 'hint';
      message.textContent = 'Load the shared document to edit placement bindings.';
      container.append(message);
      return;
    }
    if (!this.loadedPlacements?.length) {
      const message = document.createElement('p');
      message.className = 'hint';
      message.textContent = 'No supported entity placements were found in this floorplan.';
      container.append(message);
      return;
    }

    for (const group of placementGroups) {
      const items = this.loadedPlacements.filter(placement => placement.type === group.type);
      if (!items.length) continue;
      const bindings = this.sharedBindingsData.bindings ?? {};
      const assignedCount = items.filter(placement => bindings[placement.id]?.entity).length;
      const section = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = `${group.label} (${assignedCount}/${items.length} assigned)`;
      const content = document.createElement('div');
      content.className = 'group-content';

      for (const placement of items) {
        const row = document.createElement('div');
        row.className = 'placement';
        const title = document.createElement('div');
        title.className = 'placement-title';
        const name = document.createElement('div');
        name.className = 'name';
        name.textContent = placement.id;
        const detail = document.createElement('div');
        detail.className = 'detail';
        detail.textContent = 'areaId' in placement
          ? placement.areaId ?? ''
          : 'roomId' in placement
            ? placement.roomId ?? ''
            : placement.connectorId;
        title.append(name, detail);

        const picker = document.createElement('ha-entity-picker') as EntityPicker;
        picker.hass = this._hass;
        picker.label = 'Shared Home Assistant entity';
        picker.includeDomains = domainsByPlacement[placement.type];
        picker.value = bindings[placement.id]?.entity ?? '';
        picker.addEventListener('value-changed', event => {
          const entityId = (event as CustomEvent<{ value?: string }>).detail?.value ?? '';
          this.updateSharedPlacementBinding(placement, entityId);
        });
        row.append(title, picker);
        content.append(row);
      }

      section.append(summary, content);
      container.append(section);
    }
  }

  private updateSharedPlacementBinding(placement: EntityPlacement, entityId: string): void {
    if (!this.sharedBindingsData) return;
    const bindings = { ...this.sharedBindingsData.bindings };
    if (!entityId) {
      delete bindings[placement.id];
    } else {
      bindings[placement.id] = {
        ...bindings[placement.id],
        entity: entityId,
        kind: placementKind(placement),
      };
    }
    this.sharedBindingsData = { ...this.sharedBindingsData, bindings };
    this.root.querySelector<HTMLTextAreaElement>('.shared-json')!.value =
      JSON.stringify(this.sharedBindingsData, null, 2);
    this.setSharedMessage(`Updated shared binding for "${placement.id}". Save to persist changes.`);
    this.renderDiagnostics();
  }

  private syncSharedBindingsFromJson(): boolean {
    const textarea = this.root.querySelector<HTMLTextAreaElement>('.shared-json')!;
    let value: unknown;
    try {
      value = JSON.parse(textarea.value);
    } catch (error) {
      this.setSharedMessage(`Invalid JSON: ${String(error)}`, true);
      return false;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      this.setSharedMessage('Shared bindings must be a JSON object.', true);
      return false;
    }
    const document = value as Record<string, unknown>;
    const rawBindings = document.bindings;
    if (rawBindings !== undefined && (!rawBindings || typeof rawBindings !== 'object' || Array.isArray(rawBindings))) {
      this.setSharedMessage('The shared bindings "bindings" section must be a JSON object.', true);
      return false;
    }
    if (rawBindings) {
      for (const [id, binding] of Object.entries(rawBindings)) {
        if (!binding || typeof binding !== 'object' || Array.isArray(binding)
          || typeof (binding as Record<string, unknown>).entity !== 'string') {
          this.setSharedMessage(`Shared binding "${id}" must contain an entity ID.`, true);
          return false;
        }
      }
    }
    this.sharedBindingsData = value as GlobalBindingsFile;
    this.renderSharedPlacementBindings();
    this.renderDiagnostics();
    return true;
  }

  private importCardPlacementBindings(): void {
    if (this.sharedBindingsRevision === undefined) {
      this.setSharedMessage('Load the latest shared bindings before importing card bindings.', true);
      return;
    }
    if (!this.syncSharedBindingsFromJson()) return;
    const cardBindings = this.config?.bindings ?? {};
    const count = Object.keys(cardBindings).length;
    if (!count) {
      this.setSharedMessage('This card has no placement bindings to import.');
      return;
    }
    this.sharedBindingsData = mergeCardPlacementBindings(this.sharedBindingsData ?? {}, cardBindings);
    this.root.querySelector<HTMLTextAreaElement>('.shared-json')!.value =
      JSON.stringify(this.sharedBindingsData, null, 2);
    this.renderSharedPlacementBindings();
    this.renderDiagnostics();
    this.setSharedMessage(`Imported ${count} card-level placement binding${count === 1 ? '' : 's'}. Save to persist changes.`);
  }

  private formatSharedError(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (error && typeof error === 'object') {
      const details: string[] = [];
      if ('code' in error && typeof error.code === 'string') details.push(error.code);
      if ('message' in error && typeof error.message === 'string') details.push(error.message);
      if (details.length) return details.join(': ');
    }
    return String(error);
  }

  private async loadSharedBindings(): Promise<void> {
    if (!this._hass?.callWS) {
      this.setSharedMessage('The Home Assistant WebSocket connection is unavailable.', true);
      return;
    }
    this.setSharedMessage('Loading shared bindings…');
    try {
      const result = await this._hass.callWS<{ data: GlobalBindingsFile; revision: number }>({
        type: 'ha_3d_floormap/bindings/get',
      });
      this.sharedBindingsRevision = result.revision;
      this.sharedBindingsData = result.data;
      this.root.querySelector<HTMLTextAreaElement>('.shared-json')!.value = JSON.stringify(result.data, null, 2);
      this.renderSharedPlacementBindings();
      this.renderDiagnostics();
      this.setSharedMessage(`Loaded shared bindings (revision ${result.revision}).`);
    } catch (error) {
      this.setSharedMessage(`Unable to load shared bindings: ${this.formatSharedError(error)}`, true);
    }
  }

  private async saveSharedBindings(): Promise<void> {
    if (!this._hass?.callWS) {
      this.setSharedMessage('The Home Assistant WebSocket connection is unavailable.', true);
      return;
    }
    if (this.sharedBindingsRevision === undefined) {
      this.setSharedMessage('Load the latest shared bindings before saving.', true);
      return;
    }
    const textarea = this.root.querySelector<HTMLTextAreaElement>('.shared-json')!;
    let data: unknown;
    try {
      data = JSON.parse(textarea.value);
    } catch (error) {
      this.setSharedMessage(`Invalid JSON: ${String(error)}`, true);
      return;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      this.setSharedMessage('Shared bindings must be a JSON object.', true);
      return;
    }
    this.setSharedMessage('Saving shared bindings…');
    try {
      const result = await this._hass.callWS<{ revision: number }>({
        type: 'ha_3d_floormap/bindings/save',
        data,
        revision: this.sharedBindingsRevision,
      });
      this.sharedBindingsRevision = result.revision;
      this.setSharedMessage(`Saved shared bindings (revision ${result.revision}).`);
    } catch (error) {
      this.setSharedMessage(`Unable to save shared bindings: ${this.formatSharedError(error)}`, true);
    }
  }

  private downloadSharedBindings(): void {
    const textarea = this.root.querySelector<HTMLTextAreaElement>('.shared-json')!;
    try {
      const data: unknown = JSON.parse(textarea.value);
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('Shared bindings must be a JSON object');
      }
      const url = URL.createObjectURL(new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'three-floorplan-bindings.json';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.setSharedMessage('Downloaded shared bindings JSON.');
    } catch (error) {
      this.setSharedMessage(`Unable to download shared bindings: ${String(error)}`, true);
    }
  }

  private dispatchConfig(config: ThreeFloorplanCardConfig): void {
    this.config = config;
    this.dispatchEvent(new CustomEvent('config-changed', {
      detail: { config },
      bubbles: true,
      composed: true,
    }));
  }
}
