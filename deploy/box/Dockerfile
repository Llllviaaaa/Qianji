FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    DISPLAY=:99 \
    HOME=/home/box \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    chromium \
    curl \
    feh \
    fonts-noto-cjk \
    fonts-liberation \
    gir1.2-gtk-3.0 \
    git \
    lxterminal \
    novnc \
    openbox \
    papirus-icon-theme \
    pcmanfm \
    procps \
    python3 \
    python3-gi \
    python3-gi-cairo \
    scrot \
    websockify \
    wmctrl \
    x11vnc \
    xcompmgr \
    xdotool \
    xvfb \
    && rm -rf /var/lib/apt/lists/*

RUN useradd -m -s /bin/bash box \
    && mkdir -p /home/box /workspace /opt/qianji-box \
    && chown -R box:box /home/box /workspace /opt/qianji-box

COPY box-daemon.mjs /opt/qianji-box/box-daemon.mjs
COPY desktop-session.py /opt/qianji-box/desktop-session.py
RUN chown box:box /opt/qianji-box/box-daemon.mjs /opt/qianji-box/desktop-session.py \
    && chmod 755 /opt/qianji-box/box-daemon.mjs /opt/qianji-box/desktop-session.py

USER box
WORKDIR /workspace

VOLUME ["/home/box", "/workspace"]
EXPOSE 8443

ENTRYPOINT ["node", "/opt/qianji-box/box-daemon.mjs"]
