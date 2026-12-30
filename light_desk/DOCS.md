# Light desk

Follows the music in Music Assistant, shows the light show on a virtual stage and sends it to DMX lamps.

## How it works

The add-on joins Music Assistant as a silent player called "Light desk". It receives the same audio as your speaker, a few seconds before you hear it, and finds tempo, beats and song parts.

The light is computed in the add-on, so it keeps running when no page is open. Presets, fixtures, songs and live settings are shared by all devices and saved in the add-on. What you hold down (pads, blinder) ends by itself when a device loses the connection. "Preview" on the Presets screen is only visible on your own device.

It needs a 64-bit system (Raspberry Pi 4 or 5 recommended).

## Setup

1. Start the add-on. In Music Assistant, "Light desk" appears under Settings, Players.
2. Create a group player with your Sonos speaker and "Light desk". The speaker needs AirPlay support.
3. Add the Spotify Connect plugin and link it to that group. Pick the group as the target in the Spotify app.
4. Open "Light desk" in the Home Assistant sidebar and play a song.

## Real lamps

You need a box that turns Art-Net from the network into DMX, for example an ESP32 with the LuxDMX firmware. Any other Art-Net box works too.

1. Bring the box into your network, set it to Art-Net and give it a fixed address in your router.
2. Set the DMX address of every lamp as shown under Setup, Fixtures.
3. Open Setup, DMX. Boxes in your network appear by themselves. Tap yours, or enter its address. Universe 0 is the first one.
4. Tap "Send light to the lamps".
5. Pick each lamp under "Test a fixture" and move its channels. If a channel does something else than its name says, correct it under Setup, Profile.

Without music the lamps show the light in breaks. After 10 minutes without music and open pages they go dark, and with the next song they come back.

If the add-on crashes or the Wi-Fi fails, most boxes keep the last light. LuxDMX has a setting for signal loss: choose blackout there, so the lamps go dark after a few seconds.

## Saving power

- The power button at the top turns everything off for all devices: the player leaves Music Assistant, nothing is analysed and no light is computed. Only the small page server stays, so you can turn it on again. The setting survives a restart.
- Without music and open pages the light engine goes to sleep after 10 minutes and wakes up by itself. The lamps are dark in between.
- To free the memory too, stop the add-on in Home Assistant. An automation can do that with the add-on start and stop actions.

## Room limits

Under Setup, Limits, set pan min, pan max, tilt min and tilt max for each lamp. While you move a slider, the lamp goes to that limit. All movements then run between them. Copy the limits to all spots, all washes or all lamps and adjust single ones. "Show other fixtures" sends them to the same limit, "Run along the edge" shows the whole area.

Without limits a lamp uses a square on the floor below it. If a lamp moves the wrong way, use "Invert pan" or "Invert tilt" under Fixtures.

"Movement area" under Effects narrows it live.

## Song parts

- **Calm:** intro, quiet verse, break. Little light, slow.
- **Verse:** steady, medium light with rhythm.
- **Build:** the sound rises towards a peak, and so does the light. Many rock songs have none.
- **Peak:** chorus or drop. Everything opens.
- **Bridge:** the odd one out before the last peak. One kind of lamp, second color.
- **Outro:** the light goes down.

The first time a song plays, the add-on listens and guesses the parts as they come. It judges everything heard so far again every two seconds, so earlier parts may still change. It notes the loudness and judges the whole song afterwards. From then on all parts are known in advance. It needs songs with a known length between 20 seconds and 20 minutes, not radio streams.

Under Song, Parts, you can pick a part, change what it is, move its start, join it, split it anywhere or begin a new one at the current moment. What you set always wins. If a part is wrong and you do not know what is right, "Wrong, judge it again" empties it: the add-on fills it again at once, but not with the same answer.

A part keeps its look as long as it sounds the same. The look only changes within a part where the sound changes for good, which is known from the second play on. A pause of the band or a single loud hit is shown for a moment inside the same look.

The limits between calm, verse and peak for all other songs also follow your corrections.

## Inner lamps, outer lamps, whole row

Calm parts, verses, builds and outros may use only the inner half of the row or only the outer lamps. A build opens it before its end, and a peak always starts with all lamps. In builds and later looks of a peak, one pattern may run through all lamps as one row. Song, Overview shows where this happens. If you choose a dimmer effect by hand under Effects, all lamps are used.

For your own presets, both are under Presets, Dimmer. This needs at least four lamps, in the order in which they hang.

## How a peak opens

When the music clearly gets louder at the start of a peak, or the bass comes in, the light opens from the middle outwards, runs through the row or hits all at once. Song, Overview says which one belongs to the song. If the music hardly changes there, the look just starts.

## Beats and drums

Looks with "Beat pulse" follow the kick and the snare that are really played. If both kinds of lamps pulse, kicks light the spots and snares the washes. Where no drums play, and if you choose a speed or offset by hand, they pulse with the beat. Very fast drums are thinned out, so nothing flashes more than about four times a second.

After one play of at least 40 percent of a song its beats are remembered and right from the start the next time. This needs a steady tempo, some live recordings have none. If the count is off, use "This is beat one".

## Song library

The list button next to the song name shows every learned song. Pick one to look at its parts, colors and character and to change them, also while something else plays. The stage then shows this song on your screen only. "Unsure" marks songs whose parts could easily be wrong: one part fills nearly everything, or slightly different limits would give other parts.

Tap a part under Song, Parts to see its light in a loop, without playing the song.

## Light in breaks

When the music stops, the lamps fade to a calm light. Brightness and color are under Setup, General. Zero is dark.

## Backup

The backups of Home Assistant contain everything, also all learned songs. Under Setup, General you see how many songs that are, and you can copy your setup without the songs as text.

## Options

- `online_mood`: asks reccobeats.com, and api.deezer.com if it is not found there, for mood and energy of a song. Only artist and title are sent. On by default.
- `online_lyrics`: asks lrclib.net for time-stamped lyrics to find the chorus. Artist, title and length of the song are sent. Only times are kept, never the text. On by default.

- `player_name`: name shown in Music Assistant.
- `sendspin_port`: change it if the log says the port is in use.
- `lan_access`: also open the page at `http://<home assistant>:8899` for everyone in your network. Off by default.

## If something is wrong

- **Player does not appear:** look at the add-on log. Home Assistant and Music Assistant must be on the same network, and Music Assistant should be version 2.11 or newer.
- **Lamps stay dark:** Setup, DMX says if the box answers. If it does, use "Test a fixture" and compare the DMX address of the lamp. If boxes are not found, enter the address: some routers do not pass on the search from cable to Wi-Fi.
- **Light is early or late:** under Setup, General, play a song with a clear drum, turn on "Flash on every beat" and move "Light timing" until flash and drum are one.
- **Nothing is playing:** music must go to the group, not to the Sonos speaker directly.
