#!/usr/bin/env python3
"""Regenerate assets/devboiler-add.gif from real CLI output.

The recording shows `devboiler add tailwind --dry-run` inside a project that
already has a devboiler-managed AGENTS.md. Nothing in the frames is written by
hand: the text and the colors come from the captured stdout of the real
command, executed with the packaged CLI built from this checkout.

What the script does, in order:

1. `npm run build` and `npm pack` the CLI into a temporary directory.
2. Install the tarball into a throwaway prefix and run *that* copy of the CLI
   (the same entry point the published `devboiler` bin runs).
3. `devboiler create shop-app --yes --ai claude --skip-install`, then commit
   the project to git so the dry run starts from a clean work tree (and does
   not print the "uncommitted changes" warning).
4. Run `devboiler add tailwind --dry-run` with FORCE_COLOR=3 and capture the
   output, including ANSI colors.
5. Render the captured transcript to a GIF with Pillow.

Everything runs inside the system temp directory, so no username or personal
path ends up in the recorded terminal prompt.

Requirements: Node.js >= 22.18, npm with network access (create-vite download
and tarball install), Python 3.10+ with Pillow, and a monospace font (Consolas
on Windows, DejaVu Sans Mono elsewhere).

Usage:
    python scripts/demo-gif.py                    # assets/devboiler-add.gif
    python scripts/demo-gif.py --out tmp/x.gif    # custom output path
    python scripts/demo-gif.py --keep             # keep the temp project
"""

from __future__ import annotations

import argparse
import glob
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

REPO_ROOT = Path(__file__).resolve().parent.parent
DEMO_PROJECT_NAME = "shop-app"
PROMPT_PATH = f"~/demo/{DEMO_PROJECT_NAME}"
COMMAND = "devboiler add tailwind --dry-run"

# Terminal geometry: portrait, large glyphs so the GIF stays readable on a
# phone screen.
FONT_SIZE = 20
LINE_HEIGHT = 26
COLUMNS = 56
VIEWPORT_ROWS = 32
PADDING = 16

# Dark terminal palette for the ANSI colors chalk emits.
BACKGROUND = (13, 17, 23)
COLORS = {
    "default": (201, 209, 217),
    "dim": (125, 133, 144),
    "bold": (240, 246, 252),
    "red": (248, 81, 73),
    "green": (63, 185, 80),
    "yellow": (210, 153, 34),
    "cyan": (57, 197, 207),
}

ANSI_SGR = re.compile(r"\x1b\[([0-9;]*)m")
ANSI_CODE_COLORS = {"31": "red", "32": "green", "33": "yellow", "36": "cyan"}


def log(message: str) -> None:
    print(f"[demo-gif] {message}", file=sys.stderr)


def tool(name: str) -> str:
    """Resolve an executable, including Windows .cmd shims (npm.cmd)."""
    resolved = shutil.which(name)
    if resolved is None:
        raise SystemExit(f"required tool not found on PATH: {name}")
    return resolved


def child_env(extra: dict | None = None) -> dict:
    env = os.environ.copy()
    env.pop("FORCE_COLOR", None)
    if extra:
        env.update(extra)
    return env


def _force_writable(function, target, _error) -> None:
    """rmtree callback: git marks its object files read-only on Windows."""
    try:
        os.chmod(target, stat.S_IWRITE)
        function(target)
    except OSError:
        pass


def remove_tree(path: Path, attempts: int = 10) -> bool:
    """Delete a directory, retrying: Windows keeps files locked for a few
    seconds and git objects are read-only. Returns False when it is still there."""
    handler = (
        {"onexc": _force_writable}
        if sys.version_info >= (3, 12)
        else {"onerror": _force_writable}
    )
    for _ in range(attempts):
        try:
            shutil.rmtree(path, **handler)
            return True
        except OSError:
            time.sleep(0.5)
    return not path.exists()


def run(command: list[str], cwd: Path, capture: bool = False, env: dict | None = None):
    """Run a command, failing loudly with its output when it exits non-zero."""
    result = subprocess.run(
        command,
        cwd=str(cwd),
        env=env,
        text=True,
        encoding="utf-8",
        errors="replace",
        capture_output=capture,
    )
    if result.returncode != 0:
        details = ""
        if capture:
            details = f"\nstdout:\n{result.stdout}\nstderr:\n{result.stderr}"
        raise SystemExit(
            f"command failed ({result.returncode}): {' '.join(command)}{details}"
        )
    return result


def install_cli(workdir: Path) -> Path:
    """Build, pack and install the CLI; return the installed entry script."""
    log("building and packing the CLI")
    run([tool("npm"), "run", "build"], cwd=REPO_ROOT)
    run([tool("npm"), "pack", "--pack-destination", str(workdir)], cwd=REPO_ROOT)

    tarballs = sorted(glob.glob(str(workdir / "devboiler-*.tgz")))
    if not tarballs:
        raise SystemExit("npm pack produced no tarball")

    prefix = workdir / "cli"
    run(
        [
            tool("npm"),
            "install",
            "--prefix",
            str(prefix),
            "--no-save",
            "--loglevel",
            "error",
            tarballs[-1],
        ],
        cwd=workdir,
    )
    entry = prefix / "node_modules" / "devboiler" / "bin" / "devboiler.js"
    if not entry.exists():
        raise SystemExit(f"installed CLI entry point not found: {entry}")
    return entry


def create_demo_project(cli_entry: Path, workdir: Path) -> Path:
    """Scaffold a project that has an AGENTS.md, then commit it."""
    log("creating the demo project")
    parent = workdir / "demo"
    parent.mkdir(parents=True, exist_ok=True)
    run(
        [
            tool("node"),
            str(cli_entry),
            "create",
            DEMO_PROJECT_NAME,
            "--yes",
            "--ai",
            "claude",
            "--skip-install",
        ],
        cwd=parent,
        capture=True,
        env=child_env(),
    )

    project = parent / DEMO_PROJECT_NAME
    if not (project / "AGENTS.md").exists():
        raise SystemExit("the demo project has no AGENTS.md")

    identity = ["-c", "user.name=devboiler demo", "-c", "user.email=demo@example.com"]
    git = tool("git")
    run([git, "init", "-q"], cwd=project)
    run([git, "add", "-A"], cwd=project)
    run([git, *identity, "commit", "-qm", "initial commit"], cwd=project)
    return project


def capture_dry_run(cli_entry: Path, project: Path) -> list[str]:
    """Run the recorded command and return its output lines, ANSI intact."""
    log("running the dry run")
    result = run(
        [tool("node"), str(cli_entry), "add", "tailwind", "--dry-run"],
        cwd=project,
        capture=True,
        env=child_env({"FORCE_COLOR": "3"}),
    )
    output = result.stdout.replace("\r\n", "\n").replace("\r", "")
    return output.split("\n")


# ------------------------------- rendering -------------------------------


def parse_ansi(line: str) -> list[tuple[str, str]]:
    """Split one output line into (text, color-key) runs."""
    runs: list[tuple[str, str]] = []
    state = {"color": "default", "bold": False}
    position = 0

    def current_key() -> str:
        return "bold" if state["bold"] and state["color"] == "default" else state["color"]

    for match in ANSI_SGR.finditer(line):
        if match.start() > position:
            runs.append((line[position : match.start()], current_key()))
        codes = [code for code in match.group(1).split(";") if code] or ["0"]
        for code in codes:
            if code == "0":
                state = {"color": "default", "bold": False}
            elif code == "1":
                state["bold"] = True
            elif code == "2":
                state["color"] = "dim"
            elif code == "22":
                state["bold"] = False
                if state["color"] == "dim":
                    state["color"] = "default"
            elif code == "39":
                state["color"] = "default"
            elif code in ANSI_CODE_COLORS:
                state["color"] = ANSI_CODE_COLORS[code]
        position = match.end()

    if position < len(line):
        runs.append((line[position:], current_key()))
    return runs


def wrap_runs(
    runs: list[tuple[str, str]], columns: int
) -> list[list[tuple[str, str]]]:
    """Wrap styled runs at a fixed column count, like a terminal would."""
    rows: list[list[tuple[str, str]]] = [[]]
    used = 0
    for text, color in runs:
        for character in text:
            if used == columns:
                rows.append([])
                used = 0
            rows[-1].append((character, color))
            used += 1
    return rows


def merge_chars(row: list[tuple[str, str]]) -> list[tuple[str, str]]:
    merged: list[tuple[str, str]] = []
    for character, color in row:
        if merged and merged[-1][1] == color:
            merged[-1] = (merged[-1][0] + character, color)
        else:
            merged.append((character, color))
    return merged


def load_fonts() -> tuple[ImageFont.FreeTypeFont, ImageFont.FreeTypeFont]:
    candidates = [
        (r"C:\Windows\Fonts\consola.ttf", r"C:\Windows\Fonts\consolab.ttf"),
        ("/System/Library/Fonts/Menlo.ttc", "/System/Library/Fonts/Menlo.ttc"),
        (
            "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",
        ),
    ]
    for regular, bold in candidates:
        if Path(regular).exists():
            bold_path = bold if Path(bold).exists() else regular
            return (
                ImageFont.truetype(regular, FONT_SIZE),
                ImageFont.truetype(bold_path, FONT_SIZE),
            )
    raise SystemExit(
        "no monospace font found (install Consolas, Menlo, or DejaVu Sans Mono)"
    )


class Renderer:
    """Draws terminal rows onto a fixed-size dark canvas."""

    def __init__(self) -> None:
        self.regular, self.bold = load_fonts()
        self.char_width = self.regular.getlength("0" * 10) / 10
        self.width = int(PADDING * 2 + self.char_width * COLUMNS) + 1
        self.height = PADDING * 2 + LINE_HEIGHT * VIEWPORT_ROWS

    def blank(self) -> Image.Image:
        return Image.new("RGB", (self.width, self.height), BACKGROUND)

    def draw_row(
        self,
        draw: ImageDraw.ImageDraw,
        row: int,
        runs: list[tuple[str, str]],
        scroll: int = 0,
    ) -> None:
        x = PADDING
        y = PADDING + row * LINE_HEIGHT - scroll
        if y > self.height or y < -LINE_HEIGHT:
            return
        for text, color in runs:
            font = self.bold if color == "bold" else self.regular
            draw.text((x, y), text, font=font, fill=COLORS[color])
            x += self.regular.getlength(text)

    def draw_cursor(
        self,
        draw: ImageDraw.ImageDraw,
        row: int,
        column: int,
        scroll: int = 0,
    ) -> None:
        x = PADDING + column * self.char_width
        y = PADDING + row * LINE_HEIGHT - scroll
        draw.rectangle(
            [x, y + 4, x + self.char_width - 1, y + LINE_HEIGHT - 5],
            fill=COLORS["default"],
        )


def build_rows(output_lines: list[str]) -> list[list[tuple[str, str]]]:
    """Turn captured ANSI output into wrapped, styled screen rows."""
    rows: list[list[tuple[str, str]]] = []
    for line in output_lines:
        for entry in wrap_runs(parse_ansi(line), COLUMNS):
            rows.append(merge_chars(entry))
    while rows and not rows[-1]:
        rows.pop()
    return rows


def save_gif(frames: list[tuple[Image.Image, int]], destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)

    # Build one palette from the richest frame (it contains every text color
    # plus the antialiasing shades) and reuse it for all frames.
    richest = max(
        (frame for frame, _ in frames),
        key=lambda image: len(image.getcolors(maxcolors=1 << 20) or []),
    )
    palette_source = richest.quantize(colors=32, method=Image.Quantize.MEDIANCUT)

    converted = [
        frame.quantize(palette=palette_source, dither=Image.Dither.NONE)
        for frame, _ in frames
    ]
    converted[0].save(
        destination,
        save_all=True,
        append_images=converted[1:],
        duration=[duration for _, duration in frames],
        loop=0,
        optimize=True,
        disposal=2,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Regenerate the add --dry-run GIF")
    parser.add_argument(
        "--out",
        default=str(REPO_ROOT / "assets" / "devboiler-add.gif"),
        help="output GIF path (default: assets/devboiler-add.gif)",
    )
    parser.add_argument(
        "--keep", action="store_true", help="keep the temporary project directory"
    )
    args = parser.parse_args()

    workdir = Path(tempfile.mkdtemp(prefix="devboiler-gif-"))
    try:
        cli_entry = install_cli(workdir)
        project = create_demo_project(cli_entry, workdir)
        output_lines = capture_dry_run(cli_entry, project)

        # Fail loudly if the recorded run stops showing what the README claims.
        plain = "\n".join(ANSI_SGR.sub("", line) for line in output_lines)
        for expected in ("Feature: Tailwind CSS", "AGENTS.md", "--- a/vite.config.ts",
                         "Dry run: nothing was written"):
            if expected not in plain:
                raise SystemExit(f"unexpected dry-run output: missing {expected!r}")

        # Never leak a machine-specific path or account name into the recording.
        username = os.environ.get("USERNAME") or os.environ.get("USER") or ""
        home = str(Path.home())
        workdir_path = str(workdir)
        for forbidden in tuple(
            item
            for item in (
                username,
                home,
                workdir_path,
                tempfile.gettempdir(),
                "C:\\",
                "Users\\",
                "/home/",
                "/tmp/",
            )
            if item
        ):
            if forbidden.lower() in plain.lower():
                raise SystemExit(f"refusing to record output containing {forbidden!r}")

        rows = build_rows(output_lines)
        if not rows:
            raise SystemExit("the dry run produced no output")

        renderer = Renderer()
        prompt_prefix = [(PROMPT_PATH, "cyan"), (" $ ", "dim")]

        def frame(
            typed: str, scroll: int, show_cursor: bool, show_output: bool = True
        ) -> Image.Image:
            image = renderer.blank()
            draw = ImageDraw.Draw(image)
            renderer.draw_row(
                draw,
                0,
                [*prompt_prefix, *([(typed, "default")] if typed else [])],
                scroll,
            )
            if show_cursor:
                renderer.draw_cursor(draw, 0, len(PROMPT_PATH) + 3 + len(typed), scroll)
            if show_output:
                for index, entry in enumerate(rows):
                    renderer.draw_row(draw, 1 + index, entry, scroll)
            return image

        frames: list[tuple[Image.Image, int]] = []

        # 1. Type the command in the prompt (two characters per frame keeps the
        #    GIF small without losing the typing feel; 120 ms per step keeps the
        #    typing calm enough to follow).
        typed_lengths = list(range(2, len(COMMAND) + 1, 2))
        if typed_lengths[-1] != len(COMMAND):
            typed_lengths.append(len(COMMAND))
        for length in typed_lengths:
            frames.append((frame(COMMAND[:length], 0, True, show_output=False), 120))
        frames.append((frame(COMMAND, 0, True, show_output=False), 300))

        # 2. The command finishes and the full preview appears in one block.
        frames.append((frame(COMMAND, 0, False), 5600))

        # 3. Scroll to the AGENTS.md hunk and the closing dry-run line, slowly
        #    enough that each step can actually be read.
        scroll_max = max(0, (1 + len(rows) - VIEWPORT_ROWS) * LINE_HEIGHT)
        steps = 9
        for step in range(1, steps + 1):
            frames.append((frame(COMMAND, int(scroll_max * step / steps), False), 400))

        # 4. Hold the end of the transcript for a few seconds.
        frames.append((frame(COMMAND, scroll_max, False), 3000))

        destination = Path(args.out).resolve()
        save_gif(frames, destination)
        log(f"wrote {destination} ({destination.stat().st_size / 1024:.0f} KB)")
        log(f"duration {sum(duration for _, duration in frames) / 1000:.1f}s"
            f" · {renderer.width}x{renderer.height} · {len(frames)} frames")
    finally:
        if args.keep:
            log(f"kept work directory: {workdir}")
        elif not remove_tree(workdir):
            log(f"could not fully delete {workdir}; remove it manually")


if __name__ == "__main__":
    main()
