#!/usr/bin/env python3
"""Modern minimal Linux desktop wallpaper + bottom centered floating Dock for Qianji Box."""
import math
import os
import subprocess
from pathlib import Path

import cairo
import gi

gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
from gi.repository import Gdk, Gtk  # noqa: E402

SCREEN_W = int(os.environ.get("QIANJI_BOX_WIDTH", "1280"))
SCREEN_H = int(os.environ.get("QIANJI_BOX_HEIGHT", "800"))
WALLPAPER_PATH = "/tmp/qianji-wallpaper.png"
HOME = Path(os.environ.get("HOME", "/home/box"))


def ensure_desktop_configs() -> None:
    gtk_ini = HOME / ".config" / "gtk-3.0" / "settings.ini"
    if not gtk_ini.exists():
        gtk_ini.parent.mkdir(parents=True, exist_ok=True)
        gtk_ini.write_text(
            "[Settings]\n"
            "gtk-icon-theme-name=Papirus\n"
            "gtk-font-name=Noto Sans CJK SC 10\n"
            "gtk-application-prefer-dark-theme=0\n"
            "gtk-decoration-layout=close,minimize,maximize:\n",
            encoding="utf-8",
        )

    term_conf = HOME / ".config" / "lxterminal" / "lxterminal.conf"
    if not term_conf.exists():
        term_conf.parent.mkdir(parents=True, exist_ok=True)
        term_conf.write_text(
            "[general]\n"
            "fontname=Monospace 11\n"
            "selchars=-A-Za-z0-9,./?%&#:_\n"
            "scrollback=4000\n"
            "bgcolor=rgb(24,26,31)\n"
            "fgcolor=rgb(232,235,240)\n"
            "disallowbold=false\n"
            "cursorblinks=true\n"
            "hidemenubar=true\n"
            "hidescrollbar=false\n"
            "tabpos=top\n",
            encoding="utf-8",
        )

    ob_rc = HOME / ".config" / "openbox" / "rc.xml"
    if not ob_rc.exists():
        ob_rc.parent.mkdir(parents=True, exist_ok=True)
        ob_rc.write_text(
            '<?xml version="1.0" encoding="UTF-8"?>\n'
            '<openbox_config xmlns="http://openbox.org/3.4/rc">\n'
            "  <desktops><number>1</number><firstdesk>1</firstdesk></desktops>\n"
            "  <theme>\n"
            "    <name>Clearlooks</name>\n"
            "    <titleLayout>NLC</titleLayout>\n"
            "    <keepBorder>yes</keepBorder>\n"
            "    <animateIconify>no</animateIconify>\n"
            "  </theme>\n"
            "  <placement><policy>Smart</policy><center>yes</center></placement>\n"
            "</openbox_config>\n",
            encoding="utf-8",
        )


def render_silk_wallpaper(path: str, width: int, height: int) -> None:
    surface = cairo.ImageSurface(cairo.FORMAT_ARGB32, width, height)
    ctx = cairo.Context(surface)

    # Smooth silver-slate diagonal base matching RokBot live desktop
    base = cairo.LinearGradient(0, 0, width, height)
    base.add_color_stop_rgb(0.0, 0.72, 0.74, 0.77)
    base.add_color_stop_rgb(0.42, 0.56, 0.58, 0.62)
    base.add_color_stop_rgb(0.75, 0.42, 0.44, 0.48)
    base.add_color_stop_rgb(1.0, 0.62, 0.64, 0.68)
    ctx.set_source(base)
    ctx.rectangle(0, 0, width, height)
    ctx.fill()

    # Soft upper-left silk highlight
    glow_tl = cairo.RadialGradient(width * 0.24, height * 0.18, 20, width * 0.26, height * 0.22, width * 0.68)
    glow_tl.add_color_stop_rgba(0.0, 0.94, 0.95, 0.97, 0.65)
    glow_tl.add_color_stop_rgba(0.55, 0.80, 0.82, 0.85, 0.22)
    glow_tl.add_color_stop_rgba(1.0, 0.55, 0.57, 0.61, 0.0)
    ctx.set_source(glow_tl)
    ctx.rectangle(0, 0, width, height)
    ctx.fill()

    # Sweeping diagonal fold shadow & luminous crest
    ctx.save()
    ctx.move_to(width * 0.12, 0)
    ctx.curve_to(width * 0.36, height * 0.38, width * 0.52, height * 0.62, width * 0.84, height)
    ctx.line_to(width, height)
    ctx.line_to(width, 0)
    ctx.close_path()
    fold = cairo.LinearGradient(width * 0.25, height * 0.15, width * 0.78, height * 0.85)
    fold.add_color_stop_rgba(0.0, 0.18, 0.20, 0.23, 0.44)
    fold.add_color_stop_rgba(0.32, 0.28, 0.30, 0.34, 0.26)
    fold.add_color_stop_rgba(0.68, 0.78, 0.80, 0.83, 0.36)
    fold.add_color_stop_rgba(1.0, 0.92, 0.93, 0.95, 0.42)
    ctx.set_source(fold)
    ctx.fill()
    ctx.restore()

    # Lower-right subtle warm pearl glow
    glow_br = cairo.RadialGradient(width * 0.80, height * 0.82, 10, width * 0.78, height * 0.80, width * 0.55)
    glow_br.add_color_stop_rgba(0.0, 0.88, 0.89, 0.92, 0.42)
    glow_br.add_color_stop_rgba(1.0, 0.50, 0.52, 0.56, 0.0)
    ctx.set_source(glow_br)
    ctx.rectangle(0, 0, width, height)
    ctx.fill()

    surface.write_to_png(path)


def draw_rounded_rect(ctx: cairo.Context, x: float, y: float, w: float, h: float, r: float) -> None:
    ctx.new_sub_path()
    ctx.arc(x + w - r, y + r, r, -math.pi / 2, 0)
    ctx.arc(x + w - r, y + h - r, r, 0, math.pi / 2)
    ctx.arc(x + r, y + h - r, r, math.pi / 2, math.pi)
    ctx.arc(x + r, y + r, r, math.pi, 3 * math.pi / 2)
    ctx.close_path()


def load_app_icon(names: list[str], size: int = 28) -> Gtk.Image:
    theme = Gtk.IconTheme.get_default()
    for name in names:
        try:
            if theme.has_icon(name):
                pixbuf = theme.load_icon(name, size, Gtk.IconLookupFlags.FORCE_SIZE)
                if pixbuf is not None:
                    return Gtk.Image.new_from_pixbuf(pixbuf)
        except Exception:
            continue
    return Gtk.Image.new_from_icon_name(names[-1], Gtk.IconSize.LARGE_TOOLBAR)


class RokBotDock(Gtk.Window):
    def __init__(self) -> None:
        super().__init__(type=Gtk.WindowType.TOPLEVEL)
        self.set_title("qianji-dock")
        self.set_type_hint(Gdk.WindowTypeHint.DOCK)
        self.set_decorated(False)
        self.set_resizable(False)
        self.set_skip_taskbar_hint(True)
        self.set_skip_pager_hint(True)
        self.set_keep_above(True)
        self.set_accept_focus(False)
        self.set_app_paintable(True)

        screen = self.get_screen()
        visual = screen.get_rgba_visual()
        if visual is not None and screen.is_composited():
            self.set_visual(visual)
        elif visual is not None:
            self.set_visual(visual)

        css = Gtk.CssProvider()
        css.load_from_data(
            b"button.dock-btn { background: transparent; border: none; border-radius: 10px; padding: 5px; box-shadow: none; }\n"
            b"button.dock-btn:hover { background: rgba(255, 255, 255, 0.35); }\n"
            b"button.dock-btn:active { background: rgba(255, 255, 255, 0.55); }\n"
        )
        Gtk.StyleContext.add_provider_for_screen(screen, css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)

        box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        box.set_border_width(7)
        self.add(box)

        apps = [
            (
                "Chromium 浏览器",
                ["chromium", "chromium-browser", "google-chrome", "web-browser"],
                [
                    "chromium",
                    "--no-sandbox",
                    "--no-first-run",
                    "--disable-dev-shm-usage",
                    "--window-size=1120,690",
                    "--window-position=80,32",
                ],
            ),
            (
                "文件管理器",
                ["system-file-manager", "folder", "user-home"],
                ["pcmanfm", "/workspace"],
            ),
            (
                "终端",
                ["utilities-terminal", "lxterminal", "terminal"],
                ["lxterminal", "--working-directory=/workspace", "--geometry=96x26"],
            ),
        ]

        for tooltip, icon_names, cmd in apps:
            btn = Gtk.Button()
            btn.get_style_context().add_class("dock-btn")
            btn.set_tooltip_text(tooltip)
            btn.set_relief(Gtk.ReliefStyle.NONE)
            btn.add(load_app_icon(icon_names, 28))
            btn.connect("clicked", self._make_launcher(cmd))
            box.pack_start(btn, False, False, 0)

        self.connect("draw", self._on_draw)
        self.connect("size-allocate", self._on_allocate)
        self.connect("destroy", Gtk.main_quit)

    def _make_launcher(self, cmd: list[str]):
        def _launch(_widget) -> None:
            try:
                subprocess.Popen(
                    cmd,
                    cwd="/workspace",
                    env={**os.environ, "HOME": str(HOME)},
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    start_new_session=True,
                )
            except Exception:
                pass

        return _launch

    def _on_draw(self, widget: Gtk.Widget, ctx: cairo.Context) -> bool:
        alloc = widget.get_allocation()
        w, h = alloc.width, alloc.height
        ctx.save()
        ctx.set_operator(cairo.OPERATOR_SOURCE)
        ctx.set_source_rgba(0, 0, 0, 0)
        ctx.paint()
        ctx.set_operator(cairo.OPERATOR_OVER)
        draw_rounded_rect(ctx, 0.5, 0.5, w - 1.0, h - 1.0, 14.0)
        ctx.set_source_rgba(0.95, 0.96, 0.98, 0.74)
        ctx.fill_preserve()
        ctx.set_source_rgba(1.0, 1.0, 1.0, 0.62)
        ctx.set_line_width(1.0)
        ctx.stroke()
        ctx.restore()
        return False

    def _on_allocate(self, _widget: Gtk.Widget, alloc: Gdk.Rectangle) -> None:
        x = max(0, (SCREEN_W - alloc.width) // 2)
        y = max(0, SCREEN_H - alloc.height - 12)
        self.move(x, y)


def main() -> None:
    ensure_desktop_configs()
    render_silk_wallpaper(WALLPAPER_PATH, SCREEN_W, SCREEN_H)
    subprocess.run(["feh", "--no-fehbg", "--bg-scale", WALLPAPER_PATH], check=False)
    dock = RokBotDock()
    dock.show_all()
    Gtk.main()


if __name__ == "__main__":
    main()
