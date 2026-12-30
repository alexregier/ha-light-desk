"""Light desk bridge: joins Music Assistant as a silent Sendspin player and feeds the light desk."""

from __future__ import annotations

import asyncio
import ipaddress
import json
import logging
import os
import signal
import time
from asyncio.subprocess import PIPE
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path
from urllib.parse import urlsplit

import mood
import numpy as np
from aiohttp import ClientSession, WSMsgType, web
from aiosendspin.client.client import SendspinClient
from aiosendspin.client.listener import ClientListener
from aiosendspin.models.core import DeviceInfo
from aiosendspin.models.player import ClientHelloPlayerSupport, SupportedAudioFormat
from aiosendspin.models.types import AudioCodec, PlayerCommand, Roles
from aiosendspin.models.visualizer import ClientHelloVisualizerSupport, VisualizerStatePayload
from aiosendspin.noise.keys import Identity
from aiosendspin.noise.trust_store import FileClientPairingStore

from analyzer import Analyzer
from grid import count_from
from lyrics import look_up
from songs import CALM, PEAK, Library, Listener

log = logging.getLogger("light_desk")
DATA = Path(os.environ.get("LIGHT_DESK_DATA", "/data"))
VERSION = "0.9.0"  # as in config.yaml
SLEEP_AFTER = float(os.environ.get("LIGHT_DESK_SLEEP", "600"))  # seconds without music and open pages
WWW = Path(__file__).parent / "www"
FORMATS = [SupportedAudioFormat(codec=AudioCodec.PCM, channels=2, sample_rate=r, bit_depth=16) for r in (48000, 44100)]


def options() -> dict:
    try:
        return json.loads((DATA / "options.json").read_text())
    except (OSError, ValueError):
        return {}


def write_safely(path: Path, data: bytes) -> None:
    """Never leaves half a file, also when the power goes off."""
    new = path.with_suffix(".new")
    with new.open("wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    new.chmod(0o600)
    new.replace(path)


def identity() -> Identity:
    """The same identity after every restart, so Music Assistant recognizes the player."""
    path = DATA / "identity.key"
    try:
        return Identity.from_private_bytes(path.read_bytes())
    except FileNotFoundError:
        pass
    except Exception:
        log.exception("identity.key is damaged. Music Assistant will see a new player.")
    new = Identity.generate()
    write_safely(path, new.private_bytes)
    return new


class Page:
    """An open page. A slow one gets only the newest music state and never holds up the others."""

    def __init__(self, ws: web.WebSocketResponse) -> None:
        self.ws, self.queue, self.music, self.news = ws, deque(), "", asyncio.Event()

    def send(self, text: str, music: bool = False) -> None:
        if music:
            self.music = text
        else:
            self.queue.append(text)
        self.news.set()

    async def writer(self) -> None:
        try:
            while not self.ws.closed and len(self.queue) < 200:
                await self.news.wait()
                self.news.clear()
                while self.queue:
                    await asyncio.wait_for(self.ws.send_str(self.queue.popleft()), 10)
                if self.music:
                    text, self.music = self.music, ""
                    await asyncio.wait_for(self.ws.send_str(text), 10)
        except (ConnectionError, TimeoutError, RuntimeError):
            pass
        await self.ws.close()  # the page connects again by itself


class Bridge:
    def __init__(self) -> None:
        self.opt = options()
        self.name = self.opt.get("player_name") or "Light desk"
        self.on = not (DATA / "off").exists()
        self.client: SendspinClient | None = None
        self.listener: ClientListener | None = None
        self.analyzer = Analyzer()
        self.playing = False
        self.offset = 0.0  # light timing in seconds, set on the page
        self.song = {"title": "", "artist": ""}
        self.pending: tuple[float, dict] | None = None
        self.progress: dict = {}  # where the announced song will be, comes with its title
        self.slow = ThreadPoolExecutor(1)  # judging a long song takes a while on a small computer
        old = DATA / "songs"  # notes from before 0.6.0, found with a method that made too many parts
        if old.exists() and not (DATA / "songs-before-0.6").exists():
            old.rename(DATA / "songs-before-0.6")
            log.info("Songs are learned again from now on")
        self.ear = Listener(Library(DATA / "learned", write_safely), self.slow.submit)
        self.online = self.opt.get("online_lyrics", True) is not False
        self.asking: asyncio.Task | None = None
        self.moody = self.opt.get("online_mood", True) is not False
        self.told = -1  # version of the song picture the pages have
        self.pages: dict[str, Page] = {}
        self.count = 0
        self.engine: asyncio.subprocess.Process | None = None
        self.wanted = asyncio.Event()  # the light engine should run
        self.last_use = time.monotonic()
        self.switching = asyncio.Lock()

    async def start(self) -> None:
        store = await FileClientPairingStore.open(DATA / "pairing.json")
        # Guest access: Music Assistant may use this player without a pairing step.
        await store.store_pairing_config(replace(await store.get_pairing_config(), unpaired_access_enabled=True))
        me = identity()
        self.client = c = SendspinClient(
            identity=me, client_name=self.name, roles=[Roles.PLAYER, Roles.METADATA, Roles.VISUALIZER], pairing_store=store,
            device_info=DeviceInfo(product_name="Light desk", manufacturer="DIY", software_version=VERSION),
            player_support=ClientHelloPlayerSupport(supported_formats=FORMATS, buffer_capacity=2_000_000, supported_commands=[]),
            state_supported_commands=[PlayerCommand.VOLUME, PlayerCommand.MUTE],
            visualizer_support=ClientHelloVisualizerSupport(buffer_capacity=200_000),
            visualizer_state=VisualizerStatePayload(types=["beat"], rate_max=10),
        )
        c.add_audio_chunk_listener(self.on_audio)
        c.add_visualizer_listener(self.on_beats)
        c.add_scheduled_metadata_listener(self.on_metadata)
        c.add_metadata_listener(self.on_metadata)
        c.add_stream_start_listener(lambda _m: setattr(self, "playing", True))
        c.add_stream_end_listener(self.on_end)
        c.add_stream_clear_listener(self.on_clear)
        c.add_disconnect_listener(self.stopped)
        c.add_server_command_listener(self.on_command)

        async def incoming(ws: web.WebSocketResponse) -> None:
            try:
                await c.attach_websocket(ws)  # returns when the connection ends
                log.info("Disconnected")
            except Exception:  # keep listening whatever a server does
                log.exception("Connection failed")

        port = int(self.opt.get("sendspin_port") or 8931)
        self.listener = ClientListener(me.peer_id, incoming, port=port, client_name=self.name, advertise_mdns=os.environ.get("LIGHT_DESK_MDNS", "1") == "1")
        await self.listener.start()
        log.info('Waiting for Music Assistant. The player is called "%s".', self.name)

    async def leave(self) -> None:
        """Off: no player in Music Assistant, so no audio is sent and nothing is analysed."""
        client, listener, self.client, self.listener = self.client, self.listener, None, None
        for part in (client and client.disconnect(), listener and listener.stop()):  # the connection first, the listener waits for it
            if part:
                try:
                    await asyncio.wait_for(part, 5)
                except Exception:
                    log.exception("Could not leave Music Assistant cleanly")
        self.stopped()

    async def switch(self, on: bool) -> None:
        async with self.switching:
            if on == self.on:
                return
            self.on = on
            log.info("Turned %s", "on" if on else "off")
            if on:
                (DATA / "off").unlink(missing_ok=True)
                self.last_use = time.monotonic()
                await self.start()
            else:
                (DATA / "off").touch()
                await self.leave()
            self.update_engine()
            for page in self.pages.values():
                page.send(json.dumps({"power": on}))

    # --- from Music Assistant. All times are microseconds on its clock. ---
    def on_audio(self, ts: int, data: bytes, fmt, _ahead: int) -> None:
        pcm = fmt.pcm_format
        x = np.frombuffer(data, "<i2").astype(np.float32).reshape(-1, pcm.channels).mean(1) / 32768
        if pcm.sample_rate != self.analyzer.sr:
            self.analyzer = Analyzer(pcm.sample_rate)
            self.ease()
        self.playing = True
        self.analyzer.push(x, ts / 1e6)

    def on_beats(self, frames) -> None:
        for f in frames:
            if f.is_downbeat is not None:
                self.analyzer.add_beat(f.timestamp_us / 1e6, bool(f.is_downbeat))

    def announce(self, m) -> None:
        """A title, now or up to 20 seconds early. Position updates repeat it."""
        song, at = {"title": m.title or "", "artist": m.artist or ""}, m.timestamp / 1e6
        p = m.progress if getattr(m.progress, "track_duration", None) is not None else None
        where = {"at": at, "position": p.track_progress / 1000, "speed": p.playback_speed / 1000, "duration": p.track_duration / 1000} if p else {}
        s = self.ear.song
        another = bool(where and s and abs(s.duration - where["duration"]) > 2 and at > self.now() + 0.3)  # same title, other recording, still to come
        if song == self.song and not another:
            self.locate(where)
            if self.pending:  # the announced song is off, the current one goes on
                self.pending = self.analyzer.next_song = None
        elif not self.pending or self.pending[1] != song or abs(self.pending[0] - at) > 0.1 or self.progress.get("duration") != where.get("duration", self.progress.get("duration")):
            self.pending, self.progress = (at, song), where
            self.analyzer.new_song(at)
        elif where:
            self.progress = where

    def now(self) -> float:
        """The moment that is heard now, on the clock of Music Assistant."""
        return self.client.compute_server_time(self.client.now_us()) / 1e6

    def locate(self, where: dict) -> None:
        """Position in the song that plays."""
        if not where:
            return
        s = self.ear.song
        if s is None or abs(s.duration - where["duration"]) > 2:
            self.ear.start(self.song["title"], self.song["artist"], where["duration"])
            self.ease()
            self.ask()
        self.ear.progress(where["at"], where["position"], where["speed"])

    def ask(self) -> None:
        s = self.ear.song
        if self.asking:
            self.asking.cancel()
        if s and ((s.lines is None and self.online) or (s.mood is None and self.moody)):
            self.asking = asyncio.get_running_loop().create_task(self.look_online(s))

    async def look_online(self, s) -> None:
        async def feel() -> None:
            if s.mood is None and self.moody:
                s.mood = await mood.look_up(session, s.title, s.artist, s.duration, VERSION)

        async def sing() -> None:
            if s.lines is None and self.online:
                s.lines = await look_up(session, s.title, s.artist, s.duration, VERSION)
                self.ear.version += 1

        async with ClientSession() as session:
            await asyncio.gather(feel(), sing())

    def character(self, now: float) -> dict[str, float] | None:
        """Measured, except for what the catalog knows better. With that a song need not be measured before it gets its colors."""
        c, s = self.analyzer.character(now), self.ear.song
        if not s or not s.mood:
            return c
        m = s.mood
        return (c or {"hardness": round(min(1, max(0, 0.95 * m["energy"] - 0.3 * m["acousticness"] - 0.15)), 2), "dynamics": 0.4}) | m

    def ease(self) -> None:
        calm, peak = self.ear.library.limits
        self.analyzer.ease = (calm - CALM, peak - PEAK)

    def on_metadata(self, payload) -> None:
        if payload is not None and payload.metadata is not None:
            self.announce(payload.metadata)

    def on_clear(self, message) -> None:
        """Skip or seek. Comes separately for audio and beats."""
        p = message.payload
        at = p.from_timestamp / 1e6 if p.from_timestamp is not None else None
        if p.roles is None or "player" in p.roles:
            self.ear.lose(self.now() if at is None else at)
            if at is None:
                self.analyzer.reset()
            else:
                self.analyzer.cut(at)
        else:
            self.analyzer.cut_beats(at or 0)

    def on_end(self, roles) -> None:
        if roles is None or "player" in roles:
            self.stopped()

    def stopped(self) -> None:
        self.playing, self.pending = False, None
        self.ear.start("", "", 0)  # saves what was heard
        self.analyzer.reset()

    def on_command(self, payload) -> None:
        """Accept volume changes, so the group volume slider works. This player stays silent."""
        p = payload.player
        if p is not None and (p.volume is not None or p.mute is not None):
            self.volume = p.volume if p.volume is not None else getattr(self, "volume", 100)
            self.muted = p.mute if p.mute is not None else getattr(self, "muted", False)
            asyncio.get_running_loop().create_task(self.client.send_player_state(volume=self.volume, muted=self.muted))

    # --- to the light desk ---
    def message(self) -> dict:
        c = self.client
        on = bool(c and c.connected)
        out = {"connected": on, "server": c.server_info.name if on and c.server_info else "", "player": self.name, "playing": on and self.playing, "library": self.ear.library.count}
        if out["playing"]:
            now = self.now()
            if self.pending and self.pending[0] <= now:
                self.song, self.pending = self.pending[1], None
                log.info("Song: %s - %s", self.song["artist"], self.song["title"])
                old, p = self.ear.song, self.ear.position(now)
                self.ear.start("", "", 0)
                self.locate(self.progress)
                self.ear.changed(old.duration - p if old and p is not None else None, self.ear.position(now))
            t = now + self.offset
            part = self.part(now)
            self.ear.tick(now, part["section"], self.analyzer.sound)
            self.keep_beats(now)
            self.count_bars(now)
            out |= self.analyzer.state(t, self.part(t)) | {"character": self.character(now), "mood": bool(self.ear.song and self.ear.song.mood), "pos": self.ear.position(now)}
        return out | self.song

    def part(self, t: float) -> dict:
        """What plays at t: from memory, else from the lyrics, else by ear."""
        heard = self.ear.heard_so_far(t) or self.analyzer.around(t)
        known = self.ear.parts_around(t, self.analyzer.on_beat)
        if known:
            return known
        return self.ear.by_lyrics(t, heard) or heard

    def keep_beats(self, now: float) -> None:
        """Leads the analysis with the beats remembered for this song, or notes them for the next time."""
        a, s, p = self.analyzer, self.ear.song, self.ear.position(now)
        if not s or p is None or a.song_t > now or (a.external and a.external[-1][0] > a.end_time - 6):
            return
        if s.grid and not a.guide and not a.misled:
            a.lead(count_from(s.grid, s.ones), now - p, "told" if s.one_by_hand else "heard" if s.ones else "", now)
        elif a.locked and not a.guide:
            self.ear.beat(now, a.beat_at(now), a.anchor_at(now)[2], a.hits)

    def count_bars(self, now: float) -> None:
        """Remembers where the first beats are, and uses that the next time."""
        a, s, p = self.analyzer, self.ear.song, self.ear.position(now)
        if not s or p is None or not a.locked or a.song_t > now:  # the analysis may already be in the next song
            return
        near = min(s.ones, key=lambda x: abs(x - p), default=None)
        if near is not None and abs(near - p) < 20 and (not a.one or (a.one == "heard" and s.one_by_hand)):
            a.tell_one(now - p + near, now)  # farther away the tempo is not exact enough to count that far
        elif a.counted(now) and (near is None or abs(near - p) > 10):
            back = range(0, 60, 10) if near is None else (0,)  # also for what came before it was found out
            s.ones += [round(p - x + a.to_one(now - x), 2) for x in back if p - x > 3 and now - x > max(a.since, a.anchors[0][0])]

    def this_is_one(self) -> None:
        """Someone tapped on the first beat of a bar."""
        c = self.client
        if not (c and c.connected and self.playing):
            return
        a, now = self.analyzer, self.now()
        if not a.locked or a.song_t > now:
            return
        s, p, before = self.ear.song, self.ear.position(now), a.counted(now)
        by = a.tell_one(now, now)
        if s and p is not None:
            moved = by * 60 / a.anchor_at(now)[2]
            old = [round(x - moved, 2) for x in s.ones if abs(x - p) > 5] if before else []  # the other known ones were off by as much
            s.ones, s.one_by_hand = [*old, round(p + a.to_one(now), 2)], True
            self.ear.library.put(s)
            self.ear.version += 1

    def picture(self) -> str:
        return json.dumps({"map": self.ear.picture()})

    def show(self, page: Page, stem, n=None) -> None:
        """A song from the library, whether it plays or not."""
        v = self.ear.viewer(str(stem))
        page.send(json.dumps({"shown": v.picture() | {"id": stem} if v else None, "n": n}))

    async def list_songs(self, page: Page) -> None:
        page.send(json.dumps({"library": await asyncio.get_running_loop().run_in_executor(None, self.ear.library.overview)}))

    def forget(self, m: dict) -> bool | str:
        """True: the song that plays. A name: another one from the library."""
        if m.get("id"):
            v = self.ear.viewer(str(m["id"]))
            if not v:
                return False
            if v is not self.ear:
                s = v.song
                self.ear.library.forget(s)
                if self.ear.before and self.ear.before[4] is s:
                    self.ear.before = ()
                log.info("Forgot %s - %s", s.artist, s.title)
                self.ease()
                if any((r["title"], r["artist"]) == (s.title, s.artist) and r["id"] != m["id"] for _, r in list(self.ear.library.rows.values())):
                    return False  # another recording still needs the colors
                return f"{s.artist} - {s.title}" if s.artist else s.title
        s = self.ear.song
        if not s or (m.get("title"), m.get("artist")) != (s.title, s.artist):
            return False
        log.info("Forgot %s - %s", s.artist, s.title)
        self.ear.forget()
        self.analyzer.changes, self.analyzer.one = [], ""
        self.ease()
        self.ask()
        return True

    def edit_parts(self, m: dict, page: Page) -> None:
        ear = self.ear.viewer(str(m["id"])) if m.get("id") else self.ear
        s = ear and ear.song
        if s and (m.get("title"), m.get("artist")) == (s.title, s.artist):
            try:
                ear.edit(m.get("parts"), m.get("upto", 0), m.get("wrong") or [])
                self.ease()
            except (TypeError, ValueError, IndexError, KeyError, OverflowError):
                log.warning("Ignored unusable song parts")
        self.told = -1  # every page shows what really counts now
        if m.get("id"):
            self.show(page, m["id"], m.get("n"))
        else:
            page.send(json.dumps({"map": self.ear.picture(), "n": m.get("n")}))

    def update_engine(self) -> None:
        """Without music and open pages the light engine goes to sleep after a while and wakes up by itself."""
        if self.pages or self.playing:
            self.last_use = time.monotonic()
        if self.on and time.monotonic() - self.last_use < SLEEP_AFTER:
            self.wanted.set()
        elif self.wanted.is_set():
            self.wanted.clear()
            log.info("Light engine sleeps")
            if self.engine and self.engine.returncode is None:
                self.engine.terminate()

    async def broadcast(self) -> None:
        while True:
            await asyncio.sleep(0.05 if self.on and (self.pages or self.playing) else 0.5)
            self.update_engine()
            if self.wanted.is_set():
                text = json.dumps(self.message(), allow_nan=False)
                self.to_engine(f'{{"music":{text}}}')
                if self.ear.version != self.told:
                    self.told = self.ear.version
                    for page in self.pages.values():
                        page.send(self.picture())
                for page in self.pages.values():
                    page.send(text, music=True)

    # --- the light engine, a Node.js process that shares its code with the page ---
    def to_engine(self, line: str) -> None:
        p = self.engine
        if not p or p.returncode is not None or p.stdin.is_closing():
            return
        if p.stdin.transport.get_write_buffer_size() > 2_000_000:
            log.error("Light engine hangs")
            p.kill()
            return
        p.stdin.write(line.encode() + b"\n")

    async def run_engine(self) -> None:
        if not (self.engine and self.engine.returncode):  # after a crash it starts in any case, so the lamps do not keep the last light
            await self.wanted.wait()
        self.engine = p = await asyncio.create_subprocess_exec("node", str(Path(__file__).parent / "server.js"), stdin=PIPE, stdout=PIPE, limit=64_000_000)
        for name in self.pages:
            self.to_engine(json.dumps({"open": name}))
        try:
            while line := await p.stdout.readline():
                m = json.loads(line)
                if not self.wanted.is_set() and p.returncode is None:
                    p.terminate()  # its end makes the lamps dark
                if "offset" in m:
                    self.offset = m["offset"] / 1000
                for name in m.get("to", ()):
                    if name in self.pages:
                        self.pages[name].send(json.dumps(m["msg"]))
        finally:
            await self.stop_engine()
        if self.wanted.is_set() or p.returncode:
            raise RuntimeError(f"Light engine ended with code {p.returncode}")

    async def stop_engine(self) -> None:
        """Lets the engine save the settings first."""
        p = self.engine
        if p and p.returncode is None:
            p.terminate()
            try:
                await asyncio.wait_for(p.wait(), 5)
            except TimeoutError:
                p.kill()

    async def websocket(self, request: web.Request) -> web.WebSocketResponse:
        ws = web.WebSocketResponse(heartbeat=6, max_msg_size=1_000_000)
        await ws.prepare(request)
        self.count += 1
        name, page = f"page{self.count}", Page(ws)
        self.pages[name] = page
        writer = asyncio.create_task(page.writer())
        page.send(json.dumps({"power": self.on}))
        page.send(self.picture())
        self.update_engine()
        self.to_engine(json.dumps({"open": name}))
        try:
            async for msg in ws:
                if msg.type is not WSMsgType.TEXT:
                    continue
                try:
                    m = json.loads(msg.data)
                except ValueError:
                    continue
                if isinstance(m, dict) and isinstance(m.get("power"), bool):
                    await self.switch(m["power"])
                elif isinstance(m, dict) and m.get("one") is True:
                    self.this_is_one()
                elif isinstance(m, dict) and isinstance(m.get("forget"), dict):
                    if gone := self.forget(m["forget"]):
                        self.to_engine(json.dumps({"forget": gone}))
                elif isinstance(m, dict) and m.get("library") is True:
                    page.listing = asyncio.create_task(self.list_songs(page))  # takes a while with many songs, other messages go on
                elif isinstance(m, dict) and "show" in m:
                    self.show(page, m["show"])
                elif isinstance(m, dict) and isinstance(m.get("parts"), dict):
                    self.edit_parts(m["parts"], page)
                else:
                    self.to_engine(json.dumps({"from": name, "msg": m}))
        finally:
            del self.pages[name]
            writer.cancel()
            self.to_engine(json.dumps({"drop": name}))
        return ws


async def index(_request: web.Request) -> web.Response:
    page = (WWW / "index.html").read_text().replace('<script src="aim.js">', '<script>window.BRIDGE = true</script><script src="aim.js">')
    return web.Response(text=page, content_type="text/html")


def own_name(host: str) -> bool:
    """Names that only exist in a home network. Keeps other websites from reaching the desk through a trick with their own domain."""
    name = host.rsplit(":", 1)[0].strip("[]").lower()
    try:
        ipaddress.ip_address(name)
        return True
    except ValueError:
        return "." not in name or name.endswith((".local", ".lan", ".home", ".internal", ".home.arpa", ".fritz.box"))


def build_app(bridge: Bridge) -> web.Application:
    allowed = {"172.30.32.2", "127.0.0.1", "::1"}  # Home Assistant ingress and this machine
    lan = bool(bridge.opt.get("lan_access"))

    @web.middleware
    async def guard(request: web.Request, handler):
        if request.remote not in allowed:
            origin = request.headers.get("Origin")
            if not lan:
                raise web.HTTPForbidden(text="Open the light desk from the Home Assistant sidebar.")
            if not own_name(request.host) or (origin and urlsplit(origin).netloc != request.host):
                raise web.HTTPForbidden(text="Other websites may not control the light.")
        return await handler(request)

    async def fresh(_request, response) -> None:
        response.headers["Cache-Control"] = "no-cache"  # page and engine must have the same version after an update

    app = web.Application(middlewares=[guard])
    app.on_response_prepare.append(fresh)
    app.router.add_get("/", index)
    app.router.add_get("/index.html", index)
    app.router.add_get("/ws", bridge.websocket)
    app.router.add_static("/", WWW)
    return app


async def forever(job) -> None:
    """Whatever goes wrong is logged and tried again. The light should not depend on one bad message."""
    while True:
        try:
            await job()
        except Exception:
            log.exception("%s failed, trying again", job.__name__)
            await asyncio.sleep(2)


async def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    DATA.mkdir(parents=True, exist_ok=True)
    bridge = Bridge()
    runner = web.AppRunner(build_app(bridge), access_log=None, shutdown_timeout=2)
    await runner.setup()
    await web.TCPSite(runner, "0.0.0.0", int(os.environ.get("LIGHT_DESK_PORT", "8899"))).start()
    loop, done = asyncio.get_running_loop(), asyncio.Event()
    for s in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(s, done.set)
    if bridge.on:
        await bridge.start()
    jobs = [asyncio.create_task(forever(j)) for j in (bridge.run_engine, bridge.broadcast)]
    await done.wait()
    for job in jobs:  # first, so nothing starts the engine again or reports its end as an error
        job.cancel()
    await bridge.stop_engine()
    await bridge.leave()
    bridge.slow.shutdown()  # the last song is written
    await runner.cleanup()


if __name__ == "__main__":
    asyncio.run(main())
