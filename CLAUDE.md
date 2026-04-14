# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is a **SuuntoPlus app** — a custom application for Suunto watches built using the SuuntoPlus Editor VS Code extension. Specifically, it's a BLE remote control app for the Insta360 X4 camera, intended to run during workouts.

The app is of type `"feature"` with `"usage": "workout"`, meaning it runs as a sport app overlay during exercises. It uses button inputs (up/down physical watch buttons) to send events that trigger actions on the Insta360 camera via BLE.

## Development Environment

- **SuuntoPlus Editor**: VS Code extension required for building, simulating, and deploying
- **Build**: Run `SuuntoPlus: Deploy to Watch` or `Build SuuntoPlus App` from the VS Code Command Palette (Ctrl+Shift+P / Cmd+Shift+P)
- **Test**: Use the built-in SuuntoPlus Simulator in VS Code (accessible from SuuntoPlus Apps view)
- **Deploy**: Connect a Suunto watch via USB or Bluetooth, then use `SuuntoPlus: Deploy to Watch`

There is no npm/node build system, linting, or test runner — all build/test/deploy is done through the VS Code extension.

## App Structure

The app consists of exactly three files at the root:

- **`manifest.json`** — App metadata and configuration. Defines app name, type, templates, and output variables. The `"out"` array declares variables the watch system can read (e.g. `"con"` for connection status, `"status"` for display).
- **`main.js`** — All application logic. Must export specific callback functions that the watch runtime calls.
- **`t.html`** — UI template rendered on the watch display. Uses a custom XML-like markup (`<uiView>`, `<pushButton>`, `<eval>`, `<:if>`) — not standard HTML.

## Key Runtime Callbacks (main.js)

The watch system calls these functions — they are the app's lifecycle:

- `onLoad(input, output)` — Called once when app loads; initialize state here
- `evaluate(input, output)` — Called ~1x/second; main loop for state machine logic and updating outputs
- `onEvent(input, output, eventId)` — Called when a button press fires (via `pushButton` in HTML template)
- `getUserInterface(input, output)` — Returns `{ template: "t" }` to select which HTML template to display
- `onExerciseStart()`, `onExercisePause()`, `onExerciseContinue()`, `onLap()` — Exercise lifecycle hooks

## Watch UI Template Conventions (t.html)

- Root element must be `<uiView>`
- `<pushButton name="up|down" onClick="...">` maps physical watch buttons to events
- Button events use: `$.put('/Zapp/{zapp_index}/Event', <eventId>, null, 'int32')` or the shorter `.put(Zapp[ZappZappindex]Event, <id>, null, int32)` syntax
- `setText("elementId", "value")` updates text content of elements by ID from main.js
- CSS classes like `sp-d-l`, `f-num`, `sp-t-m` are watch-specific styling (display sizes, fonts)

## BLE Device Apps

For BLE communication (this app's goal), the key patterns from the BLE template:

- App type must be `"device"` in manifest.json (current manifest says `"feature"` — may need changing for BLE)
- BLE uses `appConn` system object: `appConn.connect()`, `appConn.regUuid()`, `appConn.enaCharNotf()`, `appConn.writeChar()`, `appConn.readChar()`
- BLE connection/characteristic setup goes in `ext*.js` files (filenames **must** start with `ext`)
- `ext*.js` files are loaded dynamically via `evalFile('{file_path}/ext1.js')` to save memory
- BLE event codes: 100=Connected, 101=Disconnected, 102=ReadDone, 104=WriteDone, 106=Notification, 107=UUIDs Registered, 109=ConfigDone
- UUIDs are specified in **little-endian** byte arrays
- The `"con"` output variable controls the "Searching" UI overlay — set to 1 to dismiss it after connection
- State machine pattern is standard: use `evaluate()` to drive transitions, BLE event handler to advance states

## Constraints

- Very limited memory on watch — remove unnecessary code, load BLE setup from separate `ext*.js` files
- No ES6+ features — use `var`, not `let`/`const`; no arrow functions in some contexts
- Max BLE write message length: 20 bytes
- `docs/` contains the SuuntoPlus Editor extension documentation, examples, and templates — treat as read-only reference
