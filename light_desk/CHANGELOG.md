# Changelog

## 0.9.1

- Steadier beat: some songs were in time, then confused for a few seconds, then right again. The tempo was mixed up with two thirds or four fifths of it for a moment. Now the eighths and more of the song decide, and a fill or a break no longer moves a beat that was right before. Real changes of tempo are still followed within about 5 to 10 seconds.
- "Bloom" is used much less, in about one of eight looks of a peak instead of one of three. In some of them the light now opens with the beat instead of once per bar.
- The biggest peak of a song no longer always opens from the middle. It opens the way that belongs to the song, and more songs run through the row or hit at once.
- Buttons light up for a moment when you tap them.
- Beats remembered by 0.8 and 0.9 are learned again, as some have the wrong tempo. Parts, colors and everything else of your songs stay.

## 0.9.0

- Real lamps: the light can now be sent to a DMX box in the network (Art-Net), for example an ESP32 with LuxDMX. Setup, DMX finds boxes by itself and shows if yours answers. Off until you turn it on.
- Test a fixture: one lamp stands still, all others are dark, and you move its channels one by one. Shows if the profile fits the lamp.
- The lamps go dark when you turn the output or the desk off, when the add-on stops, and after 10 minutes without music and open pages.
- When a band comes in after a quiet part, the light no longer stays dark for a moment if only the outer lamps are in use.

## 0.8.0

- Follows the drums that are really played: looks with "Beat pulse" now light up with kick and snare instead of on every beat. If both kinds of lamps pulse, kicks belong to the spots and snares to the washes. The name of the look then says "Kick and snare". Without drums it pulses with the beat as before.
- The beat is right more often: fast songs were sometimes followed half a beat off. Snares now tell the beat from the middle between two.
- Remembers the beats of a song. After one play they are right from the first second, also in a quiet intro. Songs learned before need one more play for this.

## 0.7.0

- Peaks open: the light bursts from the middle outwards ("bloom"), runs through the row, or hits all at once, depending on the song. Only where the music really jumps, which is measured. The biggest peak always blooms, and the heads gather in the dark right before it. A band that comes in loudly after a quiet part gets this too.
- Much more variety: songs of one style got nearly the same effects, for example every indie peak had the same dimmer and gobo. Now each song picks from all effects that fit it well. Songs you know will look different, their colors and parts stay.
- New dimmer effect "Bloom": light opens from the middle once per bar.
- Inner and outer lamps: quieter parts of a song may light only the inner half of the row, sometimes only the outer lamps. A build opens the row, a peak always starts with all lamps.
- Patterns through the whole row: in builds and in later looks of a peak, one pattern can run through all lamps instead of through spots and washes separately.
- New dimmer effect "Rolling wave": a wide crest of light that travels along the row.
- Presets, Dimmer: choose which lamps are lit (all, inner, outer) and whether the pattern runs through each kind alone or through all lamps in one row.
- "Fits" and "Doesn't fit" also learn whether you like these.
- Song, Overview shows where they are used.

## 0.6.2

- Song, Parts: tap a part and the stage shows its light in a loop, without playing the song. Only on this screen, the lamps go on with the music.
- Song library: a button next to the song name lists all learned songs. Pick one to see and change its parts, colors and character while it does not play. Songs whose parts may well be wrong are marked as unsure.
- Light in breaks: when the music stops, the lamps fade to a calm light. Brightness and color are under Setup, General.
- Setup, General: shows how many songs are in the library, and that Home Assistant backs them up.
- The backup text is now only your setup: presets, fixtures, movement area and brightness, and new also light timing, intensity and effects. What belongs to songs is no longer in it. Older backups can still be loaded completely.

## 0.6.1

- Characters to choose from: indie, rock and punk. The left end of "Acoustic" is now called "amplified", because electric guitars belong there too.
- Each character slider says what it does.
- A part keeps its look as long as it sounds the same. Before, the look changed every 4 to 16 bars. Within a part it now changes only where the sound changes for good, for example when the drums come in. This needs one full play of the song.
- Short moments that stand out are shown inside the same look: nearly dark while the band pauses, more light for a single loud hit. Works from the first play on.
- While a new song is measured, its looks only change with the next part, not in the middle of one.
- Song, Parts: "Wrong, judge it again" empties a part. The automatic fills it again at once, but not with the same answer, and remembers that for the next time.
- Song, Parts: "Split" divides a part at any place. Both sides keep their kind until you change one, and the automatic leaves them alone.
- Fixed: "A new part begins right now" and other changes to the current part were undone after a moment while a song played for the first time. They now hold until the next part begins.
- More color themes to choose from for songs whose mood is known.

## 0.6.0

- Everything learned about songs so far is reset once, corrected parts too. Presets, fixtures, colors you chose and ratings stay.
- Song parts are far calmer and correct themselves: every two seconds everything heard so far is judged again, also what is already over. Parts of a few seconds join their neighbour.
- Songs that fade into each other no longer spoil the end and the start. The length of the overlap is found out by itself.
- A build is only where the sound really rises. Rock that jumps into its chorus has none.
- Lamps that are dark stay where they are, and go to their next position shortly before they are needed.
- Limits are simple now: pan min, pan max, tilt min and tilt max per lamp, and the lamp shows each one live. This replaces the four corners.
- Finds the chorus by what comes back in the sound, for songs without time-stamped lyrics. Helps most when verse and chorus are about equally loud. Works after the first full play.
- Mood, energy, groove and acoustic come from reccobeats.com if it knows the song, with help from Deezer. So colors fit happy and sad songs, and a new song has its colors after a moment. Can be turned off with the option `online_mood`.

## 0.5.1

- Song, Parts: "Forget this song" deletes everything known about a song, and it is learned again.

## 0.5.0

- Remembers how songs are built. After the first full play every peak is known in advance, so builds aim at it and the biggest peak gets the most light.
- The song line is shown for Music Assistant too, with the current position.
- Song, Parts: see and correct the parts by hand. Your corrections also improve the judgement of all other songs.
- Finds the chorus with time-stamped lyrics from lrclib.net, already the first time a song plays. Only times are stored, no text. Can be turned off with the option `online_lyrics`.
- Finds the first beat of the bar, and light changes land on it. Can be corrected with "This is beat one".
- 16 more color themes, and a much wider choice: a playlist no longer stays in the same few colors. Songs heard before get a new color once.
- Two more song parts: verse, steady with some rhythm, and bridge, one kind of lamp in the second color as a contrast before the last peak. Build now only leads up to a peak.
- Song, Overview: everything the automatic show has chosen for a song, and what runs right now.
- Setup, Profile: how long a spot stays dark while its color or gobo wheel turns. New: also dark at a gobo change. A test shows which value fits.

## 0.4.4

- Room limits may point to walls and above horizontal. The map shows where up begins.
- Copy the limits of one fixture to all spots, all washes or all fixtures, then move, tip or turn the whole area of each one.
- "Show other fixtures" lights the same corner with every fixture that has limits.
- The virtual stage shows beams with saved limits where they really point.

## 0.4.3

- Auto works more like a concert: every peak opens with the look of the song and grows from one to the next, beams gather before a peak, quiet parts do not flash, and never two busy patterns at once.
- Often only the spots or only the washes move while the others hold their position. Everything moves together at big moments.
- Auto no longer lights all lamps all the time. Soft songs and parts may use only the washes, hard and sparse ones only the spots. Peaks start with everything.
- "Fits" and "Doesn't fit" also learn which lamps you like.

## 0.4.2

- Heads no longer turn on the spot. Circles stay to one side of the point straight below a lamp, other movements cross it with tilt alone.
- A song keeps its colors from start to end. A new song starts in warm white until it has been measured, the next time it starts in its colors.
- Setup, General: "Flash on every beat" helps to set the light timing.

## 0.4.1

- Installs and updates much faster: the finished app is downloaded instead of built on your device.

## 0.4.0

- First version for testing. Follows Music Assistant and shows the light on a virtual stage. Nothing is sent to real lights yet.
