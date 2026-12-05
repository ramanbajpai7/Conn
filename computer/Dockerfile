# A teammate's computer: a small Linux desktop Conn runs in a local container
# and shows in the Screen tab over VNC. See src/main/computers.js for how it is
# started and locked down; this file only says what is installed.
#
# The approach (Xvfb, a light window manager, x11vnc and websockify started by
# one entrypoint, a non-root user with a persistent home) follows Rakazo's bot
# computer, Apache-2.0. No code is copied from it.
#
# Pinned by digest so a rebuild on another day installs onto the same base.
# The tag Conn runs is a hash of this whole folder, so any edit here is a new
# image on the next start.
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e

# First, so every layer the build makes carries it, not only the last one.
# Conn finds and cleans up what is its own by this label and nothing else.
LABEL app=conn

# Each build names itself, so the containers the classic builder runs for the
# steps below carry the name too. A build Conn stops when it quits leaves no
# such container behind: Conn removes exactly the ones with its own build's
# name. It costs the build cache, which only a build of a new image uses.
ARG CONN_BUILD=
LABEL conn.build=${CONN_BUILD}

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8

# Fluxbox rather than xfce: the whole window manager costs a few megabytes
# instead of a hundred. Its own toolbar is hidden; tint2 is the dock, and
# hsetroot paints a wallpaper tint2 can draw over. pcmanfm is the lightest file
# manager that looks like one; xfce4-terminal is the terminal, for the reasons
# in /etc/xdg/xfce4/terminal/terminalrc. Fonts: Inter for the interface,
# DejaVu for code, WenQuanYi Micro Hei for CJK at a twentieth of Noto CJK's
# size, Noto Color Emoji for emoji. Adwaita's icons, which GTK wants anyway,
# are the dock's; papirus would be ten times the size for three icons.
# gnome-themes-extra is Adwaita-dark for GTK 2, which pcmanfm still is.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      xvfb x11vnc python3 python3-websockify fluxbox tint2 hsetroot x11-xserver-utils \
      chromium xfce4-terminal pcmanfm xdotool wmctrl scrot \
      adwaita-icon-theme gnome-themes-extra gtk2-engines-pixbuf \
      git curl ca-certificates procps less nano \
      fonts-inter fonts-dejavu-core fonts-liberation fonts-wqy-microhei fonts-noto-color-emoji \
 && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*

# uid 1000, the usual first user on a Linux desktop, so files the computer
# writes in the shared folder come out owned by the person on most machines.
RUN useradd --create-home --uid 1000 --shell /bin/bash conn

COPY rootfs/ /
RUN chmod 0755 /usr/local/bin/conn-entrypoint /usr/local/bin/conn-browser /usr/local/bin/conn-shot /usr/local/bin/fbsetbg \
      /usr/local/bin/conn-vnc-password /usr/local/bin/conn-job /usr/local/bin/conn-stop-jobs /usr/local/bin/conn-wallpaper \
 && mkdir -p /usr/share/conn \
 && python3 /usr/local/lib/conn/wallpaper.py /usr/share/conn/wallpaper.png 1280 800 \
 && fc-cache -f >/dev/null

USER conn
WORKDIR /workspace
ENV HOME=/home/conn DISPLAY=:0

EXPOSE 6080
ENTRYPOINT ["/usr/local/bin/conn-entrypoint"]
