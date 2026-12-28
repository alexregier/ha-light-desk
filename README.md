# Light desk

A light desk for moving heads that follows the music from Music Assistant, as a Home Assistant app (formerly add-on). It shows the light on a virtual stage. Nothing is sent to real lights yet.

## Install

1. In Home Assistant, open Settings, Apps, Install app. In versions before 2026.2 this is Settings, Add-ons, Add-on Store.
2. Open the menu at the top right, Repositories, and add `https://github.com/alexregier/ha-light-desk`.
3. Install "Light desk", start it and turn on "Show in sidebar". The first build takes a few minutes on a Raspberry Pi.

Setup and help: [light_desk/DOCS.md](light_desk/DOCS.md)

## Files

- `light_desk/bridge.py`: joins Music Assistant, serves the page
- `light_desk/analyzer.py`: finds tempo, beats and song parts
- `light_desk/server.js`: computes the light, shares its code with the page in `light_desk/www`
- `tests`: run `node tests/engine.js`, `node tests/aim.js`, `python tests/edge.py`, `python tests/power.py` and `python tests/devices.py` (needs Playwright). The Python tests need `aiosendspin[server]`

For a new version, raise `version` in `light_desk/config.yaml` and `VERSION` in `light_desk/bridge.py` and add a line to the changelog. Home Assistant then offers the update.
