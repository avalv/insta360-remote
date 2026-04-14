# Insta360 Remote for Suunto

A SuuntoPlus app that turns a Suunto watch into a BLE remote control for the
Insta360 X4 camera. Runs as a sport-app overlay during workouts: use the watch
buttons to start/stop recording, take photos, cycle camera modes, and drop
highlight tags without touching the camera.

Tested on **Suunto Vertical 2** paired with **Insta360 X4**.

## Features

- Start / stop video recording
- 5-second photo timer with shutter
- Cycle through 4 modes: VIDEO, PHOTO, HDR VIDEO, HDR PHOTO
- Drop a highlight tag while recording (long-press)
- Live recording duration display
- Camera connection indicator
- Automatic reconnect on disconnect

## Controls

| Button         | Mode                    | Action                    |
| -------------- | ----------------------- | ------------------------- |
| UP (short)     | Video mode              | Start recording           |
| UP (short)     | Photo mode              | Start 5-second timer      |
| UP (long)      | Recording               | Drop highlight tag        |
| UP (long)      | Idle                    | Cycle mode                |
| DOWN (short)   | Recording               | Stop recording            |
| DOWN (short)   | Photo timer running     | Cancel timer              |

## Project Structure

```
manifest.json   App metadata (type, outputs, template)
main.js         All runtime logic (state machine, BLE, UI)
t.html          Watch UI template
CLAUDE.md       Notes for AI-assisted development
```

Three source files at the root, as required by SuuntoPlus apps.

## Build & Deploy

This project uses the **SuuntoPlus Editor** VS Code extension. There is no
npm / node build system.

1. Install the SuuntoPlus Editor extension in VS Code.
2. Open this folder.
3. `SuuntoPlus: Build App` — build locally.
4. `SuuntoPlus: Simulator` — run in the built-in simulator.
5. `SuuntoPlus: Deploy to Watch` — flash a connected Suunto watch.

## How It Works

The app speaks the Insta360 BLE protocol directly over GATT:

- Service `0xBE80`
- Write characteristic `0xBE81`
- Notify characteristic `0xBE82`

On launch it connects, registers the two characteristics, enables
notifications, sends a standby wake-up packet, then sits in a ready state
waiting for button events. Commands are chunked into 20-byte BLE writes and
sent as `APPLY + action` bursts. Camera mode and recording state are tracked
by parsing notification payloads from the camera.

The BLE protocol was reverse-engineered from the Garmin Connect IQ Insta360
remote app and verified with `nRF Connect` packet captures against a real X4.

## Notes

- SuuntoPlus apps run on a very constrained JS runtime — no ES6, no `let` /
  `const`, no arrow functions in some contexts. Code style reflects that.
- UUIDs for `appConn.regUuid` must be passed in the 2-byte SIG form, not
  expanded to 128 bits, despite what the SuuntoPlus docs examples suggest.
  This is verified empirically on Suunto Vertical 2.
- The 20-byte BLE write limit forces chunking of the longer commands
  (e.g. the highlight-tag packet).

## Disclaimer

This is an unofficial, community-built app. Not affiliated with Suunto or
Insta360. Use at your own risk. The BLE protocol may change with camera
firmware updates.

## License

MIT
