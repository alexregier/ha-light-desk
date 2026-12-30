# Light desk

A light desk for moving heads that follows the music from Music Assistant, as a Home Assistant app (formerly add-on). It shows the light on a virtual stage and sends it to DMX lamps over the network (Art-Net).

## Install

1. In Home Assistant, open Settings, Apps, Install app. In versions before 2026.2 this is Settings, Add-ons, Add-on Store.
2. Open the menu at the top right, Repositories, and add `https://github.com/alexregier/ha-light-desk`.
3. Install "Light desk", start it and turn on "Show in sidebar".

Setup and help: [light_desk/DOCS.md](light_desk/DOCS.md)

## Files

- `light_desk/bridge.py`: joins Music Assistant, serves the page
- `light_desk/analyzer.py`: finds tempo, beats and song parts while the music plays
- `light_desk/songs.py`: remembers songs and learns from corrections
- `light_desk/repeats.py`: finds the chorus by what comes back in the sound
- `light_desk/mood.py`: mood and energy from a catalog
- `light_desk/lyrics.py`: finds the chorus with time-stamped lyrics
- `light_desk/server.js`: computes the light, shares its code with the page in `light_desk/www`
- `light_desk/artnet.js`: sends the light to a DMX box and finds such boxes
- `tests`: run `node tests/engine.js`, `node tests/aim.js`, `node tests/artnet.js`, `python tests/edge.py`, `python tests/power.py` and `python tests/devices.py` (needs Playwright). The Python tests need `aiosendspin[server]`

## Release

1. Raise `version` in `light_desk/config.yaml` and `VERSION` in `light_desk/bridge.py`, and add a section to the changelog.
2. Commit, then push to the branch `release`: `git push origin main:release`. GitHub tests, builds and publishes the image.
3. When that is green, push `main`. Home Assistant then offers the update.
