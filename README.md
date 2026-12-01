# Three Floorplan Card

A Home Assistant Lovelace custom card for rendering a building floorplan as an interactive Three.js model. The renderer remains host-independent; a small Home Assistant adapter supplies entity states and actions, while the standalone mock app remains available for development.

## Development

```sh
npm ci
npm run dev
```

The standalone preview loads its floorplan, mock states, effects, and visual defaults from `public/`. Select a different floorplan with `?floorplan=filename.json`.

## Build

```sh
npm test
npm run build
```

`npm run build` type-checks the source and writes the HACS dashboard bundle to `dist/ha_3d_floormap.js`. The bundle includes Three.js and the card styles. `npm run build:standalone` builds the standalone preview to `dist-standalone/`, leaving the HACS bundle intact.

The HACS bundle must be included in the repository/release. Its name currently matches this repository (`ha_3d_floormap`), as required for HACS dashboard repositories. If the GitHub repository is renamed, update `vite.card.config.ts`, `hacs.json`, and the resource URL below to match.

## Install through HACS

1. In HACS, add this public GitHub repository as a custom repository with the **Dashboard** category.
2. Download the repository, then add the card resource in **Settings → Dashboards → Resources** if HACS did not add it automatically:
   - URL: `/hacsfiles/ha_3d_floormap/ha_3d_floormap.js`
   - Resource type: **JavaScript module**
3. Put the floorplan JSON under Home Assistant's `/config/www/` directory. For example, `/config/www/floorplans/home.json` is served as `/local/floorplans/home.json`.
4. Add the card to a dashboard in YAML mode.

## Card configuration

The Lovelace card editor lets you enter the floorplan URL and assign Home Assistant entities to its `entityPlacements`. Placement IDs are kept as binding keys; new placements appear unassigned, and saved bindings for removed placements are preserved and flagged for review. After loading a floorplan, the **Floorplan diagnostics** panel checks structure, unknown room/placement references, missing entity bindings, unusual elevations, and invalid geometry. Diagnostics update when the card configuration or loaded shared bindings change; errors and warnings do not prevent saving.

```yaml
type: custom:three-floorplan-card
floorplan:
  source: /local/floorplans/home.json

height: 900 # optional display height in pixels; defaults to 480
floors: all # or a list of floor IDs to show initially
floor_gap: 2 # separation in floorplan units when floors are spread apart
default_view: overview # overview, room:<room ID>, or view:<camera view ID>

bindings_file: /local/floorplans/home.bindings.json # optional shared bindings, alerts and room_status
# bindings_store: true # alternatively use the companion HA integration's shared storage
rooms: [living, dining] # optional; show only these room IDs (their appliances/stairs remain visible)

sensors:
  display: coverage # coverage or icons

temperature_overlay: true # add a toolbar toggle for numeric room_status ranges

objects: # optional defaults for how objects are drawn
  display: shown # shown, transparent, hidden, active or active-else-transparent
  appliance: shown # show/hide all appliances; per-object settings take precedence
  furniture: transparent # per category: appliance / furniture; wins over display, an object's own display wins over both

toolbar:
  position: left # or right, top, or bottom

camera:
  allow_rotation: true
  allow_zoom: true
  allow_pan: false

camera_views:
  - id: kitchen-entry
    name: Kitchen from entry
    position: [2, 5, -3] # [floorplan x, height, floorplan y]
    target: [8, 0, 4]

appearance:
  style: standard # standard, comic, or futuristic
  wall_display: full # initial mode: full, percentage, or none; toolbar button cycles through all modes
  line_thickness: 3 # outline width in pixels for comic/futuristic styles
  wall_thickness: 0.16 # optional floorplan units; overrides floorplan value
  wall_height: 100 # camera-facing wall height in cutaway mode (0-100% from room floor)
  wall_transparency: 70 # camera-facing wall transparency in cutaway mode (0-100%)
  shadows: true
  ambient_intensity: 0.5
  sunlight_intensity: 0.9
  max_pixel_ratio: 2

bindings:
  dining-ceiling-light:
    entity: light.dining_room
    tap_action: toggle
    hold_action: more-info

  bedroom-door-contact:
    entity: binary_sensor.bedroom_door
    tap_action: more-info

  living-motion-sensor:
    entity: binary_sensor.living_room_motion
    kind: motion-sensor

  living-environment-sensor:
    entity: sensor.living_environment

  kitchen-blind:
    entity: cover.kitchen_blind

  kitchen-water-leak:
    entity: binary_sensor.kitchen_water_leak
    kind: water-leak

object_bindings:
  dining-dishwasher:
    entity: sensor.dishwasher_program_status
    door_entity: binary_sensor.dishwasher_door
    remaining_entity: sensor.dishwasher_time_remaining
    program_entity: select.dishwasher_program
    actions:
      - label: Start
        service: button.press
        entity: button.dishwasher_start
      - label: Stop
        service: button.press
        entity: button.dishwasher_stop

room_actions:
  living: # floorplan room ID
    - label: Good night
      service: script.turn_on
      entity: script.good_night

celestial:
  sun:
    entity: sun.sun
    position: [18, 0]
    radius: 2.5
  # Optional: use an entity that exposes numeric azimuth and elevation attributes.
  # moon:
  #   entity: sensor.moon_position
  #   position: [20, 0]
  #   radius: 2.5

alerts:
  - entity: binary_sensor.front_door_security_alert
    state: "on"
    effects:
      - target: front-hall
        effect: flash
        color: "#ff2020"
        priority: 10
      - target: front-hall
        effect: camera-focus
      - target: kitchen-entry
        effect: camera-focus # target a saved camera view by its ID
```

`floorplan.source` accepts a URL to a floorplan JSON document. The file must use a supported `2.x` schema and contain rooms with layouts and connectors. Physical building measurements in `buildingDefaults` take precedence over card appearance defaults.

Set `height` to change the display area height in pixels (minimum 240; default 480). Select a room from the toolbar or click its floor in the overview to focus it; clicking a room also opens its controls panel with bound entities, current states, and Home Assistant more-info links. Lights with the default `tap_action: toggle` get on/off controls, and covers get open/close controls. Add room-specific quick actions with `room_actions`, such as a script button; each action calls its configured `domain.service` for the configured entity. Double-click the focused room to return to the overview. Press and hold a room for half a second to enter an eye-level room view from its center; drag to look around without moving. Use the home button in the toolbar to return to the general overview. The room and saved-view picker also moves between destinations. Define optional named viewpoints in `camera_views`: each requires a unique `id`, display `name`, camera `position`, and `target`. Coordinates are `[floorplan x, height, floorplan y]` in the same units as the floorplan; the camera position is where the viewer looks from and target is the point it looks at. To capture coordinates for a new saved view, focus the 3D floorplan and press **C**, or select the crosshair toolbar button. The live readout shows the current camera `position` and `target`; copy those two lines into a `camera_views` entry. Press **C** again or **Escape** to hide the readout. Saved views appear in their own group in the toolbar selector. The vertically stacked, icon-based entity filters can be positioned on either side with `toolbar.position`; use `top` or `bottom` for a horizontal toolbar. Tap a filter to show or hide that type, or press and hold to isolate it; the all-types icon restores every type. Doors remain visible as part of the floorplan architecture and are not a filter. These filters only affect the visualization. For development, set `debug: true` or enable **Debug tools** in the card editor to add a flask button to the toolbar: it cycles through all-active, all-inactive and live states for every bound entity (lights, locks, doors, covers, leak, motion, presence and environment sensors). It only changes the 3D display and never calls Home Assistant services; a second list button opens an entity tester that lists every placement in the floorplan, bound or not (unbound ones get temporary `debug.<id>` entities), with toggles for lights, doors, windows, locks and sensors and sliders for covers and environment values, driving the visuals as live states would. Panels (tester, camera coordinates, ignored elements) have a close button. Leave `debug` off in production.

An alert's `camera-focus` effect can target either a room ID (existing behavior) or a saved camera view ID. This lets an event both highlight a room and move the camera to a useful named angle. Camera view IDs must not duplicate floorplan room IDs.

The wall cutaway button cycles camera-facing exterior and shared walls through full, percentage-height, and hidden modes; walls on the opposite side remain opaque. `appearance.wall_display` selects the initial mode (`full`, `percentage`, or `none`; default `full`). `appearance.wall_transparency` controls the transparency of those camera-facing walls (default `70%`, equivalent to the original 30%-opacity fade), and `appearance.wall_height` lowers them to a percentage of their full height measured from the room floor (default `100%`). These settings affect only walls selected by the cutaway algorithm while its fade mode is active. Long wall runs are split wherever room adjacency changes, and the rule updates as you rotate the view.

`floors` accepts `all` (the default) or a non-empty list of floor IDs from the floorplan. The floor buttons can still toggle individual floors at runtime. Double-click a floor button to spread the floors apart; `floor_gap` sets that separation in floorplan units (default `2`). When `rooms` restricts the card to selected rooms and there are no site areas, rooms at one shared elevation are flattened to the same level with no elevation plinth; rooms at different elevations retain their relative levels. `default_view` selects the initial overview, room (`room:<id>`), or saved camera view (`view:<id>`). `wall_height` and `wall_transparency` configure only camera-facing walls in cutaway fade mode; `wall_thickness` overrides the thickness of all floorplan walls. The card editor also exposes the initial wall mode, appliance visibility, and debug tools.

Motion and presence sensors default to showing their coverage area and a clickable physical marker. Set `sensors.display: icons` to hide the coverage areas and keep the clickable sensor markers. Clicking a marker opens the bound entity's Home Assistant more-info dialog, where its history is available.

Set `appearance.style` to `standard` (default), `comic`, or `futuristic` to change the scene's visual theme. Comic uses brighter, flatter room colors and dark architectural outlines; futuristic uses dark surfaces and cyan edges. Set `appearance.line_thickness` to change outline width in pixels (default `3`, minimum `1`); it can also be adjusted in the visual card editor. Entity-state colors and interaction behavior are unchanged.

Use the optional top-level `room_status` list to tint rooms from Home Assistant entities. Match `room` to a room ID in the floorplan JSON and set either a `states` map for discrete states (occupancy, alerts, and similar) or `ranges` for numeric readings such as temperature. Colors must be `#RRGGBB`. If an entity value is unknown, unavailable, or not mapped, its room returns to its normal floor color.

```yaml
room_status:
  - room: living-room # floorplan room ID
    entity: binary_sensor.living_room_occupied
    states:
      "on": "#39a96b"
      "off": "#687782"

  - room: bedroom
    entity: sensor.bedroom_temperature
    # Omit attribute to use the entity's main state.
    ranges:
      - max: 18
        color: "#4488ff"
      - max: 24
        color: "#44bb66"
      # The final range can omit max to act as the fallback.
      - color: "#ff5533"
```

For a numeric entity attribute, set `attribute` to its exact attribute name (for example, `attribute: temperature`). Ranges are checked in order; `max` is inclusive, and the first matching range supplies the room tint. A final range without `max` is an optional fallback. Configure at most one `room_status` rule per room. The translucent tint preserves the room's floor appearance and works in all three visual styles; it can be combined with the existing alert effects. Set `temperature_overlay: true` to make numeric range tints an optional toolbar overlay, initially off; discrete `states` rules remain visible as usual. This is useful for temperature bands, for example cool/comfortable/warm floor colors, without adding extra scene lights.

Optional top-level `areas` render outdoor site features as flat, unlabeled shapes; rectangles and ellipses are supported. `kind` controls the illustrative color (`garden`, `deck`, `driveway`, or `pond`), while `roofed: true` subtly darkens the color. A site-areas button appears when areas are present: it toggles their rendering and fits the overview to either the building or the complete site. Room focus remains active while changing this setting; returning to the overview uses the selected view.

```json
"areas": [
  {
    "id": "back-garden",
    "name": "Garden",
    "kind": "garden",
    "shape": "rect",
    "layout": { "x": -5, "y": -4, "width": 12, "height": 8 }
  },
  {
    "id": "pond",
    "name": "Pond",
    "kind": "pond",
    "shape": "ellipse",
    "layout": { "x": 9, "y": 3, "width": 4, "height": 2 }
  }
]
```

The scene includes a dark-green ground rectangle with a border around the building by default. Optionally define a custom ground outline in floorplan coordinates:

```json
"ground": {
  "polygon": [[-2, -2], [24, -2], [24, 11], [-2, 11]],
  "color": "#193d2d"
}
```

The polygon must contain at least three finite `[x, y]` points. Its border is drawn automatically.

Add `entityPlacements` to the floorplan JSON to define stable placement IDs independently from installation-specific HA entity IDs. Set top-level `entitySettings.coordinates` to `"room"` to interpret a room placement's `[x, y]` position relative to its room's top-left `[x, y]` layout origin, or an area placement relative to its area's top-left layout origin; set it to `"floorplan"` for absolute floorplan coordinates. If omitted, `"floorplan"` is assumed for backward compatibility. Relative positions are converted to floorplan coordinates when the JSON loads. Light, water-leak, and environmental-sensor placements use either `roomId` or `areaId`, a position, and optional height; motion and presence sensor placements also accept either location. Area placements must lie within the referenced area's bounds (including the ellipse for elliptical areas). Door-contact and cover placements reference a door or window connector ID. Water-leak placements use `"type": "water-leak"` and bind to a Home Assistant `binary_sensor` with `kind: water-leak`; their marker turns red when the sensor is on. For a single Home Assistant sensor that exposes multiple readings as attributes, add a `measures` array to its environmental placement. Each measure has a display `name` and exact entity-attribute key, with optional `unit` and `precision` (0–4); use `"attribute": "state"` to display the entity's main state. If no unit is configured, the card checks `unit_of_measurement` for `state` or `<attribute>_unit` for other attributes. Missing attribute values display as `—`. Without `measures`, the card displays the entity state and `unit_of_measurement` as before. `display: value` and `display: label-value` remain available for single-value sensor bindings. Motion and presence sensor placements use a position plus `facingDegrees`, `fieldOfViewDegrees` (full cone angle), and `range`. For every bearing, top is 0°, right is 90°, bottom is 180°, and left is 270°. Heights, coordinates, and ranges use floorplan units. Sensor coverage is always drawn faintly and becomes brighter while its bound entity is `on`; it is clipped by floorplan walls, including doors regardless of contact state or animation. An optional `detectionPositionAttribute` names a HA entity attribute containing `[x, y]` or `{x, y}` coordinates; only valid reported positions are shown as markers.

Use each placement ID as the key under `bindings`, then set its HA `entity`. `kind` is inferred as `light` for `light.*` and `switch.*`, `cover` for `cover.*`, `environment-sensor` for `sensor.*`, and `door-contact` otherwise; set it explicitly to `motion-sensor` or `presence-sensor` for those placements. The existing `target` option remains supported for floorplans without placements. Placement, binding, and alert references are checked against the loaded floorplan and show an error if unresolved.

For celestial artwork, set the floorplan's `northDegrees` to the compass bearing of the floorplan's top edge (clockwise from true north; `0` means top is north). Configure `celestial.sun` and optionally `celestial.moon`; each body has an entity, an optional floorplan `[x, y]` anchor, and an optional marker radius. If the anchor is omitted in YAML, it is read from the floorplan JSON under `celestial.sun.position` or `celestial.moon.position`; a position supplied in YAML takes precedence over the JSON value. The sun entity defaults to `sun.sun`. Both configured entities must expose numeric `azimuth` and `elevation` attributes; Home Assistant's built-in `sun.sun` does, while moon-position attributes may require an integration that provides them. The compass sits on the floor and the marker moves around an illustrative sphere. When sun position is available, it also sets the scene's directional light and shadow direction; sunlight is disabled below the horizon. The moon is visual only. The card does not calculate celestial positions or model a ceiling.

The included `reference-home.json` defines light, door-contact, motion-sensor, and multi-measure environmental-sensor placements; bind only the placements that have real entities in your Home Assistant instance.

For example, map the measurements exposed by one entity to the attributes supplied by your integration:

```json
{
  "id": "living-environment-sensor",
  "type": "environment-sensor",
  "roomId": "living",
  "position": [3.3, 0.5],
  "height": 1.5,
  "measures": [
    { "name": "Temperature", "attribute": "temperature", "unit": "°C", "precision": 1 },
    { "name": "Humidity", "attribute": "humidity", "unit": "%", "precision": 0 },
    { "name": "CO₂", "attribute": "carbon_dioxide", "unit": "ppm", "precision": 0 },
    { "name": "Illuminance", "attribute": "illuminance", "unit": "lx", "precision": 0 },
    { "name": "Pressure", "attribute": "pressure", "unit": "hPa", "precision": 0 },
    { "name": "VOC", "attribute": "voc", "unit": "ppb", "precision": 0 }
  ]
}
```

Bind that placement once to the entity containing those attributes:

```yaml
bindings:
  living-environment-sensor:
    entity: sensor.living_environment
```

Opening contacts interpret `on`/`open` as open and `off`/`closed` as closed. Hinged doors remain visible while closed and animate between positions over 400 ms. The opening angle, hinge, and swing direction are read from the floorplan connector's `door` settings when present. For paired connectors, settings on `connectorA` take precedence if both sides define them; settings on the other side are used when `connectorA` has none. If neither side has door settings, the renderer uses a left hinge, an 82-degree opening, and its default swing direction.

Door connectors support `door.style: "pocket-sliding"` (retracts into the wall, with `visibleFraction` defaulting to 0.15), `"sliding-glass"` (one half-width glazed leaf slides over the fixed half), and `"double"` (two hinged leaves without a center bar); `slideDirection` selects `start` or `end` along the floorplan axis. For a sliding-glass leaf initially on the positive axis half, `start` slides it over the other half. Window connectors support `window.type: "tilt"` for an inward-tilting sash on its bottom hinge (`openAngle` defaults to 12 degrees), or `"sliding"` for two overlapping panes. Set `sillHeight: 0` and the desired `headHeight` for a full-height opening. Fixed windows remain the default. Bind a `binary_sensor` to the connector with `kind: door-contact` and `target` to animate an opening; `on`/`open` animates open and `off`/`closed` animates shut. Its downward-pointing state cone appears for 10 seconds after a state change, with the timer renewed on another change. Use the eye button in the toolbar to keep all bound opening states visible. Bind a `cover.*` entity using a `cover` placement (or `kind: cover` and `target`) to show and animate a roller blind using `current_position` (0 closed/down, 100 open/up).

The standalone preview includes a multi-measure environmental sensor with sliders for changing its readings, a tilting kitchen window, a sliding-glass patio door, and a simulated cover control. Run `npm run dev` and adjust those controls to compare the visuals before binding real entities.

Bind a `binary_sensor` to either kind of opening using its connector ID; paired openings accept either connector ID:

```yaml
bindings:
  patio-slider:
    entity: binary_sensor.patio_door
    kind: door-contact
    target: patio-sliding-door
```

Supported actions are `toggle`, `more-info`, and `none`. Light bindings default to tap `toggle` and hold `more-info`; door contacts default to `more-info` for both. Toggle supports `light`, `switch`, and `input_boolean` entities. For a virtual light helper, bind an `input_boolean` with `kind: light`; for a virtual door contact, bind it with `kind: door-contact`. Alerts are display rules only: define security/alarm conditions in Home Assistant and bind the resulting alert entity here.

Supported alert effects are `flash`, `pulse`, `highlight`, `room-wash`, and `camera-focus`. Effects target room IDs; `color` (or `colour`) and `priority` are optional. Reduced-motion preferences disable rapid animation.

### Window sensors

Door and window contacts bind to a connector. For a `tilt-turn` window use two bindings on the same window (two `window-contact` placements): the default one (or `mode: open`) drives the turn, and `mode: tilt` drives the tilt. While the window is turned open the tilt is ignored. A `hinged` window and a `tilt` window need one sensor.

### Global bindings file

Move the `bindings:`, `object_bindings:`, `alerts:` and `room_status:` blocks into a JSON file and point `bindings_file` at it. Every card using that floorplan, including cards limited with `rooms`, then shares the same entity assignments. Card entries override file entries (placement bindings by placement ID, object bindings by object ID and field, alerts by entity, room status by room). A missing or invalid file logs a console warning and the card carries on with its own configuration.

For in-Home-Assistant editing, install the companion integration from `custom_components/ha_3d_floormap` (copy it to `/config/custom_components/ha_3d_floormap`, restart Home Assistant, then add **Three Floorplan Card** from **Settings → Devices & services → Add integration**). The integration keeps the shared JSON in Home Assistant storage and exposes an authenticated read command and an admin-only save command; it never writes arbitrary filesystem paths. Set `bindings_store: true` on cards that should use this shared store instead of `bindings_file`. In the card editor, open **Edit shared bindings in Home Assistant storage** and load the latest document before editing or saving; a new store loads as `{}`. The placement-binding controls let you assign entities visually or import the current card's placement bindings. Import merges by placement ID: card values replace matching shared bindings while unrelated shared bindings are preserved. **Advanced shared JSON** remains available for object bindings, alerts, room status, and other edits. Saves use revisions to detect concurrent edits; reload before retrying a conflict. The editor can also download a JSON backup. Cards load shared data when initialized, so reload cards after saving to apply updates. Per-card bindings still take precedence over shared values.

The card repository remains a HACS **Dashboard** repository. For HACS-managed integration installation, publish `custom_components/ha_3d_floormap` as a separate companion HACS **Integration** repository; the HACS category for this card repository should not be changed. Until that companion repository is published, install the integration manually as above. `bindings_store` and `bindings_file` are mutually exclusive.

Object behavior and presentation settings stay with each object in the floorplan JSON; entity IDs can be assigned later in the card editor. The Lovelace editor saves those assignments under the card's `object_bindings`; for reuse across cards, move that same section to the shared bindings JSON file. The editor offers status, appliance-door, remaining-time and program entities, plus configurable popup actions. For example:

```json
{
  "object_bindings": {
    "dining-dishwasher": {
      "entity": "sensor.dishwasher_program_status",
      "door_entity": "binary_sensor.dishwasher_door",
      "remaining_entity": "sensor.dishwasher_time_remaining",
      "program_entity": "select.dishwasher_program",
      "actions": [
        {
          "label": "Start",
          "service": "button.press",
          "entity": "button.dishwasher_start"
        },
        {
          "label": "Stop",
          "service": "button.press",
          "entity": "button.dishwasher_stop"
        }
      ]
    }
  }
}
```

The floorplan can omit the entity IDs while retaining the behavior details:

```json
{
  "id": "dining-dishwasher",
  "type": "dishwasher",
  "roomId": "kitchen",
  "position": [3.2, 1.2],
  "status": {
    "activeWhen": { "states": ["running", "washing", "drying"] },
    "remaining": { "kind": "duration", "unit": "min", "total": 120 },
    "door": { "openWhen": ["on", "open"] }
  },
  "indicator": "bar"
}
```

Clicking an object with a configured program selector or popup action opens an appliance-controls panel. Selecting a program calls `select.select_option` or `input_select.select_option`; it does not start the appliance. Action buttons call the configured `domain.service` for the configured entity only after the user presses the button. The editor supports one target entity per action; actions requiring extra service data must currently be exposed through a Home Assistant script or button entity. Objects without popup controls retain the existing behavior: clicking opens more-info for the status entity.

In the floorplan JSON, define `status.activeWhen` for the appliance's running states and `status.remaining.kind` (and optional `unit`, `attribute`, and `total`) to describe its remaining-time source. The card binding supplies `remaining_entity`. Remaining-time and entity-backed total sources are optional: if Home Assistant removes one or marks it unavailable, the card omits the time/progress indicator without showing a card-wide entity error. A status entity is needed for status and progress displays, but not for popup controls. When an object has a remaining-time indicator, a transition from active to inactive shows a clickable ready badge until acknowledged; opening its configured door also acknowledges it. Set `status.confirmFinished: false` to disable this behavior, or `true` to enable it for an object without a remaining-time indicator. If the status sensor reports a distinct completion state, list it in `status.finishedWhen` so the ready badge can also be restored after a card reload or when the card was not open during completion. The pending badge is stored in this browser so it survives a card reload. The door entity defaults to `on`/`open` = open and other available states = closed; optionally set `status.door.openWhen` in the floorplan to customize open states. A configured door is drawn as a generic moving panel: the dishwasher door folds down 20 degrees to indicate it is ajar, while other object doors swing to the side. A sensor-configured dishwasher gets a lightweight hollow interior, and the dishwasher door handle moves with the panel instead of remaining on the body. The panel animates when its sensor changes state and opens its Home Assistant more-info dialog when clicked.

Door/window contact bindings also get a small status pin just above the wall: green means closed, red means open, and grey means unavailable. Clicking the pin opens more-info for the bound contact. For tilt-turn windows, the pin follows the open contact when present, otherwise the tilt contact.

## Scope and limitations

- The card supports hinged, pocket-sliding, sliding-glass, and double doors; fixed, tilt, and sliding windows; contact-driven openings and cover-position roller blinds; environmental sensor value badges; light state display; presence/motion sensor coverage and optional reported-position markers; optional sun/moon compass artwork and sun-driven scene lighting; configured light/switch/input_boolean toggles; more-info; and entity-driven alert effects.
- Automated browser smoke tests run with Playwright, and CI validates the built HACS dashboard bundle and repository metadata.
- A graphical YAML configuration editor and HACS publication of the companion integration repository are not yet included.
- The initial supported floorplan schema is `2.x`; malformed configurations and failed floorplan requests are shown in the card rather than leaving a blank canvas.
- Home Assistant automations remain responsible for deciding whether events constitute warnings or alarms.
