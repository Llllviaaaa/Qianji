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
    fluxbox \
    fonts-noto-cjk \
    fonts-liberation \
    git \
    novnc \
    python3 \
    scrot \
    websockify \
    wmctrl \
    x11vnc \
    xdotool \
    xvfb \
    && rm -rf /var/lib/apt/lists/*

RUN useradd -m -s /bin/bash box \
    && mkdir -p /home/box /workspace /opt/qianji-box \
    && chown -R box:box /home/box /workspace /opt/qianji-box

COPY box-daemon.mjs /opt/qianji-box/box-daemon.mjs
RUN chown box:box /opt/qianji-box/box-daemon.mjs

USER box
WORKDIR /workspace

VOLUME ["/home/box", "/workspace"]
EXPOSE 8443

ENTRYPOINT ["node", "/opt/qianji-box/box-daemon.mjs"]
