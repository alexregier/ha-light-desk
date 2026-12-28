# Light desk

Follows the music in Music Assistant and shows the light show on a virtual stage. Nothing is sent to real lights yet.

## How it works

The add-on joins Music Assistant as a silent player called "Light desk". It receives the same audio as your speaker, a few seconds before you hear it, and finds tempo, beats and song parts.

The light is computed in the add-on, so it keeps running when no page is open. Presets, fixtures, songs and live settings are shared by all devices and saved in the add-on. What you hold down (pads, blinder) ends by itself when a device loses the connection. "Preview" on the Presets screen is only visible on your own device.

It needs a 64-bit system (Raspberry Pi 4 or 5 recommended).

## Setup

1. Start the add-on. In Music Assistant, "Light desk" appears under Settings, Players.
2. Create a group player with your Sonos speaker and "Light desk". The speaker needs AirPlay support.
3. Add the Spotify Connect plugin and link it to that group. Pick the group as the target in the Spotify app.
4. Open "Light desk" in the Home Assistant sidebar and play a song.

## Saving power

- The power button at the top turns everything off for all devices: the player leaves Music Assistant, nothing is analysed and no light is computed. Only the small page server stays, so you can turn it on again. The setting survives a restart.
- Without music and open pages the light engine goes to sleep after 10 minutes and wakes up by itself.
- To free the memory too, stop the add-on in Home Assistant. An automation can do that with the add-on start and stop actions.

## Room limits

Under Setup, Limits, every lamp has an area with four corners, drawn as seen from above: the wall behind the lamps at the top, the audience at the bottom. Drag the corners, the light follows. The beam then stays inside. Beyond the dashed circle it points up.

First tap corner 1. If the light does not go to the back left, the lamp hangs turned or mirrored: use "Turn 90°" or "Mirror" until it does. To save time, set one lamp, copy its area to the others, then pick each one and move its "Whole area" until the beams meet. "Show other fixtures" lights the same corner with all of them. "Movement area" under Effects narrows it live.

## Song parts

- **Calm:** intro, quiet verse, break. Little light, slow.
- **Verse:** steady, medium light with rhythm.
- **Build:** the sound rises towards a peak, and so does the light. Many rock songs have none.
- **Peak:** chorus or drop. Everything opens.
- **Bridge:** the odd one out before the last peak. One kind of lamp, second color.
- **Outro:** the light goes down.

The first time a song plays, the add-on listens and guesses the parts as they come. It judges everything heard so far again every two seconds, so earlier parts may still change. It notes the loudness and judges the whole song afterwards. From then on all parts are known in advance. It needs songs with a known length between 20 seconds and 20 minutes, not radio streams.

Under Song, Parts, you can pick a part, change what it is, move its start, join it or begin a new one at the current moment. What you set always wins. The limits between calm, verse and peak for all other songs also follow your corrections.

## Options

- `online_mood`: asks reccobeats.com, and api.deezer.com if it is not found there, for mood and energy of a song. Only artist and title are sent. On by default.
- `online_lyrics`: asks lrclib.net for time-stamped lyrics to find the chorus. Artist, title and length of the song are sent. Only times are kept, never the text. On by default.

- `player_name`: name shown in Music Assistant.
- `sendspin_port`: change it if the log says the port is in use.
- `lan_access`: also open the page at `http://<home assistant>:8899` for everyone in your network. Off by default.

## If something is wrong

- **Player does not appear:** look at the add-on log. Home Assistant and Music Assistant must be on the same network, and Music Assistant should be version 2.11 or newer.
- **Light is early or late:** under Setup, General, play a song with a clear drum, turn on "Flash on every beat" and move "Light timing" until flash and drum are one.
- **Nothing is playing:** music must go to the group, not to the Sonos speaker directly.
